import { GIFEncoder, quantize, applyPalette } from "gifenc";
import { ParallaxEngine } from "./ParallaxEngine";
import type { ParallaxSettings, PhotoAsset } from "../types/parallax";

function sanitizeFilename(name: string): string {
  const base = name.replace(/\.[^/.]+$/, "").replace(/[^a-zA-Z0-9_-]+/g, "_");
  return base || "fotografia_3d";
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function getEvenDimensions(aspectRatio: number, maxSide: number): { width: number; height: number } {
  let w: number;
  let h: number;
  if (aspectRatio >= 1) {
    w = maxSide;
    h = Math.round(maxSide / aspectRatio);
  } else {
    h = maxSide;
    w = Math.round(maxSide * aspectRatio);
  }
  // Ensure even dimensions for video/codec compatibility
  w = Math.max(64, w - (w % 2));
  h = Math.max(64, h - (h % 2));
  return { width: w, height: h };
}

function createExportEngine(
  width: number,
  height: number,
  settings: ParallaxSettings,
  img: HTMLImageElement,
  inpaintCanvas: HTMLCanvasElement,
  depthCanvas: HTMLCanvasElement,
  aspectRatio: number,
  overrideViewMode?: "3d" | "anaglyph"
): ParallaxEngine {
  const exportSettings: ParallaxSettings = {
    ...settings,
    viewMode: overrideViewMode ?? "3d",
    paused: false,
  };
  const engine = new ParallaxEngine(null, exportSettings, {
    preserveDrawingBuffer: true,
    width,
    height,
  });
  engine.setTextures(img, inpaintCanvas, depthCanvas, aspectRatio);
  return engine;
}

export async function exportVideoLoop(
  photo: PhotoAsset,
  settings: ParallaxSettings,
  img: HTMLImageElement,
  inpaintCanvas: HTMLCanvasElement,
  depthCanvas: HTMLCanvasElement,
  onProgress: (pct: number) => void
): Promise<{ filename: string; formatLabel: string }> {
  const { width, height } = getEvenDimensions(photo.aspectRatio, 1280);
  const engine = createExportEngine(
    width,
    height,
    settings,
    img,
    inpaintCanvas,
    depthCanvas,
    photo.aspectRatio
  );

  const mimeCandidates = [
    "video/mp4;codecs=avc1.42E01E",
    "video/mp4",
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
  ];
  const supportedMime =
    mimeCandidates.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) ||
    "";

  if (!supportedMime) {
    engine.dispose();
    throw new Error("Tu navegador no admite grabación de video WebM/MP4.");
  }

  const isMp4 = supportedMime.includes("mp4");
  const ext = isMp4 ? "mp4" : "webm";
  const filename = `${sanitizeFilename(photo.name)}_parallax_3d.${ext}`;

  const fps = 30;
  const loopDurationMs = Math.round(Math.max(2400, Math.min(5500, 3600 / settings.speed)));
  const totalFrames = Math.round((loopDurationMs / 1000) * fps);

  const stream = engine.renderer.domElement.captureStream(fps);
  const recorder = new MediaRecorder(stream, {
    mimeType: supportedMime,
    videoBitsPerSecond: 6_500_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });

  recorder.start();

  const frameIntervalMs = 1000 / fps;
  for (let i = 0; i < totalFrames; i++) {
    const t = i / totalFrames;
    engine.renderAtLoopPhase(t);
    onProgress(Math.round(((i + 1) / totalFrames) * 95));
    await new Promise((r) => setTimeout(r, frameIntervalMs));
  }

  recorder.stop();
  await stopped;
  engine.dispose();
  onProgress(100);

  const blob = new Blob(chunks, { type: supportedMime });
  triggerDownload(blob, filename);
  return { filename, formatLabel: ext.toUpperCase() };
}

export async function exportAnimatedGif(
  photo: PhotoAsset,
  settings: ParallaxSettings,
  img: HTMLImageElement,
  inpaintCanvas: HTMLCanvasElement,
  depthCanvas: HTMLCanvasElement,
  onProgress: (pct: number) => void
): Promise<{ filename: string }> {
  const { width, height } = getEvenDimensions(photo.aspectRatio, 640);
  const engine = createExportEngine(
    width,
    height,
    settings,
    img,
    inpaintCanvas,
    depthCanvas,
    photo.aspectRatio
  );

  const frameCount = 36;
  const loopDurationMs = Math.max(2000, Math.min(5000, 3400 / settings.speed));
  const frameDelay = Math.round(loopDurationMs / frameCount);

  const readCanvas = document.createElement("canvas");
  readCanvas.width = width;
  readCanvas.height = height;
  const ctx2d = readCanvas.getContext("2d", { willReadFrequently: true })!;

  const gif = GIFEncoder();

  for (let i = 0; i < frameCount; i++) {
    const t = i / frameCount;
    engine.renderAtLoopPhase(t);
    ctx2d.drawImage(engine.renderer.domElement, 0, 0, width, height);
    const { data } = ctx2d.getImageData(0, 0, width, height);
    const palette = quantize(data, 256);
    const index = applyPalette(data, palette);
    gif.writeFrame(index, width, height, { palette, delay: frameDelay });

    onProgress(Math.round(((i + 1) / frameCount) * 96));
    await new Promise((r) => setTimeout(r, 0));
  }

  gif.finish();
  engine.dispose();
  onProgress(100);

  const bytes = gif.bytes();
  const blob = new Blob([new Uint8Array(bytes)], { type: "image/gif" });
  const filename = `${sanitizeFilename(photo.name)}_parallax_3d.gif`;
  triggerDownload(blob, filename);
  return { filename };
}

export async function exportStereoSBS(
  photo: PhotoAsset,
  settings: ParallaxSettings,
  img: HTMLImageElement,
  inpaintCanvas: HTMLCanvasElement,
  depthCanvas: HTMLCanvasElement
): Promise<{ filename: string }> {
  const { width, height } = getEvenDimensions(photo.aspectRatio, 1280);
  const engine = createExportEngine(
    width,
    height,
    settings,
    img,
    inpaintCanvas,
    depthCanvas,
    photo.aspectRatio
  );

  const eyeSep = 0.08 * (0.4 + settings.depthIntensity * 0.6);

  const sbsCanvas = document.createElement("canvas");
  sbsCanvas.width = width * 2;
  sbsCanvas.height = height;
  const ctx = sbsCanvas.getContext("2d")!;

  engine.renderAtLoopPhase(0, -eyeSep);
  ctx.drawImage(engine.renderer.domElement, 0, 0, width, height);

  engine.renderAtLoopPhase(0, eyeSep);
  ctx.drawImage(engine.renderer.domElement, width, 0, width, height);

  engine.dispose();

  const blob = await new Promise<Blob>((resolve, reject) =>
    sbsCanvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Error generando SBS"))), "image/png")
  );
  const filename = `${sanitizeFilename(photo.name)}_3D_SBS.png`;
  triggerDownload(blob, filename);
  return { filename };
}

export async function exportAnaglyphPNG(
  photo: PhotoAsset,
  settings: ParallaxSettings,
  img: HTMLImageElement,
  inpaintCanvas: HTMLCanvasElement,
  depthCanvas: HTMLCanvasElement
): Promise<{ filename: string }> {
  const { width, height } = getEvenDimensions(photo.aspectRatio, 1440);
  const engine = createExportEngine(
    width,
    height,
    settings,
    img,
    inpaintCanvas,
    depthCanvas,
    photo.aspectRatio,
    "anaglyph"
  );

  engine.renderAtLoopPhase(0, 0);

  const blob = await new Promise<Blob>((resolve, reject) =>
    engine.renderer.domElement.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Error generando anaglifo"))),
      "image/png"
    )
  );
  engine.dispose();

  const filename = `${sanitizeFilename(photo.name)}_Anaglyph_3D.png`;
  triggerDownload(blob, filename);
  return { filename };
}

export async function exportDepthMapPNG(
  photo: PhotoAsset,
  depthCanvas: HTMLCanvasElement
): Promise<{ filename: string }> {
  const out = document.createElement("canvas");
  out.width = photo.width;
  out.height = photo.height;
  const ctx = out.getContext("2d")!;
  ctx.drawImage(depthCanvas, 0, 0, photo.width, photo.height);

  const blob = await new Promise<Blob>((resolve, reject) =>
    out.toBlob((b) => (b ? resolve(b) : reject(new Error("Error generando mapa PNG"))), "image/png")
  );
  const filename = `${sanitizeFilename(photo.name)}_depth.png`;
  triggerDownload(blob, filename);
  return { filename };
}

function canvasToDataUrl(
  source: HTMLImageElement | HTMLCanvasElement,
  maxDim: number,
  mime: "image/jpeg" | "image/png",
  quality = 0.92
): string {
  const sw = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const sh = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
  const scale = Math.min(1, maxDim / Math.max(sw, sh));
  const w = Math.max(32, Math.round(sw * scale));
  const h = Math.max(32, Math.round(sh * scale));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d")!.drawImage(source, 0, 0, w, h);
  return c.toDataURL(mime, quality);
}

/**
 * Generates a 100% self-contained, zero-dependency HTML5 + WebGL interactive 3D viewer
 * preserving the exact uploaded image aspect ratio and user adjustments.
 */
export function exportInteractiveHtml(
  photo: PhotoAsset,
  settings: ParallaxSettings,
  img: HTMLImageElement,
  inpaintCanvas: HTMLCanvasElement,
  depthCanvas: HTMLCanvasElement
): { filename: string } {
  const colorUrl = canvasToDataUrl(img, 1800, "image/jpeg", 0.92);
  const inpaintUrl = canvasToDataUrl(inpaintCanvas, 768, "image/jpeg", 0.85);
  const depthUrl = canvasToDataUrl(depthCanvas, 640, "image/png");

  const safeTitle = photo.name.replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const aspectCss = `${photo.width} / ${photo.height}`;

  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${safeTitle} — Visor Parallax 3D</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 100%; height: 100%;
    background: #09090b; color: #f4f4f5;
    font-family: system-ui, -apple-system, sans-serif;
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    overflow: hidden;
  }
  .stage {
    width: 100%; height: 100%;
    padding: 20px;
    display: flex; align-items: center; justify-content: center;
  }
  .frame {
    position: relative;
    aspect-ratio: ${aspectCss};
    max-width: 100%;
    max-height: 100%;
    width: auto;
    height: auto;
    border-radius: 10px;
    overflow: hidden;
    box-shadow: 0 25px 65px rgba(0,0,0,0.75);
    border: 1px solid rgba(255,255,255,0.1);
  }
  canvas { width: 100%; height: 100%; display: block; }
  .hud {
    position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%);
    background: rgba(18, 18, 22, 0.88);
    border: 1px solid rgba(255,255,255,0.12);
    border-radius: 10px; padding: 8px 14px;
    font-size: 12px; color: #a1a1aa;
    display: flex; align-items: center; gap: 12px;
  }
  .hud strong { color: #f59e0b; font-weight: 600; }
  .hud button {
    background: rgba(255,255,255,0.08); color: #f4f4f5;
    border: 1px solid rgba(255,255,255,0.14); border-radius: 6px;
    padding: 4px 10px; font-size: 12px; cursor: pointer;
  }
  .hud button:hover { background: rgba(255,255,255,0.16); }
</style>
</head>
<body>
<div class="stage">
  <div class="frame" id="frame">
    <canvas id="gl"></canvas>
  </div>
</div>
<div class="hud">
  <span><strong>Relieve 3D</strong> · ${photo.width} × ${photo.height}</span>
  <span>Mueve el ratón o inclina el dispositivo</span>
  <button id="toggleAuto">Auto: Activo</button>
</div>
<script>
(() => {
  const COLOR_SRC = ${JSON.stringify(colorUrl)};
  const INPAINT_SRC = ${JSON.stringify(inpaintUrl)};
  const DEPTH_SRC = ${JSON.stringify(depthUrl)};
  const CFG = {
    depth: ${settings.depthIntensity},
    focus: ${settings.focusPlane},
    bokeh: ${settings.bokehAmount},
    light: ${settings.lightRelief},
    overscan: ${settings.overscan},
    speed: ${settings.speed},
    aspect: ${photo.aspectRatio},
    mode: ${JSON.stringify(settings.motionMode)}
  };

  const canvas = document.getElementById("gl");
  const frame = document.getElementById("frame");
  const gl = canvas.getContext("webgl2", { antialias: true }) || canvas.getContext("webgl", { antialias: true });
  if (!gl) return;

  const vsSource = \`
    attribute vec3 aPos;
    attribute vec2 aUv;
    uniform sampler2D uDepth;
    uniform float uDepthScale;
    uniform float uFocus;
    uniform float uScale;
    uniform vec2 uCam;
    uniform float uCamZ;
    uniform float uAspect;
    varying vec2 vUv;
    varying float vDepth;
    varying float vCliff;
    void main() {
      vUv = aUv;
      float dC = texture2D(uDepth, aUv).r;
      vec2 stepUv = vec2(0.004, 0.004);
      float dL = texture2D(uDepth, aUv - vec2(stepUv.x, 0.0)).r;
      float dR = texture2D(uDepth, aUv + vec2(stepUv.x, 0.0)).r;
      float dD = texture2D(uDepth, aUv - vec2(0.0, stepUv.y)).r;
      float dU = texture2D(uDepth, aUv + vec2(0.0, stepUv.y)).r;
      float dSmooth = dC * 0.5 + (dL + dR + dD + dU) * 0.125;
      vCliff = max(abs(dR - dL), abs(dU - dD));
      float border = smoothstep(0.0, 0.025, aUv.x) * smoothstep(1.0, 0.975, aUv.x)
                   * smoothstep(0.0, 0.025, aUv.y) * smoothstep(1.0, 0.975, aUv.y);
      float z = (dSmooth - uFocus) * uDepthScale * 0.42 * border;
      vec3 p = vec3(aPos.x * uAspect * uScale, aPos.y * uScale, z);
      vec3 rel = p - vec3(uCam.x, uCam.y, 2.905 + uCamZ);
      // LookAt projection approximation
      float fovFactor = 2.905;
      vec2 proj = (rel.xy / -rel.z) * fovFactor;
      gl_Position = vec4(proj.x / uAspect, proj.y, clamp(-rel.z / 10.0, -1.0, 1.0), 1.0);
      vDepth = dSmooth;
    }
  \`;

  const fsSource = \`
    precision highp float;
    uniform sampler2D uColor;
    uniform sampler2D uInpaint;
    uniform sampler2D uDepth;
    uniform float uFocus;
    uniform float uBokeh;
    uniform float uLight;
    uniform float uDepthScale;
    uniform vec2 uCam;
    varying vec2 vUv;
    varying float vDepth;
    varying float vCliff;
    void main() {
      float depth = texture2D(uDepth, vUv).r;
      float steep = smoothstep(0.045, 0.16, vCliff) * clamp(length(uCam) * 4.5 * uDepthScale, 0.0, 0.88);
      vec3 cSharp = texture2D(uColor, vUv).rgb;
      vec3 cFill = texture2D(uInpaint, vUv).rgb;
      vec3 col = mix(cSharp, cFill, steep);
      float coc = abs(depth - uFocus) * uBokeh * 0.012;
      if (coc > 0.0005) {
        vec3 acc = col;
        for (int i = 0; i < 6; i++) {
          float ang = float(i) * 1.047197;
          vec2 suv = clamp(vUv + vec2(cos(ang), sin(ang)) * coc, 0.001, 0.999);
          acc += texture2D(uColor, suv).rgb;
        }
        col = acc / 7.0;
      }
      gl_FragColor = vec4(col, 1.0);
    }
  \`;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  }
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSource));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSource));
  gl.linkProgram(prog);
  gl.useProgram(prog);

  // Build dense grid
  const segY = 160, segX = Math.max(64, Math.round(160 * CFG.aspect));
  const verts = [], uvs = [], indices = [];
  for (let y = 0; y <= segY; y++) {
    const v = y / segY;
    for (let x = 0; x <= segX; x++) {
      const u = x / segX;
      verts.push((u - 0.5) * 2.0, (v - 0.5) * 2.0, 0);
      uvs.push(u, 1.0 - v);
    }
  }
  for (let y = 0; y < segY; y++) {
    for (let x = 0; x < segX; x++) {
      const a = y * (segX + 1) + x;
      const b = a + 1;
      const c = a + (segX + 1);
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const posBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
  const locPos = gl.getAttribLocation(prog, "aPos");
  gl.enableVertexAttribArray(locPos);
  gl.vertexAttribPointer(locPos, 3, gl.FLOAT, false, 0, 0);

  const uvBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uvs), gl.STATIC_DRAW);
  const locUv = gl.getAttribLocation(prog, "aUv");
  gl.enableVertexAttribArray(locUv);
  gl.vertexAttribPointer(locUv, 2, gl.FLOAT, false, 0, 0);

  const idxBuf = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices.length <= 65535 ? indices : []), gl.STATIC_DRAW);
  // Use Uint32 if supported
  const extUint = gl.getExtension("OES_element_index_uint");
  const use32 = indices.length > 65535 && (extUint || gl instanceof WebGL2RenderingContext);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, use32 ? new Uint32Array(indices) : new Uint16Array(indices), gl.STATIC_DRAW);

  function loadTex(url, unit, name) {
    return new Promise((res) => {
      const img = new Image();
      img.onload = () => {
        const tex = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.uniform1i(gl.getUniformLocation(prog, name), unit);
        res();
      };
      img.src = url;
    });
  }

  let auto = CFG.mode !== "interactive";
  let px = 0, py = 0, cx = 0, cy = 0, cz = 0, phase = 0;
  const btn = document.getElementById("toggleAuto");
  btn.textContent = "Auto: " + (auto ? "Activo" : "Pausa");
  btn.onclick = () => {
    auto = !auto;
    btn.textContent = "Auto: " + (auto ? "Activo" : "Pausa");
  };

  window.addEventListener("pointermove", (e) => {
    px = (e.clientX / window.innerWidth) * 2 - 1;
    py = -((e.clientY / window.innerHeight) * 2 - 1);
  });
  window.addEventListener("deviceorientation", (e) => {
    if (e.gamma !== null && e.beta !== null) {
      px = Math.max(-1, Math.min(1, e.gamma / 30));
      py = Math.max(-1, Math.min(1, (e.beta - 45) / 30));
    }
  });

  function resize() {
    const r = frame.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(2, Math.round(r.width * dpr));
    canvas.height = Math.max(2, Math.round(r.height * dpr));
    gl.viewport(0, 0, canvas.width, canvas.height);
  }
  window.addEventListener("resize", resize);

  Promise.all([
    loadTex(COLOR_SRC, 0, "uColor"),
    loadTex(INPAINT_SRC, 1, "uInpaint"),
    loadTex(DEPTH_SRC, 2, "uDepth"),
  ]).then(() => {
    resize();
    gl.enable(gl.DEPTH_TEST);
    gl.uniform1f(gl.getUniformLocation(prog, "uDepthScale"), CFG.depth);
    gl.uniform1f(gl.getUniformLocation(prog, "uFocus"), CFG.focus);
    gl.uniform1f(gl.getUniformLocation(prog, "uBokeh"), CFG.bokeh);
    gl.uniform1f(gl.getUniformLocation(prog, "uLight"), CFG.light);
    gl.uniform1f(gl.getUniformLocation(prog, "uScale"), 1.0 + CFG.overscan + CFG.depth * 0.085);
    gl.uniform1f(gl.getUniformLocation(prog, "uAspect"), CFG.aspect);

    let last = performance.now();
    function loop(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (auto) phase += dt * 1.45 * CFG.speed;
      const amp = 0.22 * (0.45 + CFG.depth * 0.55);
      const tx = (auto ? Math.sin(phase) * amp : 0) + px * amp * (auto ? 0.45 : 1.2);
      const ty = (auto ? Math.cos(phase) * amp * 0.55 : 0) + py * amp * (auto ? 0.4 : 1.0);
      const tz = auto ? Math.sin(phase * 2) * amp * 0.2 : 0;
      cx += (tx - cx) * Math.min(1, dt * 8);
      cy += (ty - cy) * Math.min(1, dt * 8);
      cz += (tz - cz) * Math.min(1, dt * 8);

      gl.clearColor(0.035, 0.035, 0.043, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform2f(gl.getUniformLocation(prog, "uCam"), cx, cy);
      gl.uniform1f(gl.getUniformLocation(prog, "uCamZ"), cz);
      gl.drawElements(gl.TRIANGLES, indices.length, use32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);
  });
})();
</script>
</body>
</html>`;

  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const filename = `${sanitizeFilename(photo.name)}_interactivo_3d.html`;
  triggerDownload(blob, filename);
  return { filename };
}
