import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Code2,
  Download,
  Film,
  Glasses,
  Image as ImageIcon,
  Layers,
  Loader2,
  X,
} from "lucide-react";
import type { ExportFormat, ParallaxSettings, PhotoAsset } from "../types/parallax";
import {
  exportAnaglyphPNG,
  exportAnimatedGif,
  exportDepthMapPNG,
  exportInteractiveHtml,
  exportStereoSBS,
  exportVideoLoop,
} from "../engine/exporters";

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  photo: PhotoAsset;
  settings: ParallaxSettings;
  imgElement: HTMLImageElement | null;
  inpaintCanvas: HTMLCanvasElement | null;
  depthCanvas: HTMLCanvasElement | null;
}

interface ExportOption {
  id: ExportFormat;
  title: string;
  ext: string;
  description: string;
  icon: React.ReactNode;
}

const EXPORT_OPTIONS: ExportOption[] = [
  {
    id: "video",
    title: "Video HD en bucle",
    ext: "MP4 / WebM",
    description: "Animación fluida a 30 fps lista para Instagram, WhatsApp y reproductores de video.",
    icon: <Film className="w-5 h-5 text-amber-400" />,
  },
  {
    id: "gif",
    title: "GIF animado",
    ext: ".gif",
    description: "Bucle universal compatible con cualquier navegador, móvil o chat.",
    icon: <ImageIcon className="w-5 h-5 text-amber-400" />,
  },
  {
    id: "html",
    title: "Escena interactiva 3D",
    ext: ".html",
    description: "Archivo autónomo WebGL interactivo con ratón y giroscopio móvil sin dependencias.",
    icon: <Code2 className="w-5 h-5 text-amber-400" />,
  },
  {
    id: "sbs",
    title: "Estéreo 3D Side-by-Side",
    ext: ".png",
    description: "Imagen binocular izquierda/derecha para visores VR, monitores 3D y Looking Glass.",
    icon: <Layers className="w-5 h-5 text-amber-400" />,
  },
  {
    id: "anaglyph",
    title: "Anaglifo 3D Rojo-Cian",
    ext: ".png",
    description: "Imagen estereoscópica clásica lista para visualizar con gafas 3D.",
    icon: <Glasses className="w-5 h-5 text-amber-400" />,
  },
  {
    id: "depth",
    title: "Mapa de profundidad",
    ext: ".png",
    description: "Mapa en escala de grises exacto para Facebook 3D Photos y software de edición 3D.",
    icon: <Download className="w-5 h-5 text-amber-400" />,
  },
];

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  photo,
  settings,
  imgElement,
  inpaintCanvas,
  depthCanvas,
}) => {
  const [busyFormat, setBusyFormat] = useState<ExportFormat | null>(null);
  const [progress, setProgress] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busyFormat) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busyFormat, onClose]);

  if (!open) return null;

  const handleExport = async (format: ExportFormat) => {
    if (!imgElement || !inpaintCanvas || !depthCanvas || busyFormat) return;
    setBusyFormat(format);
    setProgress(0);
    setStatusMessage(null);
    setErrorMessage(null);

    try {
      let downloadedName = "";
      if (format === "video") {
        const res = await exportVideoLoop(
          photo,
          settings,
          imgElement,
          inpaintCanvas,
          depthCanvas,
          setProgress
        );
        downloadedName = res.filename;
      } else if (format === "gif") {
        const res = await exportAnimatedGif(
          photo,
          settings,
          imgElement,
          inpaintCanvas,
          depthCanvas,
          setProgress
        );
        downloadedName = res.filename;
      } else if (format === "html") {
        const res = exportInteractiveHtml(
          photo,
          settings,
          imgElement,
          inpaintCanvas,
          depthCanvas
        );
        downloadedName = res.filename;
      } else if (format === "sbs") {
        const res = await exportStereoSBS(
          photo,
          settings,
          imgElement,
          inpaintCanvas,
          depthCanvas
        );
        downloadedName = res.filename;
      } else if (format === "anaglyph") {
        const res = await exportAnaglyphPNG(
          photo,
          settings,
          imgElement,
          inpaintCanvas,
          depthCanvas
        );
        downloadedName = res.filename;
      } else if (format === "depth") {
        const res = await exportDepthMapPNG(photo, depthCanvas);
        downloadedName = res.filename;
      }

      setStatusMessage(`Descarga completada: ${downloadedName}`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "No se pudo completar la exportación."
      );
    } finally {
      setBusyFormat(null);
      setProgress(0);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
    >
      <div className="w-full max-w-2xl bg-[#141418] border border-white/10 rounded-xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <div>
            <h2
              id="export-modal-title"
              className="text-lg font-semibold font-display text-zinc-100"
            >
              Exportar escena con efecto parallax 3D
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5 font-mono tabular-nums">
              {photo.width} × {photo.height} px · Relación {photo.aspectLabel} conservada
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(busyFormat)}
            aria-label="Cerrar ventana de exportación"
            className="p-2 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] disabled:opacity-40 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {busyFormat && (
            <div className="p-3.5 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5 text-sm text-amber-200">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>Generando archivo 3D respetando proporción original…</span>
              </div>
              <span className="font-mono tabular-nums text-xs font-medium text-amber-300">
                {progress}%
              </span>
            </div>
          )}

          {statusMessage && !busyFormat && (
            <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center gap-2.5 text-xs text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="truncate">{statusMessage}</span>
            </div>
          )}

          {errorMessage && !busyFormat && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-200">
              {errorMessage}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {EXPORT_OPTIONS.map((opt) => {
              const isBusy = busyFormat === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={Boolean(busyFormat)}
                  onClick={() => handleExport(opt.id)}
                  className="text-left p-4 rounded-lg bg-[#1b1b21] hover:bg-[#22222a] border border-white/[0.08] hover:border-amber-500/40 disabled:opacity-50 transition-colors flex flex-col gap-2 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {isBusy ? (
                        <Loader2 className="w-5 h-5 text-amber-400 animate-spin shrink-0" />
                      ) : (
                        opt.icon
                      )}
                      <span className="text-sm font-semibold text-zinc-100 truncate">
                        {opt.title}
                      </span>
                    </div>
                    <span className="text-xs font-mono text-zinc-400 shrink-0">
                      {opt.ext}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    {opt.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
