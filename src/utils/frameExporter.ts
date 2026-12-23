import { AsciiSettings } from '../types/studio';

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

interface FastStatusResponse {
  state: 'running' | 'done' | 'error' | 'cancelled';
  progress: number;
  status: string;
  error: string | null;
  result: ExportResult | null;
}

/**
 * Fast server-side ASCII MP4 export:
 * - Zero frame-by-frame browser seeking or JPEG uploads
 * - Pre-renders crisp JetBrains Mono glyph masks with baked optical glow once
 * - Constant 30 fps H.264 High@4.1 yuv420p bt709 +faststart with compact mobile bitrate
 */
export async function runDeterministicMp4Export(
  opts: DeterministicExportOptions
): Promise<ExportResult | null> {
  const { videoUrl, isDefaultSource, settings, includeAudio, isCancelled, onProgress } = opts;

  onProgress(0.03, 'Starting fast MP4 encoder...');

  let jobId: string | null = null;
  try {
    if (isDefaultSource) {
      const startResp = await fetch('/api/export/fast/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings, includeAudio }),
      });
      if (!startResp.ok) {
        const err = (await startResp.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'Could not start fast export.');
      }
      const data = (await startResp.json()) as { jobId: string };
      jobId = data.jobId;
    } else {
      onProgress(0.05, 'Uploading custom source video...');
      const vidResp = await fetch(videoUrl);
      if (!vidResp.ok) throw new Error('Could not read selected video.');
      const vidBlob = await vidResp.blob();

      const query = new URLSearchParams({
        audio: String(includeAudio),
        settings: JSON.stringify(settings),
      });
      const startResp = await fetch(`/api/export/fast/start-custom?${query.toString()}`, {
        method: 'POST',
        headers: { 'Content-Type': vidBlob.type || 'application/octet-stream' },
        body: vidBlob,
      });
      if (!startResp.ok) {
        const err = (await startResp.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'Could not start custom video export.');
      }
      const data = (await startResp.json()) as { jobId: string };
      jobId = data.jobId;
    }

    while (true) {
      if (isCancelled()) {
        await fetch(`/api/export/fast/${jobId}/cancel`, { method: 'POST' }).catch(() => {});
        return null;
      }

      const statusResp = await fetch(`/api/export/fast/${jobId}/status`, { cache: 'no-store' });
      if (!statusResp.ok) {
        throw new Error('Lost connection while encoding MP4.');
      }
      const data = (await statusResp.json()) as FastStatusResponse;

      onProgress(data.progress, data.status);

      if (data.state === 'done' && data.result) {
        return data.result;
      }
      if (data.state === 'error') {
        throw new Error(data.error || 'MP4 export failed.');
      }
      if (data.state === 'cancelled') {
        return null;
      }

      await new Promise((r) => window.setTimeout(r, 180));
    }
  } catch (err) {
    if (jobId && isCancelled()) {
      await fetch(`/api/export/fast/${jobId}/cancel`, { method: 'POST' }).catch(() => {});
    }
    throw err;
  }
}
