import type { SemanticDepthHints } from "../types/parallax";

export interface DepthComputationResult {
  depthCanvas: HTMLCanvasElement;
  inpaintCanvas: HTMLCanvasElement;
  rawDepth: Float32Array;
  width: number;
  height: number;
}

/**
 * Downscale image cleanly while preserving exact aspect ratio
 */
export function createWorkingCanvas(
  img: HTMLImageElement | HTMLCanvasElement,
  maxDimension: number
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; width: number; height: number } {
  const srcW = img instanceof HTMLImageElement ? img.naturalWidth : img.width;
  const srcH = img instanceof HTMLImageElement ? img.naturalHeight : img.height;
  const scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
  const width = Math.max(32, Math.round(srcW * scale));
  const height = Math.max(32, Math.round(srcH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, width, height);
  return { canvas, ctx, width, height };
}

/**
 * Joint Bilateral Filter guided by original RGB image luminance & color.
 * Snaps coarse depth cues cleanly onto sharp photographic edges.
 */
function jointBilateralFilter(
  depth: Float32Array,
  rgb: Uint8ClampedArray,
  w: number,
  h: number,
  radius: number,
  sigmaColor: number,
  sigmaSpace: number
): Float32Array {
  const out = new Float32Array(w * h);
  const twoSigmaColorSq = 2 * sigmaColor * sigmaColor;
  const twoSigmaSpaceSq = 2 * sigmaSpace * sigmaSpace;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const pIdx = idx * 4;
      const r0 = rgb[pIdx];
      const g0 = rgb[pIdx + 1];
      const b0 = rgb[pIdx + 2];

      let sumW = 0;
      let sumD = 0;

      const yMin = Math.max(0, y - radius);
      const yMax = Math.min(h - 1, y + radius);
      const xMin = Math.max(0, x - radius);
      const xMax = Math.min(w - 1, x + radius);

      for (let ny = yMin; ny <= yMax; ny += 2) {
        const dy = ny - y;
        for (let nx = xMin; nx <= xMax; nx += 2) {
          const dx = nx - x;
          const nIdx = ny * w + nx;
          const npIdx = nIdx * 4;

          const dr = rgb[npIdx] - r0;
          const dg = rgb[npIdx + 1] - g0;
          const db = rgb[npIdx + 2] - b0;
          const colorDistSq = dr * dr + dg * dg + db * db;
          const spaceDistSq = dx * dx + dy * dy;

          const weight = Math.exp(
            -spaceDistSq / twoSigmaSpaceSq - colorDistSq / twoSigmaColorSq
          );
          sumW += weight;
          sumD += weight * depth[nIdx];
        }
      }

      out[idx] = sumW > 0 ? sumD / sumW : depth[idx];
    }
  }
  return out;
}

/**
 * Fast multi-cue optical depth estimator + optional Gemini semantic spatial fusion.
 * Preserves exact aspect ratio of the input image.
 */
export function computeOpticalDepth(
  img: HTMLImageElement,
  hints?: SemanticDepthHints
): { rawDepth: Float32Array; width: number; height: number; rgb: Uint8ClampedArray } {
  const { ctx, width, height } = createWorkingCanvas(img, 320);
  const imgData = ctx.getImageData(0, 0, width, height);
  const rgb = imgData.data;
  const total = width * height;

  const luma = new Float32Array(total);
  const sat = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const r = rgb[p] / 255;
    const g = rgb[p + 1] / 255;
    const b = rgb[p + 2] / 255;
    luma[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    sat[i] = maxC > 0 ? (maxC - minC) / maxC : 0;
  }

  // Compute local high-frequency sharpness (focus energy) using 3x3 Sobel + Laplacian proxy
  const focus = new Float32Array(total);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const gx = luma[i + 1] - luma[i - 1];
      const gy = luma[i + width] - luma[i - width];
      focus[i] = Math.min(1, Math.sqrt(gx * gx + gy * gy) * 4.5);
    }
  }

  // Smooth focus energy into a regional sharpness map
  const boxFocus = new Float32Array(total);
  const rad = 10;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let acc = 0;
      let cnt = 0;
      const y0 = Math.max(0, y - rad);
      const y1 = Math.min(height - 1, y + rad);
      const x0 = Math.max(0, x - rad);
      const x1 = Math.min(width - 1, x + rad);
      for (let ny = y0; ny <= y1; ny += 3) {
        for (let nx = x0; nx <= x1; nx += 3) {
          acc += focus[ny * width + nx];
          cnt++;
        }
      }
      boxFocus[y * width + x] = acc / Math.max(1, cnt);
    }
  }

  // Compute global mean color for saliency
  let meanR = 0;
  let meanG = 0;
  let meanB = 0;
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    meanR += rgb[p];
    meanG += rgb[p + 1];
    meanB += rgb[p + 2];
  }
  meanR /= total * 255;
  meanG /= total * 255;
  meanB /= total * 255;

  const horizonY = hints?.horizonY ?? 0.44;
  const hasSky = hints?.hasSky ?? true;
  const groundStrength = hints?.groundDepthStrength ?? 0.72;
  const vp = hints?.vanishingPoint;
  const subjects = hints?.subjects ?? [];

  const coarse = new Float32Array(total);

  for (let y = 0; y < height; y++) {
    const ny = y / (height - 1);
    for (let x = 0; x < width; x++) {
      const nx = x / (width - 1);
      const i = y * width + x;
      const p = i * 4;
      const r = rgb[p] / 255;
      const g = rgb[p + 1] / 255;
      const b = rgb[p + 2] / 255;

      // 1. Vertical ground-plane perspective prior
      let baseDepth = 0.25;
      if (ny > horizonY) {
        const t = (ny - horizonY) / Math.max(0.05, 1 - horizonY);
        baseDepth = 0.22 + Math.pow(t, 0.85) * 0.62 * groundStrength;
      } else {
        const skyT = 1 - ny / Math.max(0.05, horizonY);
        // Atmospheric haze / bright low-texture top regions are distant sky
        const skyLikeness =
          hasSky && luma[i] > 0.48 && (b >= r * 0.88 || sat[i] < 0.25)
            ? Math.max(0, 1 - boxFocus[i] * 2.2)
            : 0.2;
        baseDepth = Math.max(0.02, 0.22 * (1 - skyT * (0.45 + 0.55 * skyLikeness)));
      }

      // 2. Vanishing-point perspective tunnel prior (if detected by Gemini)
      if (vp && vp.strength > 0.15) {
        const dx = nx - vp.x;
        const dy = ny - vp.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const tunnelDepth = Math.min(1, dist * 1.45);
        baseDepth = baseDepth * (1 - vp.strength * 0.55) + tunnelDepth * (vp.strength * 0.55);
      }

      // 3. Sharpness / Focus cue + color saliency
      const colorDist = Math.sqrt(
        (r - meanR) ** 2 + (g - meanG) ** 2 + (b - meanB) ** 2
      );
      const focusCue = Math.min(0.32, boxFocus[i] * 0.55);
      const saliencyCue = Math.min(0.16, colorDist * 0.28);

      let d = baseDepth + focusCue * 0.55 + saliencyCue * 0.45;

      // 4. Semantic foreground/midground subject fusion from Gemini 4 Hydrogen
      for (let s = 0; s < subjects.length; s++) {
        const sub = subjects[s];
        const rx = Math.max(0.04, sub.rx);
        const ry = Math.max(0.04, sub.ry);
        const dx = (nx - sub.cx) / rx;
        const dy = (ny - sub.cy) / ry;
        const ellDist = Math.sqrt(dx * dx + dy * dy);
        if (ellDist < 1.35) {
          const falloff = sub.edgeFalloff ?? 0.35;
          const weight = Math.max(
            0,
            Math.min(1, 1 - Math.max(0, ellDist - (1 - falloff)) / (falloff + 0.35))
          );
          // Blend toward semantic subject depth, modulated by local edge/color coherence
          const smoothW = weight * weight * (3 - 2 * weight);
          d = d * (1 - smoothW * 0.85) + sub.depth * (smoothW * 0.85);
        }
      }

      coarse[i] = Math.max(0, Math.min(1, d));
    }
  }

  // Apply 2 passes of edge-preserving Joint Bilateral Filter so depth snaps to true photo boundaries
  const pass1 = jointBilateralFilter(coarse, rgb, width, height, 10, 28, 7);
  const refined = jointBilateralFilter(pass1, rgb, width, height, 6, 20, 4);

  // Contrast-normalize gently so depth spans full usable range
  let minD = Infinity;
  let maxD = -Infinity;
  for (let i = 0; i < total; i++) {
    if (refined[i] < minD) minD = refined[i];
    if (refined[i] > maxD) maxD = refined[i];
  }
  const span = Math.max(0.15, maxD - minD);
  for (let i = 0; i < total; i++) {
    refined[i] = Math.max(0, Math.min(1, (refined[i] - minD) / span));
  }

  return { rawDepth: refined, width, height, rgb };
}

/**
 * Convert neural worker output (0..255 Uint8ClampedArray) into Float32Array 0..1
 * resized to working dimensions and edge-refined with the source image.
 */
export function prepareNeuralDepth(
  depthArray: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  img: HTMLImageElement
): { rawDepth: Float32Array; width: number; height: number } {
  // Draw neural depth to temp canvas and scale to working canvas matching image aspect
  const tmpCanvas = document.createElement("canvas");
  tmpCanvas.width = srcW;
  tmpCanvas.height = srcH;
  const tmpCtx = tmpCanvas.getContext("2d")!;
  const tmpImgData = tmpCtx.createImageData(srcW, srcH);
  for (let i = 0; i < srcW * srcH; i++) {
    const v = depthArray[i];
    const p = i * 4;
    tmpImgData.data[p] = v;
    tmpImgData.data[p + 1] = v;
    tmpImgData.data[p + 2] = v;
    tmpImgData.data[p + 3] = 255;
  }
  tmpCtx.putImageData(tmpImgData, 0, 0);

  const { ctx, width, height } = createWorkingCanvas(img, 512);
  const scaledCanvas = document.createElement("canvas");
  scaledCanvas.width = width;
  scaledCanvas.height = height;
  const scaledCtx = scaledCanvas.getContext("2d")!;
  scaledCtx.drawImage(tmpCanvas, 0, 0, width, height);
  const scaledData = scaledCtx.getImageData(0, 0, width, height).data;
  const rgbData = ctx.getImageData(0, 0, width, height).data;

  const raw = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    raw[i] = scaledData[i * 4] / 255;
  }

  // Light joint bilateral polish so upscaled neural depth aligns to crisp image edges
  const polished = jointBilateralFilter(raw, rgbData, width, height, 4, 24, 3);
  return { rawDepth: polished, width, height };
}

/**
 * Apply fast separable Gaussian smoothing to a Float32Array depth map
 * based on user's edgeSmoothing parameter (0..1)
 */
export function buildDepthCanvas(
  rawDepth: Float32Array,
  width: number,
  height: number,
  edgeSmoothing: number,
  invert: boolean
): HTMLCanvasElement {
  const total = width * height;
  const work = new Float32Array(rawDepth);

  // Separable blur radius scaled by edgeSmoothing
  const radius = Math.round(edgeSmoothing * 9);
  if (radius >= 1) {
    const temp = new Float32Array(total);
    // Horizontal pass
    for (let y = 0; y < height; y++) {
      const rowOffset = y * width;
      for (let x = 0; x < width; x++) {
        let sum = 0;
        let wSum = 0;
        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(width - 1, x + radius);
        for (let nx = x0; nx <= x1; nx++) {
          const dist = Math.abs(nx - x);
          const weight = radius + 1 - dist;
          sum += work[rowOffset + nx] * weight;
          wSum += weight;
        }
        temp[rowOffset + x] = sum / wSum;
      }
    }
    // Vertical pass
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let sum = 0;
        let wSum = 0;
        const y0 = Math.max(0, y - radius);
        const y1 = Math.min(height - 1, y + radius);
        for (let ny = y0; ny <= y1; ny++) {
          const dist = Math.abs(ny - y);
          const weight = radius + 1 - dist;
          sum += temp[ny * width + x] * weight;
          wSum += weight;
        }
        work[y * width + x] = sum / wSum;
      }
    }
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const out = ctx.createImageData(width, height);
  for (let i = 0; i < total; i++) {
    const d = invert ? 1 - work[i] : work[i];
    const v = Math.max(0, Math.min(255, Math.round(d * 255)));
    const p = i * 4;
    out.data[p] = v;
    out.data[p + 1] = v;
    out.data[p + 2] = v;
    out.data[p + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  return canvas;
}

/**
 * Generates an occlusion-inpainted RGB canvas where background pixels bleed
 * subtly behind foreground silhouettes so 3D parallax camera motion never
 * smears foreground colors across disoccluded background gaps.
 */
export function createOcclusionInpaintCanvas(
  img: HTMLImageElement,
  rawDepth: Float32Array,
  dw: number,
  dh: number
): HTMLCanvasElement {
  const { canvas, ctx, width, height } = createWorkingCanvas(img, Math.max(dw, dh));
  const imgData = ctx.getImageData(0, 0, width, height);
  const src = new Uint8ClampedArray(imgData.data);
  const dst = new Uint8ClampedArray(imgData.data);

  // Resample rawDepth if dimensions differ slightly
  const depth = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(dh - 1, Math.round((y / height) * dh));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(dw - 1, Math.round((x / width) * dw));
      depth[y * width + x] = rawDepth[sy * dw + sx];
    }
  }

  // Dilate lower-depth (background) colors into foreground boundary zones (7 passes)
  const bgDepth = new Float32Array(depth);
  const nextDepth = new Float32Array(depth);

  for (let pass = 0; pass < 7; pass++) {
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        const dCenter = bgDepth[i];
        let minNeighborD = dCenter;
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let wTotal = 0;

        // Check 8 neighbors for significantly deeper background pixels
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            if (ox === 0 && oy === 0) continue;
            const ni = (y + oy) * width + (x + ox);
            const nd = bgDepth[ni];
            if (nd < dCenter - 0.04) {
              const weight = (dCenter - nd) * 10;
              const np = ni * 4;
              sumR += src[np] * weight;
              sumG += src[np + 1] * weight;
              sumB += src[np + 2] * weight;
              wTotal += weight;
              if (nd < minNeighborD) minNeighborD = nd;
            }
          }
        }

        if (wTotal > 0) {
          const p = i * 4;
          dst[p] = Math.round(sumR / wTotal);
          dst[p + 1] = Math.round(sumG / wTotal);
          dst[p + 2] = Math.round(sumB / wTotal);
          nextDepth[i] = minNeighborD;
        }
      }
    }
    src.set(dst);
    bgDepth.set(nextDepth);
  }

  imgData.data.set(src);
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}
