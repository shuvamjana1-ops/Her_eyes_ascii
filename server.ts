import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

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

  // Transcode client-recorded canvas video stream to Android/Instagram-ready H.264 MP4
  app.post(
    '/api/transcode-mp4',
    express.raw({ type: ['video/*', 'application/octet-stream'], limit: '120mb' }),
    async (req, res) => {
      const rawBody = req.body as Buffer;
      if (!rawBody || !Buffer.isBuffer(rawBody) || rawBody.length < 1024) {
        res.status(400).json({ error: 'Invalid or empty video payload.' });
        return;
      }

      const preset = req.query.preset === '720p' ? '720p' : '1080p';
      const includeAudio = req.query.audio === 'true';
      const useDefaultSource = req.query.defaultSource === 'true';
      const introDelaySec = Math.max(0, Math.min(10, Number(req.query.introDelay) || 0));
      const targetHeight = preset === '720p' ? 720 : 1080;
      const targetWidth = preset === '720p' ? 1280 : 1920;

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'her-eyes-mp4-'));
      const inputPath = path.join(tmpDir, 'recorded.webm');
      const outputPath = path.join(tmpDir, 'her_eyes_ascii.mp4');

      try {
        fs.writeFileSync(inputPath, rawBody);

        const ffmpegArgs: string[] = [
          '-y',
          '-i', inputPath,
        ];

        const canMuxDefaultAudio = includeAudio && useDefaultSource && fs.existsSync(DEFAULT_SOURCE_VIDEO);
        if (canMuxDefaultAudio) {
          ffmpegArgs.push('-i', DEFAULT_SOURCE_VIDEO);
        }

        // Preserve aspect ratio, centre on pure black canvas, force even H.264 dimensions
        const filterComplex =
          `scale=${targetWidth}:${targetHeight}:force_original_aspect_ratio=decrease,` +
          `pad=${targetWidth}:${targetHeight}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`;

        ffmpegArgs.push(
          '-vf', filterComplex,
          '-map', '0:v:0',
        );

        if (canMuxDefaultAudio) {
          ffmpegArgs.push('-map', '1:a:0?');
          if (introDelaySec > 0.05) {
            const delayMs = Math.round(introDelaySec * 1000);
            ffmpegArgs.push('-af', `adelay=${delayMs}|${delayMs}`);
          }
          ffmpegArgs.push('-c:a', 'aac', '-b:a', '160k', '-shortest');
        } else if (includeAudio) {
          ffmpegArgs.push('-map', '0:a:0?', '-c:a', 'aac', '-b:a', '160k');
        } else {
          ffmpegArgs.push('-an');
        }

        ffmpegArgs.push(
          '-c:v', 'libx264',
          '-preset', 'fast',
          '-crf', '20',
          '-pix_fmt', 'yuv420p',
          '-movflags', '+faststart',
          '-r', '30',
          outputPath
        );

        await execFileAsync('ffmpeg', ffmpegArgs, { maxBuffer: 1024 * 1024 * 16 });

        const filename = includeAudio ? 'her_eyes_ascii.mp4' : 'her_eyes_ascii_silent.mp4';
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        const fileBuffer = fs.readFileSync(outputPath);
        res.send(fileBuffer);
      } catch (error) {
        res.status(500).json({
          error: error instanceof Error ? error.message : 'FFmpeg transcoding failed.',
        });
      } finally {
        try {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {
          // ignore cleanup errors
        }
      }
    }
  );

  // Serve Vite middlewares in dev, static build in prod
  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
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
