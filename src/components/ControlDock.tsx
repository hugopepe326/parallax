import React from "react";
import {
  ChevronDown,
  ChevronUp,
  Eye,
  FlipVertical2,
  Pause,
  Play,
  RotateCcw,
  Upload,
} from "lucide-react";
import type { MotionMode, ParallaxSettings, ViewMode } from "../types/parallax";

interface ControlDockProps {
  settings: ParallaxSettings;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onChange: (patch: Partial<ParallaxSettings>) => void;
  onReset: () => void;
  onUploadClick: () => void;
}

const MOTION_MODES: { id: MotionMode; label: string }[] = [
  { id: "orbit", label: "Órbita" },
  { id: "pendulum", label: "Péndulo" },
  { id: "dolly", label: "Zoom 3D" },
  { id: "vertical", label: "Vertical" },
  { id: "interactive", label: "Ratón" },
];

const VIEW_MODES: { id: ViewMode; label: string }[] = [
  { id: "3d", label: "Vista 3D" },
  { id: "depth", label: "Profundidad" },
  { id: "anaglyph", label: "Anaglifo" },
];

interface SliderItemProps {
  label: string;
  valueText: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (val: number) => void;
}

function SliderControl({
  label,
  valueText,
  value,
  min,
  max,
  step,
  onChange,
}: SliderItemProps) {
  return (
    <label className="flex flex-col gap-1.5 min-w-0">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-zinc-400 truncate">{label}</span>
        <span className="font-mono tabular-nums text-zinc-200 shrink-0">{valueText}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="studio-slider w-full"
      />
    </label>
  );
}

export const ControlDock: React.FC<ControlDockProps> = ({
  settings,
  collapsed,
  onToggleCollapse,
  onChange,
  onReset,
  onUploadClick,
}) => {
  return (
    <section
      aria-label="Controles del efecto parallax 3D"
      className="w-full shrink-0 border-t border-white/10 bg-[#121216] transition-transform duration-200"
    >
      {/* Collapse bar */}
      <div className="max-w-[1280px] mx-auto px-4 md:px-6 flex items-center justify-between h-10 border-b border-white/[0.06]">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => onChange({ paused: !settings.paused })}
            disabled={settings.motionMode === "interactive"}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 disabled:opacity-40 disabled:pointer-events-none transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {settings.paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            <span>{settings.paused ? "Reanudar" : "Pausar"}</span>
          </button>

          <div className="hidden sm:flex items-center gap-1 p-0.5 bg-black/40 rounded-lg border border-white/[0.06]">
            {MOTION_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onChange({ motionMode: m.id })}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  settings.motionMode === m.id
                    ? "bg-amber-500 text-zinc-950"
                    : "text-zinc-400 hover:text-zinc-100"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden md:flex items-center gap-1 p-0.5 bg-black/40 rounded-lg border border-white/[0.06]">
            <Eye className="w-3.5 h-3.5 text-zinc-500 ml-1.5 mr-0.5" />
            {VIEW_MODES.map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => onChange({ viewMode: v.id })}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  settings.viewMode === v.id
                    ? "bg-zinc-200 text-zinc-950"
                    : "text-zinc-400 hover:text-zinc-100"
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onToggleCollapse}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {collapsed ? (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                <span>Mostrar ajustes</span>
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                <span>Ocultar ajustes</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Expandable sliders grid */}
      {!collapsed && (
        <div className="max-w-[1280px] mx-auto px-4 md:px-6 py-3.5 flex flex-col gap-3">
          {/* Mobile motion & view selectors */}
          <div className="flex sm:hidden flex-wrap items-center gap-1.5">
            {MOTION_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onChange({ motionMode: m.id })}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  settings.motionMode === m.id
                    ? "bg-amber-500 text-zinc-950"
                    : "bg-white/[0.05] text-zinc-400"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-x-5 gap-y-3 items-end">
            <SliderControl
              label="Profundidad 3D"
              valueText={`${Math.round(settings.depthIntensity * 100)}%`}
              value={settings.depthIntensity}
              min={0.1}
              max={2.0}
              step={0.05}
              onChange={(v) => onChange({ depthIntensity: v })}
            />
            <SliderControl
              label="Suavizado bordes"
              valueText={`${Math.round(settings.edgeSmoothing * 100)}%`}
              value={settings.edgeSmoothing}
              min={0}
              max={1}
              step={0.05}
              onChange={(v) => onChange({ edgeSmoothing: v })}
            />
            <SliderControl
              label="Velocidad"
              valueText={`${settings.speed.toFixed(1)}×`}
              value={settings.speed}
              min={0.1}
              max={2.5}
              step={0.1}
              onChange={(v) => onChange({ speed: v })}
            />
            <SliderControl
              label="Desenfoque Bokeh"
              valueText={`${Math.round(settings.bokehAmount * 100)}%`}
              value={settings.bokehAmount}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => onChange({ bokehAmount: v })}
            />
            <SliderControl
              label="Plano focal"
              valueText={`${Math.round(settings.focusPlane * 100)}%`}
              value={settings.focusPlane}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => onChange({ focusPlane: v })}
            />
            <SliderControl
              label="Relieve de luz"
              valueText={`${Math.round(settings.lightRelief * 100)}%`}
              value={settings.lightRelief}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => onChange({ lightRelief: v })}
            />
            <SliderControl
              label="Encuadre seguro"
              valueText={`${Math.round(settings.overscan * 100)}%`}
              value={settings.overscan}
              min={0}
              max={0.22}
              step={0.01}
              onChange={(v) => onChange({ overscan: v })}
            />
          </div>

          {/* Secondary utility row */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-white/[0.05]">
            <div className="flex items-center gap-2 md:hidden">
              {VIEW_MODES.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => onChange({ viewMode: v.id })}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    settings.viewMode === v.id
                      ? "bg-zinc-200 text-zinc-950"
                      : "bg-white/[0.05] text-zinc-400"
                  }`}
                >
                  {v.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onUploadClick}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Cambiar foto</span>
              </button>

              <button
                type="button"
                onClick={() => onChange({ invertDepth: !settings.invertDepth })}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  settings.invertDepth
                    ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                    : "bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300"
                }`}
              >
                <FlipVertical2 className="w-3.5 h-3.5" />
                <span>Invertir profundidad</span>
              </button>

              <button
                type="button"
                onClick={onReset}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restablecer</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
