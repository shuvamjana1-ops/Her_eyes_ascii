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
  private glowA: HTMLCanvasElement;
  private glowACtx: CanvasRenderingContext2D;
  private glowB: HTMLCanvasElement;
  private glowBCtx: CanvasRenderingContext2D;

  private prevLum: Float32Array | null = null;
  private prevR: Float32Array | null = null;
  private prevG: Float32Array | null = null;
  private prevB: Float32Array | null = null;
  private rawLum: Float32Array | null = null;
  private sharpenedLum: Float32Array | null = null;
  private hasPrevFrame = false;
  private lastCols = 0;
  private lastRows = 0;

  constructor() {
    this.sampleCanvas = document.createElement('canvas');
    const sCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });
    if (!sCtx) throw new Error('Could not initialize 2D sampling context.');
    this.sampleCtx = sCtx;

    // Two tiny canvases for filter-free multi-pass bilinear optical bloom
    // (100% glitch-free across Chrome, Safari, Firefox, and headless renderers)
    this.glowA = document.createElement('canvas');
    const aCtx = this.glowA.getContext('2d');
    if (!aCtx) throw new Error('Could not initialize glow pass A context.');
    this.glowACtx = aCtx;

    this.glowB = document.createElement('canvas');
    const bCtx = this.glowB.getContext('2d');
    if (!bCtx) throw new Error('Could not initialize glow pass B context.');
    this.glowBCtx = bCtx;
  }

  public resetTemporal(): void {
    this.hasPrevFrame = false;
    if (this.prevLum) this.prevLum.fill(0);
    if (this.prevR) this.prevR.fill(0);
    if (this.prevG) this.prevG.fill(0);
    if (this.prevB) this.prevB.fill(0);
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
    this.hasPrevFrame = false;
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
    const aspect = srcW / Math.max(1, srcH);

    // Always reset composite state and clear pure black
    targetCtx.save();
    targetCtx.globalCompositeOperation = 'source-over';
    targetCtx.globalAlpha = 1;
    targetCtx.fillStyle = '#000000';
    targetCtx.fillRect(0, 0, canvasW, canvasH);

    // Compute centred integer draw rect preserving original eye aspect ratio
    const maxW = canvasW * 0.96;
    const maxH = canvasH * 0.92;
    let drawW = maxW;
    let drawH = drawW / aspect;
    if (drawH > maxH) {
      drawH = maxH;
      drawW = drawH * aspect;
    }
    drawW = Math.max(2, Math.floor(drawW));
    drawH = Math.max(2, Math.floor(drawH));
    const offsetX = Math.floor((canvasW - drawW) * 0.5);
    const offsetY = Math.floor((canvasH - drawH) * 0.5);

    const fade = clamp01(options?.fadeAlpha ?? 1);
    if (fade <= 0.004 || video.readyState < 2) {
      targetCtx.restore();
      return {
        cols: settings.columns,
        rows: Math.max(16, Math.round((settings.columns / aspect) * 0.56)),
      };
    }

    if (options?.showOriginal) {
      targetCtx.globalAlpha = fade;
      targetCtx.imageSmoothingEnabled = true;
      targetCtx.imageSmoothingQuality = 'high';
      targetCtx.drawImage(video, offsetX, offsetY, drawW, drawH);
      targetCtx.restore();
      return {
        cols: settings.columns,
        rows: Math.max(16, Math.round((settings.columns / aspect) * 0.56)),
      };
    }

    // Character cell geometry tuned for JetBrains Mono (width/height ≈ 0.56)
    const charAspect = 0.56;
    const cols = Math.max(52, Math.min(200, Math.round(settings.columns)));
    const rows = Math.max(18, Math.round((cols / aspect) * charAspect));
    this.ensureBuffers(cols, rows);

    const cellW = drawW / cols;
    const cellH = drawH / rows;
    const fontSize = Math.max(6, Math.min(cellH * 1.04, (cellW / charAspect) * 1.04));

    // Sample untouched source video frame cleanly into tiny RGB buffer
    this.sampleCtx.globalCompositeOperation = 'copy';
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
    const totalCells = cols * rows;
    for (let i = 0, p = 0; i < totalCells; i++, p += 4) {
      rawLum[i] = (0.2126 * imgData[p] + 0.7152 * imgData[p + 1] + 0.0722 * imgData[p + 2]) / 255;
    }

    // Pass 2: Subtle local edge sharpening preserves eyelashes, eyelid crease, and catchlights
    const edgeBoost = settings.edgeBoost;
    if (edgeBoost > 0.01) {
      for (let y = 0; y < rows; y++) {
        const y0 = y > 0 ? y - 1 : y;
        const y1 = y < rows - 1 ? y + 1 : y;
        const rowOff = y * cols;
        const upOff = y0 * cols;
        const dnOff = y1 * cols;
        for (let x = 0; x < cols; x++) {
          const x0 = x > 0 ? x - 1 : x;
          const x1 = x < cols - 1 ? x + 1 : x;
          const idx = rowOff + x;
          const avg = (rawLum[upOff + x] + rawLum[dnOff + x] + rawLum[rowOff + x0] + rawLum[rowOff + x1]) * 0.25;
          sharpened[idx] = rawLum[idx] + (rawLum[idx] - avg) * edgeBoost * 1.5;
        }
      }
    } else {
      sharpened.set(rawLum);
    }

    const palette = ASCII_PALETTES[settings.paletteKey].chars;
    const maxIdx = palette.length - 1;
    const invGamma = 1 / Math.max(0.3, settings.gamma);
    const invDensity = 1 / Math.max(0.35, settings.density);
    const smoothBase = Math.max(0, Math.min(0.82, settings.temporalSmoothing));
    const intensity = Math.max(0, Math.min(2, settings.colourIntensity));
    const mode = settings.colourMode;
    const usePrev = this.hasPrevFrame && smoothBase > 0;

    // Draw split original half first if active
    const splitRatio = options?.splitRatio;
    const splitActive = typeof splitRatio === 'number' && splitRatio > 0 && splitRatio < 1;
    const splitX = splitActive ? Math.round(offsetX + drawW * splitRatio) : offsetX;

    if (splitActive) {
      targetCtx.save();
      targetCtx.globalAlpha = fade;
      targetCtx.beginPath();
      targetCtx.rect(offsetX, offsetY, splitX - offsetX, drawH);
      targetCtx.clip();
      targetCtx.imageSmoothingEnabled = true;
      targetCtx.imageSmoothingQuality = 'high';
      targetCtx.drawImage(video, offsetX, offsetY, drawW, drawH);
      targetCtx.restore();

      targetCtx.save();
      targetCtx.beginPath();
      targetCtx.rect(splitX, offsetY, offsetX + drawW - splitX, drawH);
      targetCtx.clip();
    }

    targetCtx.globalAlpha = fade;
    targetCtx.font = `600 ${Math.round(fontSize * 10) / 10}px "JetBrains Mono", ui-monospace, monospace`;
    targetCtx.textAlign = 'center';
    targetCtx.textBaseline = 'middle';

    // Precompute cell centre coordinates snapped to whole pixels to prevent text shimmer
    const startCol = splitActive ? Math.max(0, Math.floor((splitX - offsetX) / cellW)) : 0;

    for (let y = 0; y < rows; y++) {
      const cy = Math.round(offsetY + (y + 0.5) * cellH);
      const yNorm = y / Math.max(1, rows - 1);
      const rowOff = y * cols;

      for (let x = startCol; x < cols; x++) {
        const idx = rowOff + x;
        const p = idx * 4;

        let lum = (sharpened[idx] - 0.5) * settings.contrast + 0.5 + settings.brightness;
        lum = clamp01(lum);
        if (settings.gamma !== 1) {
          lum = Math.pow(Math.max(lum, 1e-6), invGamma);
        }

        let r = imgData[p];
        let g = imgData[p + 1];
        let b = imgData[p + 2];

        // Consistent adaptive temporal smoothing (no dark-cell strobing!)
        if (usePrev) {
          const delta = Math.abs(lum - prevLum[idx]);
          const dynAlpha = smoothBase * Math.exp(-delta * 7.5);
          const keep = 1 - dynAlpha;
          lum = lum * keep + prevLum[idx] * dynAlpha;
          r = r * keep + prevR[idx] * dynAlpha;
          g = g * keep + prevG[idx] * dynAlpha;
          b = b * keep + prevB[idx] * dynAlpha;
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

        const lift = 0.28 + 0.72 * Math.pow(denseLum, 0.76);
        const br = clamp255(r * lift);
        const bg = clamp255(g * lift);
        const bb = clamp255(b * lift);

        const cellLum = 0.2126 * br + 0.7152 * bg + 0.0722 * bb;
        let fr = clamp255(cellLum + (br - cellLum) * intensity);
        let fg = clamp255(cellLum + (bg - cellLum) * intensity);
        let fb = clamp255(cellLum + (bb - cellLum) * intensity);

        if (mode === 'original') {
          fr = clamp255(fr * 1.04);
          fb = clamp255(fb * 1.02);
        } else if (mode === 'romantic') {
          const xNorm = x / Math.max(1, cols - 1);
          const wave = 0.88 + 0.14 * Math.sin((xNorm * 2.2 + yNorm * 1.1) * Math.PI + timeSec * 0.45);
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

        const mask = clamp01((denseLum - 0.028) / 0.14);
        const rr = Math.round(fr * mask);
        const gg = Math.round(fg * mask);
        const bb2 = Math.round(fb * mask);
        if (rr + gg + bb2 < 12) continue;

        const cx = Math.round(offsetX + (x + 0.5) * cellW);
        targetCtx.fillStyle = `rgb(${rr},${gg},${bb2})`;
        targetCtx.fillText(ch, cx, cy);
      }
    }

    // Mark frame as stored so next frame blends cleanly
    if (!splitActive) {
      this.hasPrevFrame = true;
    }

    if (splitActive) {
      targetCtx.restore();
    }

    // Filter-free multi-pass bilinear optical bloom (zero CSS filter glitches or flickering!)
    if (settings.glowStrength > 0.02) {
      const aw = Math.max(48, Math.round(canvasW * 0.18));
      const ah = Math.max(27, Math.round(canvasH * 0.18));
      const bw = Math.max(24, Math.round(canvasW * 0.075));
      const bh = Math.max(14, Math.round(canvasH * 0.075));

      if (this.glowA.width !== aw || this.glowA.height !== ah) {
        this.glowA.width = aw;
        this.glowA.height = ah;
      }
      if (this.glowB.width !== bw || this.glowB.height !== bh) {
        this.glowB.width = bw;
        this.glowB.height = bh;
      }

      this.glowACtx.globalCompositeOperation = 'copy';
      this.glowACtx.imageSmoothingEnabled = true;
      this.glowACtx.imageSmoothingQuality = 'high';
      this.glowACtx.drawImage(targetCtx.canvas, 0, 0, aw, ah);

      this.glowBCtx.globalCompositeOperation = 'copy';
      this.glowBCtx.imageSmoothingEnabled = true;
      this.glowBCtx.imageSmoothingQuality = 'high';
      this.glowBCtx.drawImage(this.glowA, 0, 0, bw, bh);

      targetCtx.save();
      if (splitActive) {
        targetCtx.beginPath();
        targetCtx.rect(splitX, offsetY, offsetX + drawW - splitX, drawH);
        targetCtx.clip();
      }
      targetCtx.globalCompositeOperation = 'lighter';
      targetCtx.imageSmoothingEnabled = true;
      targetCtx.imageSmoothingQuality = 'high';
      targetCtx.globalAlpha = settings.glowStrength * 0.34 * fade;
      targetCtx.drawImage(this.glowA, 0, 0, canvasW, canvasH);
      targetCtx.globalAlpha = settings.glowStrength * 0.28 * fade;
      targetCtx.drawImage(this.glowB, 0, 0, canvasW, canvasH);
      targetCtx.restore();
    }

    // Crisp split divider line drawn last on top of glow
    if (splitActive) {
      targetCtx.save();
      targetCtx.globalCompositeOperation = 'source-over';
      targetCtx.globalAlpha = 1;
      targetCtx.strokeStyle = 'rgba(255,255,255,0.75)';
      targetCtx.lineWidth = 2;
      targetCtx.beginPath();
      targetCtx.moveTo(splitX, offsetY);
      targetCtx.lineTo(splitX, offsetY + drawH);
      targetCtx.stroke();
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
    targetCtx.save();
    targetCtx.globalCompositeOperation = 'source-over';
    targetCtx.globalAlpha = 1;
    targetCtx.fillStyle = '#000000';
    targetCtx.fillRect(0, 0, canvasW, canvasH);

    // Subtle radial ambient glow behind romantic text
    const rad = targetCtx.createRadialGradient(
      canvasW * 0.5,
      canvasH * 0.5,
      0,
      canvasW * 0.5,
      canvasH * 0.5,
      Math.max(canvasW, canvasH) * 0.45
    );
    rad.addColorStop(0, 'rgba(244, 63, 94, 0.085)');
    rad.addColorStop(0.55, 'rgba(139, 92, 246, 0.03)');
    rad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    targetCtx.fillStyle = rad;
    targetCtx.fillRect(0, 0, canvasW, canvasH);

    targetCtx.textAlign = 'center';
    targetCtx.textBaseline = 'middle';

    const mainSize = Math.max(24, Math.min(62, Math.round(canvasH * 0.072)));
    const subSize = Math.max(18, Math.min(46, Math.round(canvasH * 0.052)));

    if (phase === 'intro') {
      const typed = Math.round(INTRO_LINE.length * Math.min(1, p / 0.58));
      const text = INTRO_LINE.slice(0, typed);
      const alpha = p < 0.72 ? easeInOut(p / 0.16) : 1 - easeInOut((p - 0.72) / 0.28);
      targetCtx.font = `italic 500 ${mainSize}px "Cormorant Garamond", Georgia, serif`;
      targetCtx.fillStyle = `rgba(250, 240, 244, ${alpha.toFixed(3)})`;
      targetCtx.fillText(text, Math.round(canvasW * 0.5), Math.round(canvasH * 0.5));
    } else if (phase === 'outro-1') {
      const a1 = easeInOut(Math.min(1, p / 0.26));
      const a2 = easeInOut(Math.max(0, Math.min(1, (p - 0.28) / 0.28)));
      const fadeOut = 1 - easeInOut(Math.max(0, (p - 0.80) / 0.20));

      targetCtx.font = `400 ${subSize}px "Cormorant Garamond", Georgia, serif`;
      targetCtx.fillStyle = `rgba(220, 208, 218, ${(a1 * fadeOut).toFixed(3)})`;
      targetCtx.fillText(OUTRO_LINES[0], Math.round(canvasW * 0.5), Math.round(canvasH * 0.44));

      targetCtx.font = `italic 500 ${mainSize}px "Cormorant Garamond", Georgia, serif`;
      targetCtx.fillStyle = `rgba(253, 214, 228, ${(a2 * fadeOut).toFixed(3)})`;
      targetCtx.fillText(OUTRO_LINES[1], Math.round(canvasW * 0.5), Math.round(canvasH * 0.56));
    } else {
      const aIn = easeInOut(Math.min(1, p / 0.28));
      const aOut = 1 - easeInOut(Math.max(0, (p - 0.82) / 0.18));
      const alpha = aIn * aOut;

      targetCtx.font = `500 ${mainSize}px "Cormorant Garamond", Georgia, serif`;
      targetCtx.fillStyle = `rgba(255, 228, 236, ${alpha.toFixed(3)})`;
      targetCtx.fillText(FINAL_LINE, Math.round(canvasW * 0.5), Math.round(canvasH * 0.5));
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
