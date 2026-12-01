export type MotionMode = "orbit" | "pendulum" | "dolly" | "vertical" | "interactive";

export type ViewMode = "3d" | "depth" | "anaglyph";

export type DepthSource = "optical" | "gemini" | "neural";

export type ExportFormat = "video" | "gif" | "html" | "sbs" | "anaglyph" | "depth";

export interface ParallaxSettings {
  depthIntensity: number; // 0.1 to 2.0 (default 0.85)
  edgeSmoothing: number; // 0 to 1.0 (default 0.35)
  speed: number; // 0.1 to 2.5 (default 0.85)
  bokehAmount: number; // 0 to 1.0 (default 0.25)
  focusPlane: number; // 0 to 1.0 (default 0.55)
  overscan: number; // 0 to 0.22 (default 0.08)
  lightRelief: number; // 0 to 1.0 (default 0.28)
  invertDepth: boolean;
  motionMode: MotionMode;
  viewMode: ViewMode;
  paused: boolean;
}

export const DEFAULT_PARALLAX_SETTINGS: ParallaxSettings = {
  depthIntensity: 0.9,
  edgeSmoothing: 0.35,
  speed: 0.85,
  bokehAmount: 0.22,
  focusPlane: 0.58,
  overscan: 0.09,
  lightRelief: 0.28,
  invertDepth: false,
  motionMode: "orbit",
  viewMode: "3d",
  paused: false,
};

export interface PhotoAsset {
  id: string;
  name: string;
  src: string;
  width: number;
  height: number;
  aspectRatio: number;
  aspectLabel: string;
}

export interface SemanticSubjectHint {
  label?: string;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  depth: number;
  edgeFalloff?: number;
}

export interface SemanticDepthHints {
  sceneType?: string;
  hasSky?: boolean;
  horizonY?: number;
  groundDepthStrength?: number;
  vanishingPoint?: {
    x: number;
    y: number;
    strength: number;
  };
  subjects?: SemanticSubjectHint[];
}
