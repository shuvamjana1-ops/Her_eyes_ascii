export type ColourMode =
  | 'original'
  | 'romantic'
  | 'rainbow'
  | 'cyan'
  | 'amber';

export type PaletteKey =
  | 'classic'
  | 'bold'
  | 'minimal'
  | 'cinema';

export type ViewMode = 'ascii' | 'split' | 'side-by-side' | 'original';

export type ExportPreset = '720p' | '1080p';

export type CinemaPhase = 'intro' | 'video' | 'outro-1' | 'outro-2' | 'idle';

export interface AsciiSettings {
  columns: number;
  paletteKey: PaletteKey;
  density: number;
  brightness: number;
  contrast: number;
  gamma: number;
  colourIntensity: number;
  colourMode: ColourMode;
  glowStrength: number;
  temporalSmoothing: number;
  edgeBoost: number;
  showIntro: boolean;
  showOutro: boolean;
  exportPreset: ExportPreset;
}

export interface VideoMeta {
  name: string;
  width: number;
  height: number;
  duration: number;
  fps: number;
  frameCount: number;
  sizeBytes: number;
  aspectRatio: number;
  isDefaultSource: boolean;
}

export interface PythonProjectFile {
  name: string;
  path: string;
  language: 'python' | 'markdown' | 'text';
  size: number;
  content: string;
}
