import { pipeline, env } from "@huggingface/transformers";

env.allowLocalModels = false;

interface DepthPipelineResult {
  depth?: {
    data: Uint8Array | Uint8ClampedArray;
    width: number;
    height: number;
    channels?: number;
  };
  predicted_depth?: {
    data: Float32Array;
    dims: number[];
  };
}

let depthEstimatorPromise: Promise<(input: string) => Promise<DepthPipelineResult>> | null = null;

async function getEstimator() {
  if (!depthEstimatorPromise) {
    depthEstimatorPromise = (async () => {
      const hasWebGpu = typeof navigator !== "undefined" && "gpu" in navigator;
      try {
        const pipe = await pipeline(
          "depth-estimation",
          "onnx-community/depth-anything-v2-small",
          {
            device: hasWebGpu ? "webgpu" : "wasm",
          }
        );
        return pipe as unknown as (input: string) => Promise<DepthPipelineResult>;
      } catch {
        const pipe = await pipeline(
          "depth-estimation",
          "onnx-community/depth-anything-v2-small",
          {
            device: "wasm",
          }
        );
        return pipe as unknown as (input: string) => Promise<DepthPipelineResult>;
      }
    })();
  }
  return depthEstimatorPromise;
}

self.onmessage = async (event: MessageEvent<{ id: number; imageDataUrl: string }>) => {
  const { id, imageDataUrl } = event.data;
  try {
    self.postMessage({ id, status: "loading-model" });
    const estimator = await getEstimator();
    self.postMessage({ id, status: "inferring" });

    const output = await estimator(imageDataUrl);

    if (output.predicted_depth && output.predicted_depth.data && output.predicted_depth.dims) {
      const dims = output.predicted_depth.dims;
      const height = dims[dims.length - 2];
      const width = dims[dims.length - 1];
      const raw = output.predicted_depth.data;
      let minVal = Infinity;
      let maxVal = -Infinity;
      for (let i = 0; i < raw.length; i++) {
        if (raw[i] < minVal) minVal = raw[i];
        if (raw[i] > maxVal) maxVal = raw[i];
      }
      const range = Math.max(1e-5, maxVal - minVal);
      const normalized = new Uint8ClampedArray(width * height);
      for (let i = 0; i < width * height; i++) {
        normalized[i] = Math.round(((raw[i] - minVal) / range) * 255);
      }
      self.postMessage(
        { id, status: "done", width, height, depthArray: normalized },
        { transfer: [normalized.buffer] }
      );
      return;
    }

    if (output.depth && output.depth.data) {
      const { width, height, data, channels = 1 } = output.depth;
      const normalized = new Uint8ClampedArray(width * height);
      for (let i = 0; i < width * height; i++) {
        normalized[i] = data[i * channels];
      }
      self.postMessage(
        { id, status: "done", width, height, depthArray: normalized },
        { transfer: [normalized.buffer] }
      );
      return;
    }

    throw new Error("Modelo sin datos de profundidad");
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error en inferencia neuronal";
    self.postMessage({ id, status: "error", error: message });
  }
};
