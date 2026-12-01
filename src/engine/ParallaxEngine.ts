import * as THREE from "three";
import type { MotionMode, ParallaxSettings } from "../types/parallax";

export function detectSoftwareWebGL(): boolean {
  try {
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl2");
    if (!gl) return true;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export function computeCameraOffset(
  mode: MotionMode,
  phase: number, // 0..2*PI
  pointerX: number,
  pointerY: number,
  intensity: number
): { camX: number; camY: number; camZOffset: number } {
  const amp = 0.22 * (0.45 + intensity * 0.55);
  let camX = 0;
  let camY = 0;
  let camZOffset = 0;

  switch (mode) {
    case "orbit":
      camX = Math.sin(phase) * amp;
      camY = Math.cos(phase) * amp * 0.55;
      camZOffset = Math.sin(phase * 2) * amp * 0.25;
      break;
    case "pendulum":
      camX = Math.sin(phase) * amp * 1.15;
      camY = -Math.abs(Math.cos(phase)) * amp * 0.2 + amp * 0.1;
      camZOffset = Math.cos(phase) * amp * 0.15;
      break;
    case "dolly":
      camX = Math.sin(phase) * amp * 0.35;
      camY = Math.sin(phase * 0.5) * amp * 0.15;
      camZOffset = Math.sin(phase) * amp * 1.15;
      break;
    case "vertical":
      camX = Math.sin(phase * 0.5) * amp * 0.22;
      camY = Math.sin(phase) * amp * 0.95;
      camZOffset = Math.cos(phase) * amp * 0.18;
      break;
    case "interactive":
      camX = pointerX * amp * 1.35;
      camY = pointerY * amp * 1.15;
      camZOffset = -(Math.abs(pointerX) + Math.abs(pointerY)) * amp * 0.2;
      break;
  }

  // Blend subtle pointer nudge even in auto modes so user always feels tactile response
  if (mode !== "interactive") {
    camX += pointerX * amp * 0.4;
    camY += pointerY * amp * 0.35;
  }

  return { camX, camY, camZOffset };
}

const VERTEX_SHADER = /* glsl */ `
  uniform sampler2D uDepthMap;
  uniform float uDepthScale;
  uniform float uFocusPlane;
  uniform vec2 uTexelSize;

  varying vec2 vUv;
  varying float vDepth;
  varying float vEdgeCliff;

  void main() {
    vUv = uv;

    // Sample 5-tap depth to keep displacement continuous across high-density mesh
    float dC = texture2D(uDepthMap, uv).r;
    float dL = texture2D(uDepthMap, uv - vec2(uTexelSize.x * 1.5, 0.0)).r;
    float dR = texture2D(uDepthMap, uv + vec2(uTexelSize.x * 1.5, 0.0)).r;
    float dD = texture2D(uDepthMap, uv - vec2(0.0, uTexelSize.y * 1.5)).r;
    float dU = texture2D(uDepthMap, uv + vec2(0.0, uTexelSize.y * 1.5)).r;

    float dSmooth = dC * 0.5 + (dL + dR + dD + dU) * 0.125;
    float cliff = max(abs(dR - dL), abs(dU - dD));

    // Gently pin the outer 1.5% border to zero displacement so frame borders stay razor-clean
    float borderFade = smoothstep(0.0, 0.025, uv.x)
                     * smoothstep(1.0, 0.975, uv.x)
                     * smoothstep(0.0, 0.025, uv.y)
                     * smoothstep(1.0, 0.975, uv.y);

    float zDisp = (dSmooth - uFocusPlane) * uDepthScale * 0.42 * borderFade;

    vec3 displaced = position;
    displaced.z += zDisp;

    vDepth = dSmooth;
    vEdgeCliff = cliff;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uColorMap;
  uniform sampler2D uInpaintMap;
  uniform sampler2D uDepthMap;
  uniform float uFocusPlane;
  uniform float uBokeh;
  uniform float uLightRelief;
  uniform float uDepthScale;
  uniform float uViewMode; // 0.0 = 3D, 1.0 = Depth Map
  uniform vec2 uTexelSize;
  uniform vec2 uCamShift;

  varying vec2 vUv;
  varying float vDepth;
  varying float vEdgeCliff;

  vec3 sampleColorWithInpaint(vec2 uv, float cliffMask) {
    vec3 sharp = texture2D(uColorMap, uv).rgb;
    vec3 filled = texture2D(uInpaintMap, uv).rgb;
    return mix(sharp, filled, cliffMask);
  }

  void main() {
    float depth = texture2D(uDepthMap, vUv).r;

    if (uViewMode > 0.5) {
      // Studio Depth Map preview with subtle amber focal plane indicator
      vec3 gray = vec3(pow(depth, 0.95));
      float focalBand = 1.0 - smoothstep(0.0, 0.014, abs(depth - uFocusPlane));
      vec3 amber = vec3(0.96, 0.62, 0.04);
      vec3 preview = mix(gray, amber, focalBand * 0.65);
      gl_FragColor = vec4(preview, 1.0);
      return;
    }

    // Disocclusion mask: activates only on steep depth cliffs when camera is offset
    float camOffsetMag = length(uCamShift);
    float steepness = smoothstep(0.045, 0.16, vEdgeCliff) * clamp(camOffsetMag * 4.5 * uDepthScale, 0.0, 0.88);

    // Optical Depth-of-Field Bokeh (8-tap Poisson disc)
    float coc = abs(depth - uFocusPlane) * uBokeh * 0.012;
    vec3 color = sampleColorWithInpaint(vUv, steepness);

    if (coc > 0.0005) {
      vec2 offsets[8];
      offsets[0] = vec2(-0.707, -0.707);
      offsets[1] = vec2( 0.707, -0.707);
      offsets[2] = vec2(-0.707,  0.707);
      offsets[3] = vec2( 0.707,  0.707);
      offsets[4] = vec2(-1.000,  0.000);
      offsets[5] = vec2( 1.000,  0.000);
      offsets[6] = vec2( 0.000, -1.000);
      offsets[7] = vec2( 0.000,  1.000);

      vec3 accum = color;
      float weightSum = 1.0;
      for (int i = 0; i < 8; i++) {
        vec2 sUv = clamp(vUv + offsets[i] * coc, vec2(0.001), vec2(0.999));
        float sDepth = texture2D(uDepthMap, sUv).r;
        // Foreground elements bleed slightly less over sharp focal subject
        float w = 1.0 - smoothstep(0.0, 0.3, max(0.0, depth - sDepth)) * 0.35;
        accum += sampleColorWithInpaint(sUv, steepness * 0.5) * w;
        weightSum += w;
      }
      color = accum / weightSum;
    }

    // Subtle 3D Relief Micro-Lighting responding to camera angle
    if (uLightRelief > 0.01) {
      float dL = texture2D(uDepthMap, vUv - vec2(uTexelSize.x * 2.0, 0.0)).r;
      float dR = texture2D(uDepthMap, vUv + vec2(uTexelSize.x * 2.0, 0.0)).r;
      float dD = texture2D(uDepthMap, vUv - vec2(0.0, uTexelSize.y * 2.0)).r;
      float dU = texture2D(uDepthMap, vUv + vec2(0.0, uTexelSize.y * 2.0)).r;

      vec3 normal = normalize(vec3((dL - dR) * 4.2, (dD - dU) * 4.2, 1.0));
      vec3 lightDir = normalize(vec3(uCamShift.x * 1.8 + 0.25, uCamShift.y * 1.8 + 0.35, 1.0));
      float diff = dot(normal, lightDir);
      float shading = 1.0 + (diff - 0.85) * uLightRelief * 0.32;
      // Subtle atmospheric depth lift on far background
      float rimLift = (1.0 - depth) * uLightRelief * 0.04;
      color = clamp(color * shading + vec3(rimLift), 0.0, 1.0);
    }

    gl_FragColor = vec4(color, 1.0);
  }
`;

export class ParallaxEngine {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly isSoftwareGl: boolean;

  private mesh: THREE.Mesh | null = null;
  private material: THREE.ShaderMaterial | null = null;
  private colorTexture: THREE.Texture | null = null;
  private inpaintTexture: THREE.Texture | null = null;
  private depthTexture: THREE.Texture | null = null;

  private settings: ParallaxSettings;
  private imageAspect = 16 / 9;
  private baseCameraZ = 2.905;

  private frameId = 0;
  private lastTime = performance.now();
  private phase = 0;
  private pointerX = 0;
  private pointerY = 0;
  private currentCamX = 0;
  private currentCamY = 0;
  private currentCamZ = 0;
  private disposed = false;

  private onContextLostCb?: () => void;
  private onContextRestoredCb?: () => void;

  // Anaglyph render targets (lazy created only when viewMode === 'anaglyph' or export)
  private leftTarget: THREE.WebGLRenderTarget | null = null;
  private rightTarget: THREE.WebGLRenderTarget | null = null;
  private compositeScene: THREE.Scene | null = null;
  private compositeCamera: THREE.OrthographicCamera | null = null;
  private compositeMat: THREE.ShaderMaterial | null = null;

  constructor(
    container: HTMLElement | null,
    initialSettings: ParallaxSettings,
    options?: {
      preserveDrawingBuffer?: boolean;
      width?: number;
      height?: number;
      onContextLost?: () => void;
      onContextRestored?: () => void;
    }
  ) {
    this.settings = { ...initialSettings };
    this.isSoftwareGl = detectSoftwareWebGL();
    this.onContextLostCb = options?.onContextLost;
    this.onContextRestoredCb = options?.onContextRestored;

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: "high-performance",
      preserveDrawingBuffer: options?.preserveDrawingBuffer ?? false,
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;

    const pixelRatio = options?.preserveDrawingBuffer
      ? 1
      : this.isSoftwareGl
      ? 1
      : Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(pixelRatio);

    if (container) {
      const rect = container.getBoundingClientRect();
      this.renderer.setSize(Math.max(1, rect.width), Math.max(1, rect.height));
      this.renderer.domElement.style.width = "100%";
      this.renderer.domElement.style.height = "100%";
      this.renderer.domElement.style.display = "block";
      container.innerHTML = "";
      container.appendChild(this.renderer.domElement);
    } else if (options?.width && options?.height) {
      this.renderer.setSize(options.width, options.height, false);
    }

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x09090b);

    const fov = 38;
    this.baseCameraZ = 1.0 / Math.tan(THREE.MathUtils.degToRad(fov / 2));
    this.camera = new THREE.PerspectiveCamera(fov, this.imageAspect, 0.1, 30);
    this.camera.position.set(0, 0, this.baseCameraZ);

    this.renderer.domElement.addEventListener("webglcontextlost", this.handleContextLost);
    this.renderer.domElement.addEventListener("webglcontextrestored", this.handleContextRestored);
  }

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.stopLoop();
    this.onContextLostCb?.();
  };

  private handleContextRestored = () => {
    this.onContextRestoredCb?.();
    this.startLoop();
  };

  public setTextures(
    colorSource: HTMLImageElement | HTMLCanvasElement,
    inpaintCanvas: HTMLCanvasElement,
    depthCanvas: HTMLCanvasElement,
    aspectRatio: number
  ) {
    this.imageAspect = aspectRatio;
    this.camera.aspect = aspectRatio;
    this.camera.updateProjectionMatrix();

    // Dispose old textures & mesh cleanly
    this.colorTexture?.dispose();
    this.inpaintTexture?.dispose();
    this.depthTexture?.dispose();

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    this.colorTexture = new THREE.Texture(colorSource);
    this.colorTexture.colorSpace = THREE.SRGBColorSpace;
    this.colorTexture.minFilter = THREE.LinearMipmapLinearFilter;
    this.colorTexture.magFilter = THREE.LinearFilter;
    this.colorTexture.anisotropy = maxAniso;
    this.colorTexture.needsUpdate = true;

    this.inpaintTexture = new THREE.CanvasTexture(inpaintCanvas);
    this.inpaintTexture.colorSpace = THREE.SRGBColorSpace;
    this.inpaintTexture.minFilter = THREE.LinearFilter;
    this.inpaintTexture.magFilter = THREE.LinearFilter;
    this.inpaintTexture.needsUpdate = true;

    this.depthTexture = new THREE.CanvasTexture(depthCanvas);
    this.depthTexture.colorSpace = THREE.NoColorSpace;
    this.depthTexture.minFilter = THREE.LinearFilter;
    this.depthTexture.magFilter = THREE.LinearFilter;
    this.depthTexture.generateMipmaps = false;
    this.depthTexture.needsUpdate = true;

    const texelSize = new THREE.Vector2(1 / depthCanvas.width, 1 / depthCanvas.height);

    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
    }

    const segsY = this.isSoftwareGl ? 140 : 220;
    const segsX = Math.max(64, Math.min(340, Math.round(segsY * aspectRatio)));
    const geometry = new THREE.PlaneGeometry(2 * aspectRatio, 2, segsX, segsY);

    if (!this.material) {
      this.material = new THREE.ShaderMaterial({
        uniforms: {
          uColorMap: { value: this.colorTexture },
          uInpaintMap: { value: this.inpaintTexture },
          uDepthMap: { value: this.depthTexture },
          uDepthScale: { value: this.settings.depthIntensity },
          uFocusPlane: { value: this.settings.focusPlane },
          uBokeh: { value: this.settings.bokehAmount },
          uLightRelief: { value: this.settings.lightRelief },
          uViewMode: { value: this.settings.viewMode === "depth" ? 1.0 : 0.0 },
          uTexelSize: { value: texelSize },
          uCamShift: { value: new THREE.Vector2(0, 0) },
        },
        vertexShader: VERTEX_SHADER,
        fragmentShader: FRAGMENT_SHADER,
      });
    } else {
      this.material.uniforms.uColorMap.value = this.colorTexture;
      this.material.uniforms.uInpaintMap.value = this.inpaintTexture;
      this.material.uniforms.uDepthMap.value = this.depthTexture;
      this.material.uniforms.uTexelSize.value.copy(texelSize);
    }

    this.mesh = new THREE.Mesh(geometry, this.material);
    this.scene.add(this.mesh);
    this.applySafeScale();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }
  }

  public updateDepthTexture(depthCanvas: HTMLCanvasElement) {
    if (!this.material) return;
    this.depthTexture?.dispose();
    this.depthTexture = new THREE.CanvasTexture(depthCanvas);
    this.depthTexture.colorSpace = THREE.NoColorSpace;
    this.depthTexture.minFilter = THREE.LinearFilter;
    this.depthTexture.magFilter = THREE.LinearFilter;
    this.depthTexture.generateMipmaps = false;
    this.depthTexture.needsUpdate = true;

    this.material.uniforms.uDepthMap.value = this.depthTexture;
    this.material.uniforms.uTexelSize.value.set(
      1 / depthCanvas.width,
      1 / depthCanvas.height
    );
  }

  public updateSettings(next: ParallaxSettings) {
    this.settings = { ...next };
    if (this.material) {
      this.material.uniforms.uDepthScale.value = next.depthIntensity;
      this.material.uniforms.uFocusPlane.value = next.focusPlane;
      this.material.uniforms.uBokeh.value = next.bokehAmount;
      this.material.uniforms.uLightRelief.value = next.lightRelief;
      this.material.uniforms.uViewMode.value = next.viewMode === "depth" ? 1.0 : 0.0;
    }
    this.applySafeScale();
  }

  private applySafeScale() {
    if (!this.mesh) return;
    // Scale slightly so oblique parallax viewing angles never reveal canvas edges
    const autoMargin = this.settings.depthIntensity * 0.085;
    const scale = 1.0 + this.settings.overscan + autoMargin;
    this.mesh.scale.set(scale, scale, 1.0);
  }

  public setPointer(nx: number, ny: number) {
    this.pointerX = THREE.MathUtils.clamp(nx, -1, 1);
    this.pointerY = THREE.MathUtils.clamp(ny, -1, 1);
  }

  public resize(width: number, height: number) {
    if (width <= 0 || height <= 0) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = this.imageAspect;
    this.camera.updateProjectionMatrix();
    this.disposeStereoTargets();
  }

  private ensureStereoComposer(w: number, h: number) {
    if (
      this.leftTarget &&
      this.leftTarget.width === w &&
      this.leftTarget.height === h
    ) {
      return;
    }
    this.disposeStereoTargets();

    this.leftTarget = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
    });
    this.rightTarget = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
    });

    this.compositeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.compositeScene = new THREE.Scene();
    this.compositeMat = new THREE.ShaderMaterial({
      uniforms: {
        uLeft: { value: this.leftTarget.texture },
        uRight: { value: this.rightTarget.texture },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D uLeft;
        uniform sampler2D uRight;
        varying vec2 vUv;
        void main() {
          vec3 l = texture2D(uLeft, vUv).rgb;
          vec3 r = texture2D(uRight, vUv).rgb;
          // Dubois-inspired balanced red/cyan anaglyph
          gl_FragColor = vec4(l.r * 0.92 + l.g * 0.08, r.g * 0.95, r.b * 0.95, 1.0);
        }
      `,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.compositeMat);
    this.compositeScene.add(quad);
  }

  private disposeStereoTargets() {
    this.leftTarget?.dispose();
    this.rightTarget?.dispose();
    this.leftTarget = null;
    this.rightTarget = null;
    if (this.compositeScene) {
      this.compositeScene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
        }
      });
      this.compositeScene = null;
    }
    this.compositeMat?.dispose();
    this.compositeMat = null;
  }

  private renderFrame() {
    if (!this.mesh || !this.material) {
      this.renderer.render(this.scene, this.camera);
      return;
    }

    if (this.settings.viewMode === "anaglyph") {
      const size = new THREE.Vector2();
      this.renderer.getDrawingBufferSize(size);
      const w = Math.max(2, Math.round(size.x));
      const h = Math.max(2, Math.round(size.y));
      this.ensureStereoComposer(w, h);

      const eyeSep = 0.075 * (0.4 + this.settings.depthIntensity * 0.6);
      const baseX = this.currentCamX;
      const baseY = this.currentCamY;
      const baseZ = this.baseCameraZ + this.currentCamZ;

      // Left eye
      this.camera.position.set(baseX - eyeSep, baseY, baseZ);
      this.camera.lookAt(0, 0, 0);
      this.material.uniforms.uCamShift.value.set(baseX - eyeSep, baseY);
      this.renderer.setRenderTarget(this.leftTarget);
      this.renderer.render(this.scene, this.camera);

      // Right eye
      this.camera.position.set(baseX + eyeSep, baseY, baseZ);
      this.camera.lookAt(0, 0, 0);
      this.material.uniforms.uCamShift.value.set(baseX + eyeSep, baseY);
      this.renderer.setRenderTarget(this.rightTarget);
      this.renderer.render(this.scene, this.camera);

      this.renderer.setRenderTarget(null);
      if (this.compositeScene && this.compositeCamera) {
        this.renderer.render(this.compositeScene, this.compositeCamera);
      }
      return;
    }

    this.camera.position.set(
      this.currentCamX,
      this.currentCamY,
      this.baseCameraZ + this.currentCamZ
    );
    this.camera.lookAt(0, 0, 0);
    this.material.uniforms.uCamShift.value.set(this.currentCamX, this.currentCamY);
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Deterministic render at normalized loop phase t in [0, 1) for Video / GIF / Stereo export
   */
  public renderAtLoopPhase(t: number, stereoEyeOffset = 0) {
    const angle = t * Math.PI * 2;
    const mode =
      this.settings.motionMode === "interactive" ? "orbit" : this.settings.motionMode;
    const { camX, camY, camZOffset } = computeCameraOffset(
      mode,
      angle,
      0,
      0,
      this.settings.depthIntensity
    );
    this.currentCamX = camX + stereoEyeOffset;
    this.currentCamY = camY;
    this.currentCamZ = camZOffset;
    this.renderFrame();
  }

  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync !== "function") {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = () => {
    if (this.disposed) return;

    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    if (!this.settings.paused && this.settings.motionMode !== "interactive") {
      this.phase += dt * 1.45 * this.settings.speed;
    }

    const { camX, camY, camZOffset } = computeCameraOffset(
      this.settings.motionMode,
      this.phase,
      this.pointerX,
      this.pointerY,
      this.settings.depthIntensity
    );

    const lambda = 9.0;
    this.currentCamX = THREE.MathUtils.damp(this.currentCamX, camX, lambda, dt);
    this.currentCamY = THREE.MathUtils.damp(this.currentCamY, camY, lambda, dt);
    this.currentCamZ = THREE.MathUtils.damp(this.currentCamZ, camZOffset, lambda, dt);

    this.renderFrame();

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  public startLoop() {
    this.stopLoop();
    this.lastTime = performance.now();
    this.tick();
  }

  public stopLoop() {
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
  }

  public dispose() {
    this.disposed = true;
    this.stopLoop();
    this.renderer.domElement.removeEventListener("webglcontextlost", this.handleContextLost);
    this.renderer.domElement.removeEventListener(
      "webglcontextrestored",
      this.handleContextRestored
    );
    this.disposeStereoTargets();
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
    }
    this.material?.dispose();
    this.colorTexture?.dispose();
    this.inpaintTexture?.dispose();
    this.depthTexture?.dispose();
    this.renderer.dispose();
  }
}
