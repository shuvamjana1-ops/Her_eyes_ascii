import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { FastExportSettings, renderFastAsciiMp4 } from './serverAsciiExport.ts';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const HER_EYES_DIR = path.resolve(__dirname, 'HER_EYES');
const DEFAULT_SOURCE_VIDEO = path.resolve(
  __dirname,
  'public/assets/aistudio/VID-20261014-WA0008_1_eb65c082.mp4'
);

const ALLOWED_PYTHON_FILES = [
  'main.py',
  'config.py',
  'video_processor.py',
  'ascii_engine.py',
  'colour_engine.py',
  'renderer.py',
  'animation.py',
  'video_exporter.py',
  'requirements.txt',
  'README.md',
];

interface ExportSession {
  id: string;
  dir: string;
  framesDir: string;
  outputPath: string;
  customAudioPath: string | null;
  width: number;
  height: number;
  fps: number;
  includeAudio: boolean;
  useDefaultSource: boolean;
  introDelaySec: number;
  expectedFrames: number;
  frameCount: number;
  createdAt: number;
  finished: boolean;
  downloadName: string;
}

const exportSessions = new Map<string, ExportSession>();

function cleanupSession(sessionId: string): void {
  const session = exportSessions.get(sessionId);
  if (!session) return;
  exportSessions.delete(sessionId);
  try {
    fs.rmSync(session.dir, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
}

// Periodically remove stale export sessions older than 20 minutes
setInterval(() => {
  const cutoff = Date.now() - 20 * 60 * 1000;
  for (const [id, session] of exportSessions.entries()) {
    if (session.createdAt < cutoff) {
      cleanupSession(id);
    }
  }
}, 5 * 60 * 1000).unref();

function validateSessionId(raw: string): ExportSession | null {
  if (!/^[a-f0-9]{24}$/.test(raw)) return null;
  return exportSessions.get(raw) ?? null;
}

interface FastExportJob {
  id: string;
  dir: string;
  outputPath: string;
  downloadName: string;
  progress: number;
  status: string;
  state: 'running' | 'done' | 'error' | 'cancelled';
  error: string | null;
  cancelled: boolean;
  createdAt: number;
  result?: {
    downloadUrl: string;
    filename: string;
    sizeBytes: number;
    frames: number;
    durationSec: number;
    hasAudio: boolean;
  };
}

const fastJobs = new Map<string, FastExportJob>();

function cleanupFastJob(jobId: string): void {
  const job = fastJobs.get(jobId);
  if (!job) return;
  job.cancelled = true;
  fastJobs.delete(jobId);
  try {
    fs.rmSync(job.dir, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
}

setInterval(() => {
  const cutoff = Date.now() - 20 * 60 * 1000;
  for (const [id, job] of fastJobs.entries()) {
    if (job.createdAt < cutoff) {
      cleanupFastJob(id);
    }
  }
}, 5 * 60 * 1000).unref();

function validateFastJob(raw: string): FastExportJob | null {
  if (!/^[a-f0-9]{24}$/.test(raw)) return null;
  return fastJobs.get(raw) ?? null;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  // Return exact verified contents of the HER_EYES Python project files
  app.get('/api/python-project', (_req, res) => {
    try {
      const files = ALLOWED_PYTHON_FILES.map((filename) => {
        const fullPath = path.join(HER_EYES_DIR, filename);
        const exists = fs.existsSync(fullPath);
        const content = exists ? fs.readFileSync(fullPath, 'utf-8') : '';
        return {
          name: filename,
          path: `HER_EYES/${filename}`,
          language: filename.endsWith('.py')
            ? 'python'
            : filename.endsWith('.md')
            ? 'markdown'
            : 'text',
          size: exists ? Buffer.byteLength(content, 'utf-8') : 0,
          content,
        };
      });

      res.json({
        projectName: 'HER_EYES',
        sourceVideoIncluded: fs.existsSync(path.join(HER_EYES_DIR, 'input', 'original_eye_video.mp4')),
        files,
      });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load Python files.' });
    }
  });

  // Expose untouched source video specs verified on disk
  app.get('/api/video-info', async (_req, res) => {
    if (!fs.existsSync(DEFAULT_SOURCE_VIDEO)) {
      res.status(404).json({ error: 'Source video not found.' });
      return;
    }
    try {
      const { stdout } = await execFileAsync('ffprobe', [
        '-v', 'quiet',
        '-print_format', 'json',
        '-show_format',
        '-show_streams',
        DEFAULT_SOURCE_VIDEO,
      ]);
      res.json(JSON.parse(stdout));
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'ffprobe failed.' });
    }
  });

  // 1. Start a deterministic frame-by-frame MP4 export session
  app.post('/api/export/start', (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const preset = body.preset === '720p' ? '720p' : '1080p';
      const width = preset === '720p' ? 1280 : 1920;
      const height = preset === '720p' ? 720 : 1080;
      const rawFps = Number(body.fps);
      const fps = Number.isFinite(rawFps) ? Math.max(15, Math.min(60, Math.round(rawFps))) : 30;
      const includeAudio = Boolean(body.includeAudio);
      const useDefaultSource = Boolean(body.useDefaultSource);
      const rawDelay = Number(body.introDelaySec);
      const introDelaySec = Number.isFinite(rawDelay) ? Math.max(0, Math.min(15, rawDelay)) : 0;
      const rawExpected = Number(body.expectedFrames);
      const expectedFrames = Number.isFinite(rawExpected) ? Math.max(1, Math.min(4500, Math.round(rawExpected))) : 600;

      const id = crypto.randomBytes(12).toString('hex');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), `her-eyes-${id}-`));
      const framesDir = path.join(dir, 'frames');
      fs.mkdirSync(framesDir, { recursive: true });

      const session: ExportSession = {
        id,
        dir,
        framesDir,
        outputPath: path.join(dir, 'her_eyes_ascii.mp4'),
        customAudioPath: null,
        width,
        height,
        fps,
        includeAudio,
        useDefaultSource,
        introDelaySec,
        expectedFrames,
        frameCount: 0,
        createdAt: Date.now(),
        finished: false,
        downloadName: includeAudio ? 'her_eyes_ascii.mp4' : 'her_eyes_ascii_silent.mp4',
      };

      exportSessions.set(id, session);
      res.json({ sessionId: id, width, height, fps });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to create export session.' });
    }
  });

  // 2. Upload optional custom source video solely for audio extraction
  app.post(
    '/api/export/:sessionId/audio',
    express.raw({ type: ['video/*', 'audio/*', 'application/octet-stream'], limit: '120mb' }),
    (req, res) => {
      const session = validateSessionId(req.params.sessionId);
      if (!session) {
        res.status(404).json({ error: 'Export session not found.' });
        return;
      }
      const raw = req.body as Buffer;
      if (!Buffer.isBuffer(raw) || raw.length === 0) {
        res.status(400).json({ error: 'Empty audio source upload.' });
        return;
      }
      const audioPath = path.join(session.dir, 'custom_source.bin');
      fs.writeFileSync(audioPath, raw);
      session.customAudioPath = audioPath;
      res.json({ ok: true });
    }
  );

  // 3. Upload a binary batch of sequential JPEG frames:
  //    Layout: [uint32LE count] repeated count times: [uint32LE frameIndex][uint32LE byteLen][jpeg bytes]
  app.post(
    '/api/export/:sessionId/frames',
    express.raw({ type: ['application/octet-stream'], limit: '40mb' }),
    (req, res) => {
      const session = validateSessionId(req.params.sessionId);
      if (!session) {
        res.status(404).json({ error: 'Export session not found.' });
        return;
      }

      const buf = req.body as Buffer;
      if (!Buffer.isBuffer(buf) || buf.length < 4) {
        res.status(400).json({ error: 'Invalid frame batch buffer.' });
        return;
      }

      try {
        let offset = 0;
        const count = buf.readUInt32LE(offset);
        offset += 4;
        if (count === 0 || count > 120) {
          res.status(400).json({ error: 'Frame batch count out of bounds.' });
          return;
        }

        let written = 0;
        for (let i = 0; i < count; i++) {
          if (offset + 8 > buf.length) {
            res.status(400).json({ error: 'Truncated frame batch header.' });
            return;
          }
          const frameIndex = buf.readUInt32LE(offset);
          const byteLen = buf.readUInt32LE(offset + 4);
          offset += 8;

          if (frameIndex > 10000 || byteLen === 0 || offset + byteLen > buf.length) {
            res.status(400).json({ error: 'Invalid frame slice inside batch.' });
            return;
          }

          const frameFile = path.join(session.framesDir, `frame_${String(frameIndex).padStart(6, '0')}.jpg`);
          fs.writeFileSync(frameFile, buf.subarray(offset, offset + byteLen));
          offset += byteLen;
          written += 1;
          if (frameIndex + 1 > session.frameCount) {
            session.frameCount = frameIndex + 1;
          }
        }

        res.json({ ok: true, written, totalSeen: session.frameCount });
      } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to write frame batch.' });
      }
    }
  );

  // 4. Assemble exact numbered JPEG sequence into rock-solid CFR H.264 MP4
  app.post('/api/export/:sessionId/finish', async (req, res) => {
    const session = validateSessionId(req.params.sessionId);
    if (!session) {
      res.status(404).json({ error: 'Export session not found.' });
      return;
    }

    if (session.frameCount < 2) {
      cleanupSession(session.id);
      res.status(400).json({ error: 'No frames received for encoding.' });
      return;
    }

    try {
      const files = fs
        .readdirSync(session.framesDir)
        .filter((f) => /^frame_\d{6}\.jpg$/.test(f))
        .sort();

      if (files.length < 2) {
        throw new Error('Frame sequence is empty or incomplete.');
      }

      // Check for gaps and fill any rare missing frame index by duplicating previous frame
      // so FFmpeg image2 demuxer never stops early or shifts timing.
      const totalFrames = session.frameCount;
      for (let i = 0; i < totalFrames; i++) {
        const expected = path.join(session.framesDir, `frame_${String(i).padStart(6, '0')}.jpg`);
        if (!fs.existsSync(expected) && i > 0) {
          const prev = path.join(session.framesDir, `frame_${String(i - 1).padStart(6, '0')}.jpg`);
          if (fs.existsSync(prev)) fs.copyFileSync(prev, expected);
        }
      }

      const totalDurationSec = totalFrames / session.fps;
      const pattern = path.join(session.framesDir, 'frame_%06d.jpg');

      const audioSourcePath = session.includeAudio
        ? session.useDefaultSource && fs.existsSync(DEFAULT_SOURCE_VIDEO)
          ? DEFAULT_SOURCE_VIDEO
          : session.customAudioPath
        : null;

      // Verify audio stream actually exists before mapping
      let hasAudioStream = false;
      if (audioSourcePath && fs.existsSync(audioSourcePath)) {
        try {
          const { stdout } = await execFileAsync('ffprobe', [
            '-v', 'quiet',
            '-select_streams', 'a:0',
            '-show_entries', 'stream=codec_type',
            '-of', 'csv=p=0',
            audioSourcePath,
          ]);
          hasAudioStream = stdout.trim().includes('audio');
        } catch {
          hasAudioStream = false;
        }
      }

      const ffmpegArgs: string[] = [
        '-y',
        '-framerate', String(session.fps),
        '-start_number', '0',
        '-i', pattern,
      ];

      if (hasAudioStream && audioSourcePath) {
        ffmpegArgs.push('-i', audioSourcePath);
      }

      ffmpegArgs.push(
        '-vf',
        `scale=${session.width}:${session.height}:force_original_aspect_ratio=decrease:flags=lanczos,` +
          `pad=${session.width}:${session.height}:(ow-iw)/2:(oh-ih)/2:color=black,` +
          `setsar=1,format=yuv420p`,
        '-map', '0:v:0'
      );

      if (hasAudioStream) {
        const delayMs = Math.round(session.introDelaySec * 1000);
        const audioFilters = ['aresample=async=1:first_pts=0'];
        if (delayMs > 0) {
          audioFilters.push(`adelay=${delayMs}|${delayMs}`);
        }
        // Pad silence through the romantic outro so video never truncates early
        audioFilters.push(`apad=whole_dur=${totalDurationSec.toFixed(3)}`);

        ffmpegArgs.push(
          '-map', '1:a:0',
          '-af', audioFilters.join(','),
          '-c:a', 'aac',
          '-b:a', '160k',
          '-ar', '48000',
          '-ac', '2'
        );
      } else {
        ffmpegArgs.push('-an');
      }

      ffmpegArgs.push(
        '-c:v', 'libx264',
        '-profile:v', 'high',
        '-level', '4.1',
        '-preset', 'medium',
        '-crf', '18',
        '-g', String(session.fps),
        '-keyint_min', String(session.fps),
        '-sc_threshold', '0',
        '-bf', '2',
        '-vsync', 'cfr',
        '-r', String(session.fps),
        '-pix_fmt', 'yuv420p',
        '-color_range', 'tv',
        '-colorspace', 'bt709',
        '-color_primaries', 'bt709',
        '-color_trc', 'bt709',
        '-t', totalDurationSec.toFixed(3),
        '-movflags', '+faststart',
        session.outputPath
      );

      await execFileAsync('ffmpeg', ffmpegArgs, { maxBuffer: 1024 * 1024 * 24 });
      session.finished = true;

      const stat = fs.statSync(session.outputPath);
      res.json({
        ok: true,
        downloadUrl: `/api/export/${session.id}/download`,
        filename: session.downloadName,
        sizeBytes: stat.size,
        frames: totalFrames,
        durationSec: totalDurationSec,
        hasAudio: hasAudioStream,
      });
    } catch (error) {
      cleanupSession(session.id);
      res.status(500).json({
        error: error instanceof Error ? error.message : 'FFmpeg MP4 encoding failed.',
      });
    }
  });

  // 5. Stream the finished MP4 (supports Range requests for in-browser preview!)
  app.get('/api/export/:sessionId/download', (req, res) => {
    const session = validateSessionId(req.params.sessionId);
    if (!session || !session.finished || !fs.existsSync(session.outputPath)) {
      res.status(404).json({ error: 'Exported video not found or expired.' });
      return;
    }

    const stat = fs.statSync(session.outputPath);
    const isAttachment = req.query.dl === '1';

    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Accept-Ranges', 'bytes');
    if (isAttachment) {
      res.setHeader('Content-Disposition', `attachment; filename="${session.downloadName}"`);
    }

    const range = req.headers.range;
    if (range) {
      const match = /bytes=(\d+)-(\d*)/.exec(range);
      if (match) {
        const start = parseInt(match[1], 10);
        const end = match[2] ? Math.min(stat.size - 1, parseInt(match[2], 10)) : stat.size - 1;
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
        res.setHeader('Content-Length', String(end - start + 1));
        fs.createReadStream(session.outputPath, { start, end }).pipe(res);
        return;
      }
    }

    res.setHeader('Content-Length', String(stat.size));
    fs.createReadStream(session.outputPath).pipe(res);
  });

  // 6. Cancel & clean up
  app.post('/api/export/:sessionId/cancel', (req, res) => {
    cleanupSession(req.params.sessionId);
    res.json({ ok: true });
  });

  // =========================================================================
  // FAST SERVER-SIDE ASCII MP4 EXPORT (seconds, zero frame upload lag!)
  // =========================================================================
  const startFastJob = (
    sourceVideoPath: string | ((dir: string) => string),
    settings: FastExportSettings,
    includeAudio: boolean
  ) => {
    const id = crypto.randomBytes(12).toString('hex');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `her-eyes-fast-${id}-`));
    const outputPath = path.join(dir, 'her_eyes_ascii.mp4');
    const downloadName = includeAudio ? 'her_eyes_ascii.mp4' : 'her_eyes_ascii_silent.mp4';

    const resolvedSource =
      typeof sourceVideoPath === 'function' ? sourceVideoPath(dir) : sourceVideoPath;

    const job: FastExportJob = {
      id,
      dir,
      outputPath,
      downloadName,
      progress: 0.02,
      status: 'Starting fast encoder...',
      state: 'running',
      error: null,
      cancelled: false,
      createdAt: Date.now(),
    };
    fastJobs.set(id, job);

    renderFastAsciiMp4({
      sourceVideoPath: resolvedSource,
      tmpDir: dir,
      outputPath,
      settings,
      includeAudio,
      isCancelled: () => job.cancelled,
      onProgress: (p, msg) => {
        job.progress = p;
        job.status = msg;
      },
    })
      .then((res) => {
        if (job.cancelled) return;
        job.progress = 1;
        job.status = 'Ready to download';
        job.state = 'done';
        job.result = {
          downloadUrl: `/api/export/fast/${id}/download`,
          filename: downloadName,
          sizeBytes: res.sizeBytes,
          frames: res.frames,
          durationSec: res.durationSec,
          hasAudio: res.hasAudio,
        };
      })
      .catch((err) => {
        if (job.cancelled) {
          job.state = 'cancelled';
          return;
        }
        job.state = 'error';
        job.error = err instanceof Error ? err.message : 'Fast export failed.';
      });

    return job;
  };

  app.post('/api/export/fast/start', (req, res) => {
    if (!fs.existsSync(DEFAULT_SOURCE_VIDEO)) {
      res.status(404).json({ error: 'Source video not found on server.' });
      return;
    }
    const body = (req.body ?? {}) as { settings?: FastExportSettings; includeAudio?: boolean };
    if (!body.settings) {
      res.status(400).json({ error: 'Missing export settings.' });
      return;
    }
    const job = startFastJob(DEFAULT_SOURCE_VIDEO, body.settings, Boolean(body.includeAudio));
    res.json({ jobId: job.id });
  });

  app.post(
    '/api/export/fast/start-custom',
    express.raw({ type: ['video/*', 'application/octet-stream'], limit: '120mb' }),
    (req, res) => {
      const raw = req.body as Buffer;
      if (!Buffer.isBuffer(raw) || raw.length < 1024) {
        res.status(400).json({ error: 'Invalid uploaded video.' });
        return;
      }
      let settings: FastExportSettings;
      try {
        settings = JSON.parse(String(req.query.settings || '{}')) as FastExportSettings;
      } catch {
        res.status(400).json({ error: 'Invalid export settings JSON.' });
        return;
      }
      const includeAudio = req.query.audio === 'true';
      const job = startFastJob(
        (dir: string) => {
          const customPath = path.join(dir, 'custom_source.mp4');
          fs.writeFileSync(customPath, raw);
          return customPath;
        },
        settings,
        includeAudio
      );
      res.json({ jobId: job.id });
    }
  );

  app.get('/api/export/fast/:jobId/status', (req, res) => {
    const job = validateFastJob(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Export job not found.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      state: job.state,
      progress: job.progress,
      status: job.status,
      error: job.error,
      result: job.result ?? null,
    });
  });

  app.get('/api/export/fast/:jobId/download', (req, res) => {
    const job = validateFastJob(req.params.jobId);
    if (!job || job.state !== 'done' || !fs.existsSync(job.outputPath)) {
      res.status(404).json({ error: 'Exported video not found or expired.' });
      return;
    }

    const stat = fs.statSync(job.outputPath);
    const isAttachment = req.query.dl === '1';

    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'no-store');
    if (isAttachment) {
      res.setHeader('Content-Disposition', `attachment; filename="${job.downloadName}"`);
    }

    const range = req.headers.range;
    if (range) {
      const match = /bytes=(\d+)-(\d*)/.exec(range);
      if (match) {
        const start = parseInt(match[1], 10);
        const end = match[2] ? Math.min(stat.size - 1, parseInt(match[2], 10)) : stat.size - 1;
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
        res.setHeader('Content-Length', String(end - start + 1));
        fs.createReadStream(job.outputPath, { start, end }).pipe(res);
        return;
      }
    }

    res.setHeader('Content-Length', String(stat.size));
    fs.createReadStream(job.outputPath).pipe(res);
  });

  app.post('/api/export/fast/:jobId/cancel', (req, res) => {
    cleanupFastJob(req.params.jobId);
    res.json({ ok: true });
  });

  // Serve Vite middlewares in dev, static build in prod
  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Her Eyes Studio server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
