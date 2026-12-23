import { spawn, execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const MONO_FONT_PATH = fs.existsSync('/usr/share/fonts/truetype/jetbrains-mono/JetBrainsMono-SemiBold.ttf')
  ? '/usr/share/fonts/truetype/jetbrains-mono/JetBrainsMono-SemiBold.ttf'
  : fs.existsSync('/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf')
  ? '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf'
  : '/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf';

const SERIF_ITALIC_PATH = fs.existsSync('/usr/share/fonts/truetype/liberation/LiberationSerif-Italic.ttf')
  ? '/usr/share/fonts/truetype/liberation/LiberationSerif-Italic.ttf'
  : '/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf';

const SERIF_REGULAR_PATH = fs.existsSync('/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf')
  ? '/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf'
  : '/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf';

export type ColourMode = 'original' | 'romantic' | 'rainbow' | 'cyan' | 'amber';
export type PaletteKey = 'classic' | 'bold' | 'minimal' | 'cinema';

export interface FastExportSettings {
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
  exportPreset: '720p' | '1080p';
}

const ASCII_PALETTES: Record<PaletteKey, string> = {
  classic: ' .:-=+*B&8$W%#@',
  bold: ' .,-~:;=!*#$@W8',
  minimal: ' .·:;+*#%@',
  cinema: " .`-_':,;^=+/\"|)\\<>)iv%xclrs{*}I?!][1taeo7zjLunT#JCwfy325Fp6mqSghVd4EgXPGb$B8W&%#@",
};

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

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

function escapeDrawtext(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%');
}

const glyphCache = new Map<string, Uint8Array[]>();

/**
 * Pre-renders crisp monospace glyph alpha masks (0..255) once using FFmpeg drawtext
 * with baked optical glow so rendering hundreds of 720p/1080p frames takes seconds.
 */
async function buildGlyphAtlas(
  palette: string,
  cellW: number,
  cellH: number,
  fontSize: number,
  tmpDir: string
): Promise<Uint8Array[]> {
  const key = `${palette}|${cellW}|${cellH}|${fontSize}`;
  const cached = glyphCache.get(key);
  if (cached) return cached;

  const masks: Uint8Array[] = new Array(palette.length);
  const cellBytes = cellW * cellH;
  const textDir = path.join(tmpDir, 'glyphs');
  fs.mkdirSync(textDir, { recursive: true });

  const stripW = cellW * palette.length;
  const filterParts: string[] = [];

  for (let i = 0; i < palette.length; i++) {
    const ch = palette[i];
    masks[i] = new Uint8Array(cellBytes);
    if (ch === ' ') continue;

    // textfile avoids shell/ffmpeg escaping issues for quotes, %, :, \, etc.
    const txtPath = path.join(textDir, `g_${i}.txt`);
    fs.writeFileSync(txtPath, ch, 'utf-8');
    const escapedPath = txtPath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
    const cx = i * cellW;
    filterParts.push(
      `drawtext=fontfile='${MONO_FONT_PATH}':textfile='${escapedPath}':expansion=none:` +
        `fontsize=${fontSize}:fontcolor=white:` +
        `x=${cx}+(${cellW}-text_w)/2:y=(${cellH}-text_h)/2`
    );
  }

  if (filterParts.length > 0) {
    // FFmpeg lavfi color source uses yuv420p internally, which rounds odd dimensions down;
    // pad to even width/height and read with canvasW stride so glyphs are never skewed.
    const canvasW = (stripW + 1) & ~1;
    const canvasH = (cellH + 1) & ~1;
    const vf = `${filterParts.join(',')},format=gray,split[fg][bg];[bg]boxblur=2:1[halo];[fg][halo]blend=all_mode=screen:all_opacity=0.45`;
    const { stdout } = await execFileAsync(
      'ffmpeg',
      [
        '-v', 'error',
        '-f', 'lavfi',
        '-i', `color=c=black:s=${canvasW}x${canvasH}:d=0.04:r=25`,
        '-frames:v', '1',
        '-vf', vf,
        '-f', 'rawvideo',
        '-pix_fmt', 'gray',
        '-',
      ],
      { encoding: 'buffer', maxBuffer: 1024 * 1024 * 8 }
    );

    const raw = stdout as unknown as Buffer;
    if (raw.length < canvasW * canvasH) {
      throw new Error(`Glyph atlas returned incomplete buffer (${raw.length} < ${canvasW * canvasH}).`);
    }
    for (let i = 0; i < palette.length; i++) {
      if (palette[i] === ' ') continue;
      const dst = masks[i];
      for (let y = 0; y < cellH; y++) {
        const srcRow = y * canvasW + i * cellW;
        const dstRow = y * cellW;
        for (let x = 0; x < cellW; x++) {
          dst[dstRow + x] = raw[srcRow + x];
        }
      }
    }
  }

  if (glyphCache.size > 16) glyphCache.clear();
  glyphCache.set(key, masks);
  return masks;
}

async function probeSourceVideo(videoPath: string): Promise<{
  width: number;
  height: number;
  duration: number;
  hasAudio: boolean;
}> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_streams',
    '-show_format',
    videoPath,
  ]);
  const info = JSON.parse(stdout) as {
    streams?: Array<{ codec_type: string; width?: number; height?: number; duration?: string }>;
    format?: { duration?: string };
  };
  const vStream = info.streams?.find((s) => s.codec_type === 'video');
  const aStream = info.streams?.find((s) => s.codec_type === 'audio');
  return {
    width: vStream?.width || 324,
    height: vStream?.height || 150,
    duration: Number(vStream?.duration || info.format?.duration || 16.25),
    hasAudio: Boolean(aStream),
  };
}

function buildIntroOutroSegment(
  outPath: string,
  width: number,
  height: number,
  fps: number,
  kind: 'intro' | 'outro',
  durationSec: number
): Promise<void> {
  const mainSize = Math.max(26, Math.round(height * 0.068));
  const subSize = Math.max(22, Math.round(height * 0.052));
  const d = durationSec.toFixed(2);

  let vf = '';
  if (kind === 'intro') {
    const line = escapeDrawtext('Somewhere in this universe...');
    vf =
      `drawtext=fontfile='${SERIF_ITALIC_PATH}':text='${line}':fontsize=${mainSize}:fontcolor=0xFAF0F4:` +
      `x=(w-text_w)/2:y=(h-text_h)/2:` +
      `alpha='if(lt(t,0.7),t/0.7,if(gt(t,${(durationSec - 0.85).toFixed(2)}),(${d}-t)/0.85,1))'`;
  } else {
    const l1 = escapeDrawtext('Millions of stars, countless galaxies...');
    const l2 = escapeDrawtext('Yet my favourite universe is in your eyes.');
    const l3 = escapeDrawtext('Made with love, just for you.');
    vf =
      `drawtext=fontfile='${SERIF_REGULAR_PATH}':text='${l1}':fontsize=${subSize}:fontcolor=0xDCD0DA:` +
      `x=(w-text_w)/2:y=h*0.40-text_h/2:` +
      `alpha='if(lt(t,0.8),t/0.8,if(lt(t,3.4),1,if(lt(t,4.2),(4.2-t)/0.8,0)))',` +
      `drawtext=fontfile='${SERIF_ITALIC_PATH}':text='${l2}':fontsize=${mainSize}:fontcolor=0xFDD6E4:` +
      `x=(w-text_w)/2:y=h*0.56-text_h/2:` +
      `alpha='if(lt(t,1.1),0,if(lt(t,1.9),(t-1.1)/0.8,if(lt(t,3.5),1,if(lt(t,4.2),(4.2-t)/0.7,0))))',` +
      `drawtext=fontfile='${SERIF_REGULAR_PATH}':text='${l3}':fontsize=${mainSize}:fontcolor=0xFFE4EC:` +
      `x=(w-text_w)/2:y=(h-text_h)/2:` +
      `alpha='if(lt(t,4.4),0,if(lt(t,5.2),(t-4.4)/0.8,if(lt(t,6.4),1,max(0,(${d}-t)/0.8))))'`;
  }

  return execFileAsync('ffmpeg', [
    '-y',
    '-v', 'error',
    '-f', 'lavfi',
    '-i', `color=c=black:s=${width}x${height}:r=${fps}:d=${d}`,
    '-vf', `${vf},format=yuv420p`,
    '-c:v', 'libx264',
    '-profile:v', 'high',
    '-level', '4.1',
    '-preset', 'superfast',
    '-crf', '24',
    '-threads', '0',
    '-g', String(fps),
    '-keyint_min', String(fps),
    '-sc_threshold', '0',
    '-bf', '2',
    '-vsync', 'cfr',
    '-video_track_timescale', '90000',
    '-pix_fmt', 'yuv420p',
    '-color_range', 'tv',
    '-colorspace', 'bt709',
    '-color_primaries', 'bt709',
    '-color_trc', 'bt709',
    outPath,
  ]).then(() => {});
}

export async function renderFastAsciiMp4(params: {
  sourceVideoPath: string;
  tmpDir: string;
  outputPath: string;
  settings: FastExportSettings;
  includeAudio: boolean;
  isCancelled: () => boolean;
  onProgress: (progress01: number, status: string) => void;
}): Promise<{
  frames: number;
  durationSec: number;
  sizeBytes: number;
  hasAudio: boolean;
}> {
  const { sourceVideoPath, tmpDir, outputPath, settings, includeAudio, isCancelled, onProgress } = params;
  const fps = 30;
  const is1080 = settings.exportPreset === '1080p';
  const outW = is1080 ? 1920 : 1280;
  const outH = is1080 ? 1080 : 720;

  onProgress(0.04, 'Inspecting source video...');
  const srcMeta = await probeSourceVideo(sourceVideoPath);
  const aspect = srcMeta.width / Math.max(1, srcMeta.height);

  const charAspect = 0.56;
  const cols = Math.max(52, Math.min(184, Math.round(settings.columns || 124)));
  const rows = Math.max(18, Math.round((cols / aspect) * charAspect));

  const maxArtW = Math.floor(outW * 0.96);
  const maxArtH = Math.floor(outH * 0.92);
  let cellW = Math.max(4, Math.floor(maxArtW / cols));
  let cellH = Math.max(7, Math.round(cellW / charAspect));
  if (cellH * rows > maxArtH) {
    cellH = Math.max(7, Math.floor(maxArtH / rows));
    cellW = Math.max(4, Math.round(cellH * charAspect));
  }
  const artW = cols * cellW;
  const artH = rows * cellH;
  const offsetX = Math.floor((outW - artW) * 0.5);
  const offsetY = Math.floor((outH - artH) * 0.5);
  const fontSize = Math.max(7, Math.round(cellH * 0.96));

  const palette = ASCII_PALETTES[settings.paletteKey] || ASCII_PALETTES.classic;
  const maxIdx = palette.length - 1;

  onProgress(0.08, 'Preparing typography atlas...');
  const glyphMasks = await buildGlyphAtlas(palette, cellW, cellH, fontSize, tmpDir);

  const introDur = settings.showIntro ? 3.2 : 0;
  const outroDur = settings.showOutro ? 7.2 : 0;
  const mainVideoPath = path.join(tmpDir, 'main_ascii.mp4');

  const maxRate = is1080 ? '3200k' : '1800k';
  const bufSize = is1080 ? '6400k' : '3600k';

  // Launch optional intro/outro encodes in parallel with the main ASCII video
  const introPath = path.join(tmpDir, 'intro.mp4');
  const outroPath = path.join(tmpDir, 'outro.mp4');
  const introPromise: Promise<void> = settings.showIntro
    ? buildIntroOutroSegment(introPath, outW, outH, fps, 'intro', introDur)
    : Promise.resolve();
  const outroPromise: Promise<void> = settings.showOutro
    ? buildIntroOutroSegment(outroPath, outW, outH, fps, 'outro', outroDur)
    : Promise.resolve();
  introPromise.catch(() => {});
  outroPromise.catch(() => {});

  const encoderArgs = [
    '-y',
    '-v', 'error',
    '-f', 'rawvideo',
    '-pix_fmt', 'rgb24',
    '-s', `${outW}x${outH}`,
    '-r', String(fps),
    '-i', '-',
    '-vf', 'format=yuv420p',
    '-c:v', 'libx264',
    '-profile:v', 'high',
    '-level', '4.1',
    '-preset', 'superfast',
    '-crf', '24',
    '-maxrate', maxRate,
    '-bufsize', bufSize,
    '-threads', '0',
    '-g', String(fps),
    '-keyint_min', String(fps),
    '-sc_threshold', '0',
    '-bf', '2',
    '-vsync', 'cfr',
    '-video_track_timescale', '90000',
    '-pix_fmt', 'yuv420p',
    '-color_range', 'tv',
    '-colorspace', 'bt709',
    '-color_primaries', 'bt709',
    '-color_trc', 'bt709',
    mainVideoPath,
  ];

  const encoder = spawn('ffmpeg', encoderArgs, { stdio: ['pipe', 'ignore', 'pipe'] });
  let encoderErr = '';
  encoder.stderr.on('data', (d) => { encoderErr += d.toString(); });
  const encoderExit = new Promise<void>((resolve, reject) => {
    encoder.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg encoder exited ${code}: ${encoderErr.slice(-300)}`));
    });
  });

  // Decode exact source frames resized to (cols × rows) directly at CFR 30 fps
  const decoder = spawn(
    'ffmpeg',
    [
      '-v', 'error',
      '-i', sourceVideoPath,
      '-vf', `scale=${cols}:${rows}:flags=area`,
      '-vsync', 'cfr',
      '-r', String(fps),
      '-f', 'rawvideo',
      '-pix_fmt', 'rgb24',
      '-',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let decoderErr = '';
  decoder.stderr.on('data', (d) => { decoderErr += d.toString(); });

  const sampleSize = cols * rows * 3;
  const frameBuf = Buffer.allocUnsafe(outW * outH * 3);
  const totalCells = cols * rows;
  const rawLum = new Float32Array(totalCells);
  const sharpened = new Float32Array(totalCells);
  const prevLum = new Float32Array(totalCells);
  const prevR = new Float32Array(totalCells);
  const prevG = new Float32Array(totalCells);
  const prevB = new Float32Array(totalCells);
  let hasPrev = false;

  const estTotalFrames = Math.max(1, Math.round(srcMeta.duration * fps));
  const invGamma = 1 / Math.max(0.3, settings.gamma || 0.94);
  const invDensity = 1 / Math.max(0.35, settings.density || 1.0);
  const smoothBase = Math.max(0, Math.min(0.82, settings.temporalSmoothing ?? 0.28));
  const intensity = Math.max(0, Math.min(2, settings.colourIntensity ?? 1.2));
  const contrast = settings.contrast ?? 1.24;
  const brightness = settings.brightness ?? 0.08;
  const edgeBoost = settings.edgeBoost ?? 0.24;
  const mode = settings.colourMode || 'original';
  const fadeFrames = Math.max(1, Math.round(0.6 * fps));

  let frameIndex = 0;
  let pending: Buffer = Buffer.alloc(0);

  const writeFrameToEncoder = async (buf: Buffer) => {
    if (!encoder.stdin.write(buf)) {
      await new Promise<void>((resolve) => encoder.stdin.once('drain', resolve));
    }
  };

  try {
    for await (const chunk of decoder.stdout) {
      if (isCancelled()) {
        decoder.kill();
        encoder.kill();
        throw new Error('Export cancelled.');
      }

      pending = pending.length === 0 ? (chunk as Buffer) : Buffer.concat([pending, chunk as Buffer]);

      while (pending.length >= sampleSize) {
        const sample = pending.subarray(0, sampleSize);
        pending = pending.subarray(sampleSize);

        frameBuf.fill(0);

        const timeSec = frameIndex / fps;
        let fadeAlpha = 1;
        if (settings.showIntro && frameIndex < fadeFrames) {
          fadeAlpha = Math.max(0.02, frameIndex / fadeFrames);
        } else if (settings.showOutro && estTotalFrames - frameIndex < fadeFrames) {
          fadeAlpha = Math.max(0.02, Math.max(0, estTotalFrames - 1 - frameIndex) / fadeFrames);
        }

        // 1. Perceived luminance
        for (let i = 0, p = 0; i < totalCells; i++, p += 3) {
          rawLum[i] = (0.2126 * sample[p] + 0.7152 * sample[p + 1] + 0.0722 * sample[p + 2]) / 255;
        }

        // 2. Local edge boost for eyelashes & iris catchlights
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

        const usePrev = hasPrev && smoothBase > 0;

        // 3. Blit pre-rendered monospace glyphs directly into RGB24 video frame
        for (let y = 0; y < rows; y++) {
          const yNorm = y / Math.max(1, rows - 1);
          const rowOff = y * cols;
          const destBaseY = offsetY + y * cellH;

          for (let x = 0; x < cols; x++) {
            const idx = rowOff + x;
            const p = idx * 3;

            let lum = clamp01((sharpened[idx] - 0.5) * contrast + 0.5 + brightness);
            if (settings.gamma !== 1) {
              lum = Math.pow(Math.max(lum, 1e-6), invGamma);
            }

            let r = sample[p];
            let g = sample[p + 1];
            let b = sample[p + 2];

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
            if (palette[charIdx] === ' ') continue;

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

            const maskFade = clamp01((denseLum - 0.028) / 0.14) * fadeAlpha;
            const cr = (fr * maskFade) | 0;
            const cg = (fg * maskFade) | 0;
            const cb = (fb * maskFade) | 0;
            if (cr + cg + cb < 10) continue;

            const glyph = glyphMasks[charIdx];
            const destBaseX = offsetX + x * cellW;
            let gIdx = 0;

            for (let gy = 0; gy < cellH; gy++) {
              let dst = ((destBaseY + gy) * outW + destBaseX) * 3;
              for (let gx = 0; gx < cellW; gx++, gIdx++, dst += 3) {
                const a = glyph[gIdx];
                if (a > 8) {
                  frameBuf[dst] = (a * cr) >> 8;
                  frameBuf[dst + 1] = (a * cg) >> 8;
                  frameBuf[dst + 2] = (a * cb) >> 8;
                }
              }
            }
          }
        }

        hasPrev = true;
        await writeFrameToEncoder(frameBuf);
        frameIndex += 1;

        if (frameIndex % 10 === 0) {
          onProgress(
            0.12 + Math.min(0.72, (frameIndex / estTotalFrames) * 0.72),
            `Rendering frame ${frameIndex} / ${estTotalFrames}`
          );
        }
      }
    }

    encoder.stdin.end();
    await encoderExit;
    if (frameIndex < 2) {
      throw new Error(`Video decoder produced no frames. ${decoderErr}`);
    }
  } catch (err) {
    decoder.kill();
    encoder.kill();
    throw err;
  }

  // Wait for parallel intro/outro segments (typically already finished!)
  const segments: string[] = [];
  if (settings.showIntro || settings.showOutro) {
    onProgress(0.88, 'Finalizing intro & outro...');
    await Promise.all([introPromise, outroPromise]);
  }
  if (settings.showIntro) segments.push(introPath);
  segments.push(mainVideoPath);
  if (settings.showOutro) segments.push(outroPath);

  const totalDurationSec = introDur + frameIndex / fps + outroDur;
  const totalFrames = Math.round(totalDurationSec * fps);

  // Concat video stream-copy (instant!) + mux perfectly synced original audio
  onProgress(0.93, 'Packaging fast-download MP4...');
  const concatListPath = path.join(tmpDir, 'concat.txt');
  fs.writeFileSync(
    concatListPath,
    segments.map((s) => `file '${s.replace(/'/g, "'\\''")}'`).join('\n'),
    'utf-8'
  );

  const muxArgs = ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', concatListPath];
  const useAudio = includeAudio && srcMeta.hasAudio;
  if (useAudio) {
    muxArgs.push('-i', sourceVideoPath);
  }

  muxArgs.push('-map', '0:v:0', '-c:v', 'copy');

  if (useAudio) {
    const af: string[] = ['aresample=async=1:first_pts=0'];
    if (introDur > 0.05) {
      const ms = Math.round(introDur * 1000);
      af.push(`adelay=${ms}|${ms}`);
    }
    af.push(`apad=whole_dur=${totalDurationSec.toFixed(3)}`);
    muxArgs.push(
      '-map', '1:a:0',
      '-af', af.join(','),
      '-c:a', 'aac',
      '-b:a', '128k',
      '-ar', '48000',
      '-ac', '2',
      '-t', totalDurationSec.toFixed(3)
    );
  } else {
    muxArgs.push('-an');
  }

  muxArgs.push('-movflags', '+faststart', outputPath);
  await execFileAsync('ffmpeg', muxArgs, { maxBuffer: 1024 * 1024 * 16 });

  const stat = fs.statSync(outputPath);
  onProgress(1, 'Ready to download');
  return {
    frames: totalFrames,
    durationSec: totalDurationSec,
    sizeBytes: stat.size,
    hasAudio: useAudio,
  };
}
