import React, { useCallback, useEffect, useRef, useState } from "react";
import { Download, Loader2, Upload } from "lucide-react";
import { ControlDock } from "./components/ControlDock";
import { ExportModal } from "./components/ExportModal";
import { ParallaxEngine } from "./engine/ParallaxEngine";
import {
  buildDepthCanvas,
  computeOpticalDepth,
  createOcclusionInpaintCanvas,
  createWorkingCanvas,
  prepareNeuralDepth,
} from "./engine/depthGenerator";
import {
  DEFAULT_PARALLAX_SETTINGS,
  type DepthSource,
  type ParallaxSettings,
  type PhotoAsset,
  type SemanticDepthHints,
} from "./types/parallax";

interface DemoPreset {
  id: string;
  label: string;
  name: string;
  src: string;
}

const DEMO_PRESETS: DemoPreset[] = [
  {
    id: "alpine",
    label: "Paisaje",
    name: "paisaje_alpino",
    src: "/src/assets/images/demo_alpine_vista_1796139885780.jpg",
  },
  {
    id: "portrait",
    label: "Retrato",
    name: "retrato_urbano",
    src: "/src/assets/images/demo_street_portrait_1796139888060.jpg",
  },
  {
    id: "conservatory",
    label: "Invernadero",
    name: "invernadero_botanico",
    src: "/src/assets/images/demo_glass_conservatory_1796139887813.jpg",
  },
];

function formatAspectRatio(w: number, h: number): string {
  if (!w || !h) return "1:1";
  const ratio = w / h;
  const known: [number, string][] = [
    [16 / 9, "16:9"],
    [9 / 16, "9:16"],
    [4 / 3, "4:3"],
    [3 / 4, "3:4"],
    [3 / 2, "3:2"],
    [2 / 3, "2:3"],
    [1, "1:1"],
    [21 / 9, "21:9"],
    [4 / 5, "4:5"],
    [5 / 4, "5:4"],
  ];
  for (const [val, label] of known) {
    if (Math.abs(ratio - val) < 0.025) return label;
  }
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(w, h);
  const rw = Math.round(w / d);
  const rh = Math.round(h / d);
  if (rw <= 24 && rh <= 24) return `${rw}:${rh}`;
  return `${ratio.toFixed(2)}:1`;
}

function depthSourceLabel(source: DepthSource, refining: boolean): string {
  if (refining) return "Calculando profundidad 3D…";
  if (source === "neural") return "Profundidad neuronal";
  if (source === "gemini") return "Profundidad espacial IA";
  return "Profundidad óptica";
}

export default function App() {
  const [activePresetId, setActivePresetId] = useState<string>(DEMO_PRESETS[0].id);
  const [photo, setPhoto] = useState<PhotoAsset>({
    id: DEMO_PRESETS[0].id,
    name: DEMO_PRESETS[0].name,
    src: DEMO_PRESETS[0].src,
    width: 1408,
    height: 768,
    aspectRatio: 1408 / 768,
    aspectLabel: "16:9",
  });
  const [settings, setSettings] = useState<ParallaxSettings>(DEFAULT_PARALLAX_SETTINGS);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [depthSource, setDepthSource] = useState<DepthSource>("optical");
  const [isRefining, setIsRefining] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [frameSize, setFrameSize] = useState<{ width: number; height: number }>({
    width: 800,
    height: 450,
  });

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const engineRef = useRef<ParallaxEngine | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const generationIdRef = useRef(0);
  const objectUrlRef = useRef<string | null>(null);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const inpaintCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const depthCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rawDepthRef = useRef<{
    data: Float32Array;
    width: number;
    height: number;
  } | null>(null);
  const settingsRef = useRef<ParallaxSettings>(settings);
  settingsRef.current = settings;

  // Initialize Three.js ParallaxEngine once
  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;

    const engine = new ParallaxEngine(mount, settingsRef.current, {
      onContextLost: () => setContextLost(true),
      onContextRestored: () => setContextLost(false),
    });
    engine.startLoop();
    engineRef.current = engine;

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Initialize Neural Depth Web Worker lazily
  useEffect(() => {
    try {
      const worker = new Worker(new URL("./workers/depthWorker.ts", import.meta.url), {
        type: "module",
      });
      workerRef.current = worker;
      return () => {
        worker.terminate();
        workerRef.current = null;
      };
    } catch {
      return undefined;
    }
  }, []);

  // ResizeObserver keeps frame exact to photo.aspectRatio inside central stage
  const recomputeFrameSize = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const padX = window.innerWidth < 768 ? 24 : 56;
    const padY = window.innerWidth < 768 ? 44 : 56;
    const availW = Math.max(160, rect.width - padX);
    const availH = Math.max(140, rect.height - padY);
    const aspect = photo.aspectRatio || 16 / 9;

    let w: number;
    let h: number;
    if (availW / availH > aspect) {
      h = availH;
      w = Math.round(availH * aspect);
    } else {
      w = availW;
      h = Math.round(availW / aspect);
    }
    w = Math.max(120, Math.round(w));
    h = Math.max(120, Math.round(h));

    setFrameSize({ width: w, height: h });
    engineRef.current?.resize(w, h);
  }, [photo.aspectRatio]);

  useEffect(() => {
    recomputeFrameSize();
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => recomputeFrameSize());
    observer.observe(stage);
    return () => observer.disconnect();
  }, [recomputeFrameSize, dockCollapsed]);

  // Keyboard shortcuts: H toggles controls, Space toggles pause
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (exportOpen) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.key === "h" || e.key === "H") {
        setDockCollapsed((prev) => !prev);
      } else if (e.code === "Space") {
        e.preventDefault();
        setSettings((prev) => ({ ...prev, paused: !prev.paused }));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [exportOpen]);

  // Sync shader uniforms when settings change
  useEffect(() => {
    engineRef.current?.updateSettings(settings);
  }, [settings]);

  // Rebuild depth canvas when edgeSmoothing or invertDepth changes
  useEffect(() => {
    const raw = rawDepthRef.current;
    if (!raw || !engineRef.current) return;
    const nextDepth = buildDepthCanvas(
      raw.data,
      raw.width,
      raw.height,
      settings.edgeSmoothing,
      settings.invertDepth
    );
    depthCanvasRef.current = nextDepth;
    engineRef.current.updateDepthTexture(nextDepth);
  }, [settings.edgeSmoothing, settings.invertDepth]);

  // Load & process active photo through the 3-tier automatic depth pipeline
  useEffect(() => {
    const genId = ++generationIdRef.current;
    let cancelled = false;
    setLoadError(null);
    setIsRefining(true);
    setDepthSource("optical");

    const img = new Image();
    img.crossOrigin = "anonymous";

    img.onload = async () => {
      if (cancelled || generationIdRef.current !== genId) return;

      const natW = img.naturalWidth || 1280;
      const natH = img.naturalHeight || 720;
      const aspect = natW / natH;
      const aspectLabel = formatAspectRatio(natW, natH);

      imgRef.current = img;
      setPhoto((prev) => ({
        ...prev,
        width: natW,
        height: natH,
        aspectRatio: aspect,
        aspectLabel,
      }));

      // Tier 1: Instant optical multi-cue depth (< 80ms)
      const optical = computeOpticalDepth(img);
      rawDepthRef.current = {
        data: optical.rawDepth,
        width: optical.width,
        height: optical.height,
      };
      const depthCanvas = buildDepthCanvas(
        optical.rawDepth,
        optical.width,
        optical.height,
        settingsRef.current.edgeSmoothing,
        settingsRef.current.invertDepth
      );
      const inpaintCanvas = createOcclusionInpaintCanvas(
        img,
        optical.rawDepth,
        optical.width,
        optical.height
      );
      depthCanvasRef.current = depthCanvas;
      inpaintCanvasRef.current = inpaintCanvas;
      engineRef.current?.setTextures(img, inpaintCanvas, depthCanvas, aspect);

      let hasNeuralUpgrade = false;

      // Tier 3 (background): Neural Depth Anything V2 via Web Worker
      const worker = workerRef.current;
      if (worker) {
        const { canvas: workerCanvas } = createWorkingCanvas(img, 512);
        const workerDataUrl = workerCanvas.toDataURL("image/jpeg", 0.9);

        const handleWorkerMessage = (
          ev: MessageEvent<{
            id: number;
            status: string;
            width?: number;
            height?: number;
            depthArray?: Uint8ClampedArray;
          }>
        ) => {
          if (ev.data.id !== genId) return;
          if (ev.data.status === "done" && ev.data.depthArray && ev.data.width && ev.data.height) {
            worker.removeEventListener("message", handleWorkerMessage);
            if (cancelled || generationIdRef.current !== genId) return;

            hasNeuralUpgrade = true;
            const neural = prepareNeuralDepth(
              ev.data.depthArray,
              ev.data.width,
              ev.data.height,
              img
            );
            rawDepthRef.current = {
              data: neural.rawDepth,
              width: neural.width,
              height: neural.height,
            };
            const nDepthCanvas = buildDepthCanvas(
              neural.rawDepth,
              neural.width,
              neural.height,
              settingsRef.current.edgeSmoothing,
              settingsRef.current.invertDepth
            );
            const nInpaintCanvas = createOcclusionInpaintCanvas(
              img,
              neural.rawDepth,
              neural.width,
              neural.height
            );
            depthCanvasRef.current = nDepthCanvas;
            inpaintCanvasRef.current = nInpaintCanvas;
            engineRef.current?.setTextures(img, nInpaintCanvas, nDepthCanvas, aspect);
            setDepthSource("neural");
            setIsRefining(false);
          } else if (ev.data.status === "error") {
            worker.removeEventListener("message", handleWorkerMessage);
            if (!cancelled && generationIdRef.current === genId) {
              setIsRefining(false);
            }
          }
        };

        worker.addEventListener("message", handleWorkerMessage);
        worker.postMessage({ id: genId, imageDataUrl: workerDataUrl });
      }

      // Tier 2 (fast ~1s): Gemini 4 Hydrogen semantic spatial depth fusion
      try {
        const { canvas: apiCanvas } = createWorkingCanvas(img, 512);
        const base64 = apiCanvas.toDataURL("image/jpeg", 0.85).split(",")[1];
        const resp = await fetch("/api/analyze-depth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ imageBase64: base64, mimeType: "image/jpeg" }),
        });

        if (resp.ok && !cancelled && generationIdRef.current === genId && !hasNeuralUpgrade) {
          const json = (await resp.json()) as { hints?: SemanticDepthHints };
          if (json.hints) {
            const fused = computeOpticalDepth(img, json.hints);
            rawDepthRef.current = {
              data: fused.rawDepth,
              width: fused.width,
              height: fused.height,
            };
            const fDepthCanvas = buildDepthCanvas(
              fused.rawDepth,
              fused.width,
              fused.height,
              settingsRef.current.edgeSmoothing,
              settingsRef.current.invertDepth
            );
            const fInpaintCanvas = createOcclusionInpaintCanvas(
              img,
              fused.rawDepth,
              fused.width,
              fused.height
            );
            depthCanvasRef.current = fDepthCanvas;
            inpaintCanvasRef.current = fInpaintCanvas;
            engineRef.current?.setTextures(img, fInpaintCanvas, fDepthCanvas, aspect);
            setDepthSource("gemini");
          }
        }
      } catch {
        // Optical depth remains active seamlessly
      } finally {
        if (!cancelled && generationIdRef.current === genId && !workerRef.current) {
          setIsRefining(false);
        }
        // Ensure spinner settles within a few seconds even if model download is slow
        setTimeout(() => {
          if (!cancelled && generationIdRef.current === genId) {
            setIsRefining(false);
          }
        }, 4500);
      }
    };

    img.onerror = () => {
      if (cancelled || generationIdRef.current !== genId) return;
      setIsRefining(false);
      setLoadError("No se pudo cargar la fotografía seleccionada.");
    };

    img.src = photo.src;

    return () => {
      cancelled = true;
    };
  }, [photo.src]);

  const handleSelectFile = useCallback((file: File) => {
    if (!file.type.startsWith("image/")) {
      setLoadError("Por favor sube un archivo de imagen válido (JPG, PNG o WebP).");
      return;
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
    }
    const url = URL.createObjectURL(file);
    objectUrlRef.current = url;
    setActivePresetId("");
    setPhoto({
      id: `upload_${Date.now()}`,
      name: file.name,
      src: url,
      width: 1280,
      height: 720,
      aspectRatio: 16 / 9,
      aspectLabel: "—",
    });
  }, []);

  const handlePresetClick = (preset: DemoPreset) => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    setActivePresetId(preset.id);
    setPhoto({
      id: preset.id,
      name: preset.name,
      src: preset.src,
      width: 1280,
      height: 720,
      aspectRatio: 16 / 9,
      aspectLabel: "—",
    });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ny = -(((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);
    engineRef.current?.setPointer(nx, ny);
  };

  const handlePointerLeave = () => {
    engineRef.current?.setPointer(0, 0);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleSelectFile(file);
  };

  const updateSettings = useCallback((patch: Partial<ParallaxSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_PARALLAX_SETTINGS);
  }, []);

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#09090b] text-zinc-100 flex flex-col select-none">
      {/* Hidden File Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/avif"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleSelectFile(file);
          e.target.value = "";
        }}
      />

      {/* Strict 3-Zone Top Bar */}
      <header className="h-14 shrink-0 border-b border-white/10 bg-[#0d0d10] px-4 md:px-6 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <span className="font-display text-lg font-bold tracking-tight text-zinc-100 whitespace-nowrap shrink-0">
          Relieve 3D
        </span>

        {/* Zone 2: Concise single-line navigation actions */}
        <nav
          aria-label="Galería y carga"
          className="hidden md:flex items-center gap-6 text-sm font-medium"
        >
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="text-amber-400 hover:text-amber-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Subir foto
          </button>
          {DEMO_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => handlePresetClick(preset)}
              className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activePresetId === preset.id
                  ? "text-zinc-100 underline underline-offset-8 decoration-amber-500 decoration-2"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              {preset.label}
            </button>
          ))}
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setExportOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exportar 3D</span>
          </button>
        </div>
      </header>

      {/* Unobstructed Central 3D Stage */}
      <main
        ref={stageRef}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className="relative flex-1 min-h-0 flex flex-col items-center justify-center p-3 md:p-6 overflow-hidden"
      >
        {/* Exact Aspect-Ratio Frame */}
        <div
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          style={{
            width: `${frameSize.width}px`,
            height: `${frameSize.height}px`,
          }}
          className="relative rounded-lg overflow-hidden border border-white/10 shadow-[0_24px_80px_rgba(0,0,0,0.85)] bg-[#111115]"
        >
          <div ref={canvasMountRef} className="w-full h-full" />

          {contextLost && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0d0d10] p-6 text-center gap-3">
              <img
                src={photo.src}
                alt={photo.name}
                referrerPolicy="no-referrer"
                className="max-h-full max-w-full object-contain opacity-40"
              />
              <p className="text-sm text-zinc-300">
                Contexto gráfico suspendido. Restaurando escena 3D…
              </p>
            </div>
          )}

          {loadError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0d0d10]/95 p-6 text-center gap-3">
              <p className="text-sm text-red-300">{loadError}</p>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-4 py-2 rounded-lg text-xs font-medium bg-amber-500 text-zinc-950 cursor-pointer"
              >
                Elegir otra fotografía
              </button>
            </div>
          )}
        </div>

        {/* Clean Unboxed Metadata Strip Below Frame (Zero-Pill Discipline) */}
        <div className="mt-2.5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-zinc-400">
          <span className="font-mono tabular-nums text-zinc-300">
            {photo.width} × {photo.height}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">Relación {photo.aspectLabel}</span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1.5">
            {isRefining && <Loader2 className="w-3 h-3 animate-spin text-amber-400" />}
            <span>{depthSourceLabel(depthSource, isRefining)}</span>
          </span>
          <span aria-hidden="true" className="hidden sm:inline">
            ·
          </span>
          <span className="hidden sm:inline text-zinc-500">
            Arrastra cualquier foto aquí o mueve el cursor sobre la imagen
          </span>
        </div>

        {/* Drag-and-Drop Overlay */}
        {isDragging && (
          <div className="absolute inset-4 z-30 rounded-xl border-2 border-dashed border-amber-400 bg-[#09090b]/90 flex flex-col items-center justify-center gap-3 pointer-events-none">
            <Upload className="w-8 h-8 text-amber-400" />
            <p className="text-base font-medium text-zinc-100">
              Suelta tu fotografía para generar el parallax 3D automático
            </p>
            <p className="text-xs text-zinc-400">
              Se respetará exactamente la relación de aspecto original
            </p>
          </div>
        )}
      </main>

      {/* Collapsible Studio Control Dock */}
      <ControlDock
        settings={settings}
        collapsed={dockCollapsed}
        onToggleCollapse={() => setDockCollapsed((prev) => !prev)}
        onChange={updateSettings}
        onReset={resetSettings}
        onUploadClick={() => fileInputRef.current?.click()}
      />

      {/* Multi-Format 3D Export Modal */}
      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        photo={photo}
        settings={settings}
        imgElement={imgRef.current}
        inpaintCanvas={inpaintCanvasRef.current}
        depthCanvas={depthCanvasRef.current}
      />
    </div>
  );
}
