import { AsciiSettings, ColourMode, PaletteKey, VideoMeta } from '../types/studio';

export const DEFAULT_VIDEO_URL = '/assets/aistudio/VID-20261014-WA0008_1_eb65c082.mp4';

// Exact properties verified directly with ffprobe on the untouched uploaded video
export const VERIFIED_DEFAULT_META: VideoMeta = {
  name: 'VID-20261014-WA0008_1.mp4',
  width: 324,
  height: 150,
  duration: 16.25,
  fps: 29.97,
  frameCount: 487,
  sizeBytes: 1510333,
  aspectRatio: 324 / 150,
  isDefaultSource: true,
};

// Ordered dark -> bright for pure black cinematic background
export const ASCII_PALETTES: Record<PaletteKey, { label: string; chars: string }> = {
  classic: {
    label: 'Classic Eye Detail',
    chars: ' .:-=+*B&8$W%#@',
  },
  bold: {
    label: 'Bold Signature',
    chars: ' .,-~:;=!*#$@W8',
  },
  minimal: {
    label: 'Minimal Fine',
    chars: ' .·:;+*#%@',
  },
  cinema: {
    label: 'Dense Cinema',
    chars: " .`-_':,;^=+/\"|)\\<>)iv%xclrs{*}I?!][1taeo7zjLunT#JCwfy325Fp6mqSghVd4EgXPGb$B8W&%#@",
  },
};

export const COLOUR_MODES: Array<{ id: ColourMode; label: string; swatch: string; note: string }> = [
  {
    id: 'original',
    label: 'Original',
    swatch: 'linear-gradient(135deg, #fde68a, #d97757, #3f2e21)',
    note: 'True pixel RGB sampled from the original video',
  },
  {
    id: 'romantic',
    label: 'Rose',
    swatch: 'linear-gradient(135deg, #fbcfe8, #ec4899, #7e22ce)',
    note: 'Warm rose, orchid pink, and soft violet glow',
  },
  {
    id: 'rainbow',
    label: 'Prism',
    swatch: 'linear-gradient(135deg, #fb7185, #fbbf24, #34d399, #38bdf8, #a78bfa)',
    note: 'Smooth chromatic wave tinted over real contours',
  },
  {
    id: 'cyan',
    label: 'Cyan',
    swatch: 'linear-gradient(135deg, #ecfeff, #22d3ee, #1d4ed8)',
    note: 'Deep sapphire shadows to luminous ice catchlights',
  },
  {
    id: 'amber',
    label: 'Amber',
    swatch: 'linear-gradient(135deg, #fef3c7, #f59e0b, #78350f)',
    note: 'Candlelit copper, gold, and warm ivory contrast',
  },
];

export const DEFAULT_SETTINGS: AsciiSettings = {
  columns: 124,
  paletteKey: 'classic',
  density: 1.0,
  brightness: 0.08,
  contrast: 1.24,
  gamma: 0.94,
  colourIntensity: 1.2,
  colourMode: 'original',
  glowStrength: 0.42,
  temporalSmoothing: 0.28,
  edgeBoost: 0.24,
  showIntro: true,
  showOutro: true,
  exportPreset: '1080p',
};

export const INTRO_LINE = 'Somewhere in this universe...';
export const OUTRO_LINES = [
  'Millions of stars, countless galaxies...',
  'Yet my favourite universe is in your eyes.',
] as const;
export const FINAL_LINE = 'Made with love, just for you. ♥';

export const INTRO_DURATION_S = 3.6;
export const OUTRO_1_DURATION_S = 4.4;
export const OUTRO_2_DURATION_S = 3.2;

export const VERIFIED_STREAM_SPECS = [
  { label: 'Source File', value: 'VID-20261014-WA0008_1.mp4' },
  { label: 'Resolution', value: '324 × 150 px' },
  { label: 'Aspect Ratio', value: '2.16 : 1 (wide eye crop)' },
  { label: 'Frame Rate', value: '29.97 fps (30/1 nominal)' },
  { label: 'Total Frames', value: '487 untouched frames' },
  { label: 'Video Codec', value: 'H.264 / AVC High (bt709)' },
  { label: 'Audio Stream', value: 'AAC-LC · 48 kHz · Stereo' },
  { label: 'File Size', value: '1.44 MB (1,510,333 bytes)' },
];
