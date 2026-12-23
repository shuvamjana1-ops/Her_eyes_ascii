import { AsciiSettings } from '../types/studio';
import { WebAsciiEyeEngine } from './asciiEngine';
import { INTRO_DURATION_S, OUTRO_1_DURATION_S, OUTRO_2_DURATION_S } from './videoSpecs';

export interface ExportResult {
  downloadUrl: string;
  filename: string;
  sizeBytes: number;
  frames: number;
  durationSec: number;
  hasAudio: boolean;
}

export interface DeterministicExportOptions {
  videoUrl: string;
  isDefaultSource: boolean;
  settings: AsciiSettings;
  includeAudio: boolean;
  fps?: number;
  isCancelled: () => boolean;
  onProgress: (progress01: number, statusText: string) => void;
}

interface PendingFrame {
  index: number;
  bytes: Uint8Array;
}

const BATCH_SIZE = 10;

async function waitForEvent(
  target: EventTarget,
  eventName: string,
  timeoutMs = 5000
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const done = (err?: Error) => {
      if (settled) return;
      settled = true;
      target.removeEventListener(eventName, onOk);
      target.removeEventListener('error', onErr);
      window.clearTimeout(timer);
      if (err) reject(err);
      else resolve();
    };
    const onOk = () => done();
    const onErr = () => done(new Error(`Video failed while waiting for ${eventName}.`));
    const timer = window.setTimeout(() => done(), timeoutMs);
    target.addEventListener(eventName, onOk, { once: true });
    target.addEventListener('error', onErr, { once: true });
  });
}

async function seekExact(video: HTMLVideoElement, timeSec: number): Promise<void> {
  const safeMax = Math.max(0, (video.duration || 0) - 0.005);
  const target = Math.max(0, Math.min(safeMax, timeSec));

  if (Math.abs(video.currentTime - target) < 0.0008 && video.readyState >= 2) {
    return;
  }

  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      video.removeEventListener('seeked', onSeeked);
      window.clearTimeout(timer);
      resolve();
    };
    const onSeeked = () => finish();
    const timer = window.setTimeout(finish, 900);
    video.addEventListener('seeked', onSeeked, { once: true });
    try {
      video.currentTime = target;
    } catch {
      finish();
    }
  });

  // Yield briefly for decoded texture commit in Chromium software decoders
  if (video.readyState < 2) {
    await new Promise((r) => window.setTimeout(r, 16));
  }
}

function canvasToJpegBytes(canvas: HTMLCanvasElement, quality = 0.93): Promise<Uint8Array> {
  return new Promise<Uint8Array>((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode canvas frame to JPEG.'));
          return;
        }
        const ab = await blob.arrayBuffer();
        resolve(new Uint8Array(ab));
      },
      'image/jpeg',
      quality
    );
  });
}

function packFrameBatch(batch: PendingFrame[]): Uint8Array {
  let totalSize = 4;
  for (const item of batch) {
    totalSize += 8 + item.bytes.byteLength;
  }
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);
  view.setUint32(0, batch.length, true);

  let offset = 4;
  for (const item of batch) {
    view.setUint32(offset, item.index, true);
    view.setUint32(offset + 4, item.bytes.byteLength, true);
    offset += 8;
    out.set(item.bytes, offset);
    offset += item.bytes.byteLength;
  }
  return out;
}

async function flushBatch(sessionId: string, batch: PendingFrame[]): Promise<void> {
  if (batch.length === 0) return;
  const payload = packFrameBatch(batch);
  const resp = await fetch(`/api/export/${sessionId}/frames`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: payload.buffer as ArrayBuffer,
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => 'Upload failed');
    throw new Error(`Frame upload failed: ${errText}`);
  }
  batch.length = 0;
}

export async function runDeterministicMp4Export(
  opts: DeterministicExportOptions
): Promise<ExportResult | null> {
  const fps = opts.fps ?? 30;
  const { settings, includeAudio, isDefaultSource, videoUrl, isCancelled, onProgress } = opts;

  onProgress(0.01, 'Loading fonts & source video...');

  // Ensure webfonts are loaded before frame 0 so typography never shifts mid-video
  try {
    await document.fonts.ready;
  } catch {
    // ignore font API restrictions
  }

  // Dedicated offscreen video element strictly for deterministic seeking (never interrupts preview!)
  const exportVideo = document.createElement('video');
  exportVideo.muted = true;
  exportVideo.playsInline = true;
  exportVideo.preload = 'auto';
  exportVideo.crossOrigin = 'anonymous';
  exportVideo.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:2px;height:2px;opacity:0;pointer-events:none;';
  exportVideo.src = videoUrl;
  document.body.appendChild(exportVideo);

  let sessionId: string | null = null;

  try {
    if (exportVideo.readyState < 1) {
      await waitForEvent(exportVideo, 'loadedmetadata', 10000);
    }
    if (exportVideo.readyState < 2) {
      await waitForEvent(exportVideo, 'loadeddata', 10000);
    }
    exportVideo.pause();

    const videoDuration = exportVideo.duration || 16.25;
    const introFrames = settings.showIntro ? Math.round(INTRO_DURATION_S * fps) : 0;
    const videoFrames = Math.max(2, Math.round(videoDuration * fps));
    const outro1Frames = settings.showOutro ? Math.round(OUTRO_1_DURATION_S * fps) : 0;
    const outro2Frames = settings.showOutro ? Math.round(OUTRO_2_DURATION_S * fps) : 0;
    const totalFrames = introFrames + videoFrames + outro1Frames + outro2Frames;

    // 1. Create server FFmpeg export session
    const startResp = await fetch('/api/export/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        preset: settings.exportPreset,
        fps,
        includeAudio,
        useDefaultSource: isDefaultSource,
        introDelaySec: settings.showIntro ? INTRO_DURATION_S : 0,
        expectedFrames: totalFrames,
      }),
    });
    if (!startResp.ok) {
      throw new Error('Could not start server MP4 export session.');
    }
    const startData = (await startResp.json()) as {
      sessionId: string;
      width: number;
      height: number;
    };
    sessionId = startData.sessionId;

    // 2. If custom uploaded video with audio, send source file once for clean FFmpeg audio muxing
    if (includeAudio && !isDefaultSource && sessionId) {
      onProgress(0.03, 'Uploading original audio track...');
      try {
        const vidResp = await fetch(videoUrl);
        if (vidResp.ok) {
          const vidBlob = await vidResp.blob();
          await fetch(`/api/export/${sessionId}/audio`, {
            method: 'POST',
            headers: { 'Content-Type': vidBlob.type || 'application/octet-stream' },
            body: vidBlob,
          });
        }
      } catch {
        // continue silently if audio upload fails
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = startData.width;
    canvas.height = startData.height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Could not initialize export canvas.');

    const engine = new WebAsciiEyeEngine();
    const batch: PendingFrame[] = [];
    let frameIndex = 0;

    // 3. Render exact intro frames
    for (let i = 0; i < introFrames; i++) {
      if (isCancelled()) {
        await fetch(`/api/export/${sessionId}/cancel`, { method: 'POST' }).catch(() => {});
        return null;
      }
      const p = i / Math.max(1, introFrames - 1);
      engine.renderCinematicCard(ctx, canvas.width, canvas.height, 'intro', p);
      batch.push({ index: frameIndex++, bytes: await canvasToJpegBytes(canvas, 0.92) });
      if (batch.length >= BATCH_SIZE) {
        await flushBatch(sessionId, batch);
      }
      if (i % 4 === 0 || i === introFrames - 1) {
        onProgress(0.04 + (frameIndex / totalFrames) * 0.82, `Rendering intro frame ${i + 1} / ${introFrames}`);
      }
    }

    // 4. Render exact untouched video frames sequentially (zero dropped frames, zero VFR!)
    engine.resetTemporal();
    const fadeFrames = Math.max(1, Math.round(0.65 * fps));
    for (let i = 0; i < videoFrames; i++) {
      if (isCancelled()) {
        await fetch(`/api/export/${sessionId}/cancel`, { method: 'POST' }).catch(() => {});
        return null;
      }
      const t = i / fps;
      await seekExact(exportVideo, t);

      let fadeAlpha = 1;
      if (settings.showIntro && i < fadeFrames) {
        fadeAlpha = Math.max(0.02, i / fadeFrames);
      } else if (settings.showOutro && i >= videoFrames - fadeFrames) {
        fadeAlpha = Math.max(0.02, (videoFrames - 1 - i) / fadeFrames);
      }

      engine.renderFrame(ctx, canvas.width, canvas.height, exportVideo, settings, t, {
        fadeAlpha,
      });

      batch.push({ index: frameIndex++, bytes: await canvasToJpegBytes(canvas, 0.93) });
      if (batch.length >= BATCH_SIZE) {
        await flushBatch(sessionId, batch);
      }
      if (i % 3 === 0 || i === videoFrames - 1) {
        onProgress(
          0.04 + (frameIndex / totalFrames) * 0.82,
          `Rendering eye frame ${i + 1} / ${videoFrames}`
        );
      }
    }

    // 5. Render exact outro frames
    for (let i = 0; i < outro1Frames; i++) {
      if (isCancelled()) {
        await fetch(`/api/export/${sessionId}/cancel`, { method: 'POST' }).catch(() => {});
        return null;
      }
      engine.renderCinematicCard(ctx, canvas.width, canvas.height, 'outro-1', i / Math.max(1, outro1Frames - 1));
      batch.push({ index: frameIndex++, bytes: await canvasToJpegBytes(canvas, 0.92) });
      if (batch.length >= BATCH_SIZE) {
        await flushBatch(sessionId, batch);
      }
      if (i % 4 === 0 || i === outro1Frames - 1) {
        onProgress(0.04 + (frameIndex / totalFrames) * 0.82, `Rendering outro frame ${i + 1} / ${outro1Frames}`);
      }
    }

    for (let i = 0; i < outro2Frames; i++) {
      if (isCancelled()) {
        await fetch(`/api/export/${sessionId}/cancel`, { method: 'POST' }).catch(() => {});
        return null;
      }
      engine.renderCinematicCard(ctx, canvas.width, canvas.height, 'outro-2', i / Math.max(1, outro2Frames - 1));
      batch.push({ index: frameIndex++, bytes: await canvasToJpegBytes(canvas, 0.92) });
      if (batch.length >= BATCH_SIZE) {
        await flushBatch(sessionId, batch);
      }
      if (i % 4 === 0 || i === outro2Frames - 1) {
        onProgress(0.04 + (frameIndex / totalFrames) * 0.82, `Rendering ending frame ${i + 1} / ${outro2Frames}`);
      }
    }

    // Flush any remaining frames
    await flushBatch(sessionId, batch);

    if (isCancelled()) {
      await fetch(`/api/export/${sessionId}/cancel`, { method: 'POST' }).catch(() => {});
      return null;
    }

    // 6. Encode exact frame sequence into constant-FPS H.264 MP4 via FFmpeg
    onProgress(0.90, 'Encoding smooth 30 fps H.264 MP4...');
    const finishResp = await fetch(`/api/export/${sessionId}/finish`, {
      method: 'POST',
    });

    if (!finishResp.ok) {
      const errData = (await finishResp.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error || 'FFmpeg MP4 encoding failed.');
    }

    const result = (await finishResp.json()) as ExportResult;
    onProgress(1, 'Ready to download');
    return result;
  } catch (err) {
    if (sessionId) {
      await fetch(`/api/export/${sessionId}/cancel`, { method: 'POST' }).catch(() => {});
    }
    throw err;
  } finally {
    exportVideo.pause();
    exportVideo.removeAttribute('src');
    exportVideo.load();
    exportVideo.remove();
  }
}
