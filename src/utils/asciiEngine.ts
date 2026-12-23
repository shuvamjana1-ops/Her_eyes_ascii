import { AsciiSettings, PythonProjectFile } from '../types/studio';
import { ASCII_PALETTES, FINAL_LINE, INTRO_LINE, OUTRO_LINES } from './videoSpecs';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

function easeInOut(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const h6 = (((h % 1) + 1) % 1) * 6;
  const i = Math.floor(h6) % 6;
  const f = h6 - Math.floor(h6);
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);

  switch (i) {
    case 0: return [v * 255, t * 255, p * 255];
    case 1: return [q * 255, v * 255, p * 255];
    case 2: return [p * 255, v * 255, t * 255];
    case 3: return [p * 255, q * 255, v * 255];
    case 4: return [t * 255, p * 255, v * 255];
    default: return [v * 255, p * 255, q * 255];
  }
}

export class WebAsciiEyeEngine {
  private sampleCanvas: HTMLCanvasElement;
  private sampleCtx: CanvasRenderingContext2D;
  private glowCanvas: HTMLCanvasElement;
  private glowCtx: CanvasRenderingContext2D;

  private prevLum: Float32Array | null = null;
  private prevR: Float32Array | null = null;
  private prevG: Float32Array | null = null;
  private prevB: Float32Array | null = null;
  private rawLum: Float32Array | null = null;
  private sharpenedLum: Float32Array | null = null;
  private lastCols = 0;
  private lastRows = 0;

  constructor() {
    this.sampleCanvas = document.createElement('canvas');
    const sCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });
    if (!sCtx) throw new Error('Could not initialize 2D sampling context.');
    this.sampleCtx = sCtx;

    this.glowCanvas = document.createElement('canvas');
    const gCtx = this.glowCanvas.getContext('2d');
    if (!gCtx) throw new Error('Could not initialize 2D glow context.');
    this.glowCtx = gCtx;
  }

  public resetTemporal(): void {
    this.prevLum = null;
    this.prevR = null;
    this.prevG = null;
    this.prevB = null;
  }

  private ensureBuffers(cols: number, rows: number): void {
    if (cols === this.lastCols && rows === this.lastRows && this.prevLum) return;
    const total = cols * rows;
    this.sampleCanvas.width = cols;
    this.sampleCanvas.height = rows;
    this.prevLum = new Float32Array(total);
    this.prevR = new Float32Array(total);
    this.prevG = new Float32Array(total);
    this.prevB = new Float32Array(total);
    this.rawLum = new Float32Array(total);
    this.sharpenedLum = new Float32Array(total);
    this.lastCols = cols;
    this.lastRows = rows;
  }

  public renderFrame(
    targetCtx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    video: HTMLVideoElement,
    settings: AsciiSettings,
    timeSec: number,
    options?: {
      fadeAlpha?: number;
      showOriginal?: boolean;
      splitRatio?: number | null;
    }
  ): { cols: number; rows: number } {
    const srcW = video.videoWidth || 324;
    const srcH = video.videoHeight || 150;
    const aspect = srcW / srcH;

    // Clear pure black cinematic canvas
    targetCtx.fillStyle = '#000000';
    targetCtx.fillRect(0, 0, canvasW, canvasH);

    // Compute centred draw rect preserving original eye aspect ratio
    const padX = canvasW * 0.96;
    const padY = canvasH * 0.92;
    let drawW = padX;
    let drawH = drawW / aspect;
    if (drawH > padY) {
      drawH = padY;
      drawW = drawH * aspect;
    }
    const offsetX = (canvasW - drawW) * 0.5;
    const offsetY = (canvasH - drawH) * 0.5;

    const fade = options?.fadeAlpha ?? 1;
    if (fade <= 0.005) {
      return { cols: settings.columns, rows: Math.max(16, Math.round((settings.columns / aspect) * 0.55)) };
    }

    if (options?.showOriginal) {
      targetCtx.save();
      targetCtx.globalAlpha = fade;
      targetCtx.drawImage(video, offsetX, offsetY, drawW, drawH);
      targetCtx.restore();
      return { cols: settings.columns, rows: Math.max(16, Math.round((settings.columns / aspect) * 0.55)) };
    }

    // Character cell geometry tuned for JetBrains Mono (width/height ≈ 0.58)
    const charAspect = 0.56;
    const cols = Math.max(52, Math.min(200, Math.round(settings.columns)));
    const rows = Math.max(18, Math.round((cols / aspect) * charAspect));
    this.ensureBuffers(cols, rows);

    const cellW = drawW / cols;
    const cellH = drawH / rows;
    const fontSize = Math.max(6, Math.min(cellH * 1.06, cellW / charAspect * 1.08));

    // Downsample real video frame (untouched pixel data)
    this.sampleCtx.imageSmoothingEnabled = true;
    this.sampleCtx.imageSmoothingQuality = 'high';
    this.sampleCtx.drawImage(video, 0, 0, cols, rows);
    const imgData = this.sampleCtx.getImageData(0, 0, cols, rows).data;

    const rawLum = this.rawLum!;
    const sharpened = this.sharpenedLum!;
    const prevLum = this.prevLum!;
    const prevR = this.prevR!;
    const prevG = this.prevG!;
    const prevB = this.prevB!;

    // Pass 1: ITU-R BT.709 perceived luminance
    for (let i = 0, p = 0; i < cols * rows; i++, p += 4) {
      rawLum[i] = (0.2126 * imgData[p] + 0.7152 * imgData[p + 1] + 0.0722 * imgData[p + 2]) / 255;
    }

    // Pass 2: Gentle 3x3 unsharp edge boost preserves eyelashes, eyelid crease, and pupil glints
    const edgeBoost = settings.edgeBoost;
    if (edgeBoost > 0.01) {
      for (let y = 0; y < rows; y++) {
        const y0 = y > 0 ? y - 1 : y;
        const y1 = y < rows - 1 ? y + 1 : y;
        for (let x = 0; x < cols; x++) {
          const x0 = x > 0 ? x - 1 : x;
          const x1 = x < cols - 1 ? x + 1 : x;
          const idx = y * cols + x;
          const neighborAvg =
            (rawLum[y0 * cols + x] +
              rawLum[y1 * cols + x] +
              rawLum[y * cols + x0] +
              rawLum[y * cols + x1]) *
            0.25;
          sharpened[idx] = rawLum[idx] + (rawLum[idx] - neighborAvg) * edgeBoost * 1.6;
        }
      }
    } else {
      sharpened.set(rawLum);
    }

    const palette = ASCII_PALETTES[settings.paletteKey].chars;
    const maxIdx = palette.length - 1;
    const invGamma = 1 / Math.max(0.3, settings.gamma);
    const invDensity = 1 / Math.max(0.35, settings.density);
    const smoothBase = Math.max(0, Math.min(0.85, settings.temporalSmoothing));
    const intensity = Math.max(0, Math.min(2, settings.colourIntensity));
    const mode = settings.colourMode;
    const hasPrev = this.prevLum !== null;

    targetCtx.save();
    targetCtx.globalAlpha = fade;
    targetCtx.font = `600 ${fontSize.toFixed(2)}px "JetBrains Mono", ui-monospace, monospace`;
    targetCtx.textAlign = 'center';
    targetCtx.textBaseline = 'middle';

    // Draw original image clipped to the left side when split wipe mode is active
    const splitRatio = options?.splitRatio;
    const splitActive = typeof splitRatio === 'number' && splitRatio > 0 && splitRatio < 1;
    const splitX = splitActive ? offsetX + drawW * splitRatio : offsetX;

    if (splitActive) {
      targetCtx.save();
      targetCtx.beginPath();
      targetCtx.rect(offsetX, offsetY, splitX - offsetX, drawH);
      targetCtx.clip();
      targetCtx.drawImage(video, offsetX, offsetY, drawW, drawH);
      targetCtx.restore();

      targetCtx.save();
      targetCtx.beginPath();
      targetCtx.rect(splitX, offsetY, offsetX + drawW - splitX, drawH);
      targetCtx.clip();
    }

    const startCol = splitActive ? Math.max(0, Math.floor((splitX - offsetX) / cellW)) : 0;

    for (let y = 0; y < rows; y++) {
      const cy = offsetY + (y + 0.5) * cellH;
      const yNorm = y / Math.max(1, rows - 1);

      for (let x = startCol; x < cols; x++) {
        const idx = y * cols + x;
        const p = idx * 4;

        let lum = (sharpened[idx] - 0.5) * settings.contrast + 0.5 + settings.brightness;
        lum = clamp01(lum);
        if (settings.gamma !== 1) {
          lum = Math.pow(Math.max(lum, 1e-6), invGamma);
        }

        let r = imgData[p];
        let g = imgData[p + 1];
        let b = imgData[p + 2];

        // Adaptive temporal smoothing reduces grain flicker without softening blinks
        if (smoothBase > 0 && hasPrev && prevLum[idx] > 0) {
          const delta = Math.abs(lum - prevLum[idx]);
          const dynAlpha = smoothBase * Math.exp(-delta * 7.5);
          lum = lum * (1 - dynAlpha) + prevLum[idx] * dynAlpha;
          r = r * (1 - dynAlpha) + prevR[idx] * dynAlpha;
          g = g * (1 - dynAlpha) + prevG[idx] * dynAlpha;
          b = b * (1 - dynAlpha) + prevB[idx] * dynAlpha;
        }

        prevLum[idx] = lum;
        prevR[idx] = r;
        prevG[idx] = g;
        prevB[idx] = b;

        const denseLum = clamp01(Math.pow(lum, invDensity));
        if (denseLum < 0.032) continue;

        const charIdx = Math.round(denseLum * maxIdx);
        const ch = palette[charIdx];
        if (ch === ' ') continue;

        // Lift dark/midtones gracefully so colours shine on pure black
        const lift = 0.28 + 0.72 * Math.pow(denseLum, 0.76);
        let br = clamp255(r * lift);
        let bg = clamp255(g * lift);
        let bb = clamp255(b * lift);

        // Apply colour intensity (saturation)
        const cellLum = 0.2126 * br + 0.7152 * bg + 0.0722 * bb;
        let fr = clamp255(cellLum + (br - cellLum) * intensity);
        let fg = clamp255(cellLum + (bg - cellLum) * intensity);
        let fb = clamp255(cellLum + (bb - cellLum) * intensity);

        if (mode === 'original') {
          fr = clamp255(fr * 1.04);
          fb = clamp255(fb * 1.02);
        } else if (mode === 'romantic') {
          const xNorm = x / Math.max(1, cols - 1);
          const wave = 0.88 + 0.16 * Math.sin((xNorm * 2.2 + yNorm * 1.1) * Math.PI + timeSec * 0.5);
          let ar: number, ag: number, ab: number;
          if (denseLum < 0.55) {
            const t = denseLum / 0.55;
            ar = 132 + (244 - 132) * t;
            ag = 32 + (80 - 32) * t;
            ab = 156 + (162 - 156) * t;
          } else {
            const t = (denseLum - 0.55) / 0.45;
            ar = 244 + (255 - 244) * t;
            ag = 80 + (220 - 80) * t;
            ab = 162 + (238 - 162) * t;
          }
          const blend = Math.min(0.88, 0.56 + 0.2 * intensity);
          fr = clamp255(fr * (1 - blend) + ar * wave * blend);
          fg = clamp255(fg * (1 - blend) + ag * wave * blend);
          fb = clamp255(fb * (1 - blend) + ab * wave * blend);
        } else if (mode === 'rainbow') {
          const xNorm = x / Math.max(1, cols - 1);
          const hue = xNorm * 0.82 + yNorm * 0.18 + timeSec * 0.08;
          const [pr, pg, pb] = hsvToRgb(hue, Math.min(0.95, 0.65 * intensity), Math.min(1, 0.25 + 0.9 * denseLum));
          fr = clamp255(fr * 0.26 + pr * 0.74);
          fg = clamp255(fg * 0.26 + pg * 0.74);
          fb = clamp255(fb * 0.26 + pb * 0.74);
        } else if (mode === 'cyan') {
          let ar: number, ag: number, ab: number;
          if (denseLum < 0.6) {
            const t = denseLum / 0.6;
            ar = 18 + (34 - 18) * t;
            ag = 52 + (211 - 52) * t;
            ab = 118 + (238 - 118) * t;
          } else {
            const t = (denseLum - 0.6) / 0.4;
            ar = 34 + (234 - 34) * t;
            ag = 211 + (252 - 211) * t;
            ab = 238 + (255 - 238) * t;
          }
          fr = clamp255(fr * 0.22 + ar * 0.78);
          fg = clamp255(fg * 0.22 + ag * 0.78);
          fb = clamp255(fb * 0.22 + ab * 0.78);
        } else if (mode === 'amber') {
          let ar: number, ag: number, ab: number;
          if (denseLum < 0.6) {
            const t = denseLum / 0.6;
            ar = 92 + (245 - 92) * t;
            ag = 36 + (158 - 36) * t;
            ab = 14 + (62 - 14) * t;
          } else {
            const t = (denseLum - 0.6) / 0.4;
            ar = 245 + (255 - 245) * t;
            ag = 158 + (240 - 158) * t;
            ab = 62 + (206 - 62) * t;
          }
          fr = clamp255(fr * 0.25 + ar * 0.75);
          fg = clamp255(fg * 0.25 + ag * 0.75);
          fb = clamp255(fb * 0.25 + ab * 0.75);
        }

        // Smooth fade into pure black for darkest cells
        const mask = clamp01((denseLum - 0.028) / 0.14);
        const rr = Math.round(fr * mask);
        const gg = Math.round(fg * mask);
        const bb2 = Math.round(fb * mask);
        if (rr + gg + bb2 < 12) continue;

        targetCtx.fillStyle = `rgb(${rr},${gg},${bb2})`;
        targetCtx.fillText(ch, offsetX + (x + 0.5) * cellW, cy);
      }
    }

    if (splitActive) {
      targetCtx.restore();
      // Subtle hairline divider between original video and ASCII eye
      targetCtx.strokeStyle = 'rgba(255,255,255,0.65)';
      targetCtx.lineWidth = 1.5;
      targetCtx.beginPath();
      targetCtx.moveTo(splitX, offsetY);
      targetCtx.lineTo(splitX, offsetY + drawH);
      targetCtx.stroke();
    }

    // Subtle downsampled additive optical glow pass for luminous eye character
    if (settings.glowStrength > 0.02) {
      const gw = Math.max(64, Math.round(canvasW * 0.25));
      const gh = Math.max(36, Math.round(canvasH * 0.25));
      if (this.glowCanvas.width !== gw || this.glowCanvas.height !== gh) {
        this.glowCanvas.width = gw;
        this.glowCanvas.height = gh;
      }
      this.glowCtx.clearRect(0, 0, gw, gh);
      this.glowCtx.save();
      this.glowCtx.filter = 'blur(6px)';
      this.glowCtx.drawImage(targetCtx.canvas, 0, 0, gw, gh);
      this.glowCtx.restore();

      targetCtx.save();
      targetCtx.globalCompositeOperation = 'lighter';
      targetCtx.globalAlpha = settings.glowStrength * 0.42 * fade;
      if (splitActive) {
        targetCtx.beginPath();
        targetCtx.rect(splitX, offsetY, offsetX + drawW - splitX, drawH);
        targetCtx.clip();
      }
      targetCtx.drawImage(this.glowCanvas, 0, 0, canvasW, canvasH);
      targetCtx.restore();
    }

    targetCtx.restore();
    return { cols, rows };
  }

  public renderCinematicCard(
    targetCtx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    phase: 'intro' | 'outro-1' | 'outro-2',
    progress01: number
  ): void {
    const p = clamp01(progress01);
    targetCtx.fillStyle = '#000000';
    targetCtx.fillRect(0, 0, canvasW, canvasH);

    // Subtle distant ambient nebula glow behind romantic text
    const rad = targetCtx.createRadialGradient(
      canvasW * 0.5,
      canvasH * 0.5,
      0,
      canvasW * 0.5,
      canvasH * 0.5,
      Math.max(canvasW, canvasH) * 0.45
    );
    rad.addColorStop(0, 'rgba(244, 63, 94, 0.08)');
    rad.addColorStop(0.55, 'rgba(139, 92, 246, 0.03)');
    rad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    targetCtx.fillStyle = rad;
    targetCtx.fillRect(0, 0, canvasW, canvasH);

    targetCtx.save();
    targetCtx.textAlign = 'center';
    targetCtx.textBaseline = 'middle';

    const mainSize = Math.max(24, Math.min(54, Math.round(canvasH * 0.072)));
    const subSize = Math.max(18, Math.min(40, Math.round(canvasH * 0.052)));

    if (phase === 'intro') {
      const typed = Math.round(INTRO_LINE.length * Math.min(1, p / 0.58));
      const text = INTRO_LINE.slice(0, typed);
      const alpha = p < 0.72 ? easeInOut(p / 0.16) : 1 - easeInOut((p - 0.72) / 0.28);
      targetCtx.font = `italic 500 ${mainSize}px "Cormorant Garamond", Georgia, serif`;
      targetCtx.fillStyle = `rgba(250, 240, 244, ${alpha.toFixed(3)})`;
      targetCtx.fillText(text, canvasW * 0.5, canvasH * 0.5);
    } else if (phase === 'outro-1') {
      const a1 = easeInOut(Math.min(1, p / 0.26));
      const a2 = easeInOut(Math.max(0, Math.min(1, (p - 0.28) / 0.28)));
      const fadeOut = 1 - easeInOut(Math.max(0, (p - 0.80) / 0.20));

      targetCtx.font = `400 ${subSize}px "Cormorant Garamond", Georgia, serif`;
      targetCtx.fillStyle = `rgba(220, 208, 218, ${(a1 * fadeOut).toFixed(3)})`;
      targetCtx.fillText(OUTRO_LINES[0], canvasW * 0.5, canvasH * 0.44);

      targetCtx.font = `italic 500 ${mainSize}px "Cormorant Garamond", Georgia, serif`;
      targetCtx.fillStyle = `rgba(253, 214, 228, ${(a2 * fadeOut).toFixed(3)})`;
      targetCtx.fillText(OUTRO_LINES[1], canvasW * 0.5, canvasH * 0.56);
    } else {
      const aIn = easeInOut(Math.min(1, p / 0.28));
      const aOut = 1 - easeInOut(Math.max(0, (p - 0.82) / 0.18));
      const alpha = aIn * aOut;

      targetCtx.font = `500 ${mainSize}px "Cormorant Garamond", Georgia, serif`;
      targetCtx.fillStyle = `rgba(255, 228, 236, ${alpha.toFixed(3)})`;
      targetCtx.fillText(FINAL_LINE, canvasW * 0.5, canvasH * 0.5);
    }

    targetCtx.restore();
  }
}

export async function downloadPythonProjectZip(
  files: PythonProjectFile[],
  includeDefaultVideo = true
): Promise<void> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const root = zip.folder('HER_EYES');
  if (!root) return;

  for (const file of files) {
    root.file(file.name, file.content);
  }
  root.folder('output')?.file('.gitkeep', '');
  root.folder('assets')?.file('.gitkeep', '');

  if (includeDefaultVideo) {
    try {
      const resp = await fetch('/assets/aistudio/VID-20261014-WA0008_1_eb65c082.mp4');
      if (resp.ok) {
        const blob = await resp.blob();
        root.folder('input')?.file('original_eye_video.mp4', blob);
      }
    } catch {
      // keep zip valid even if video fetch is skipped
    }
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(zipBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'HER_EYES_Python_Project.zip';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
