import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Clapperboard,
  Code2,
  Download,
  Info,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ControlRail } from './components/ControlRail';
import { ExportModal } from './components/ExportModal';
import { PythonExplorer } from './components/PythonExplorer';
import {
  AsciiSettings,
  CinemaPhase,
  ExportPreset,
  VideoMeta,
  ViewMode,
} from './types/studio';
import { WebAsciiEyeEngine } from './utils/asciiEngine';
import { ExportResult, runDeterministicMp4Export } from './utils/frameExporter';
import {
  DEFAULT_SETTINGS,
  DEFAULT_VIDEO_URL,
  INTRO_DURATION_S,
  OUTRO_1_DURATION_S,
  OUTRO_2_DURATION_S,
  VERIFIED_DEFAULT_META,
  VERIFIED_STREAM_SPECS,
} from './utils/videoSpecs';

function formatTime(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = Math.floor(s % 60);
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

export default function App() {
  const [settings, setSettings] = useState<AsciiSettings>(DEFAULT_SETTINGS);
  const [videoUrl, setVideoUrl] = useState<string>(DEFAULT_VIDEO_URL);
  const [videoMeta, setVideoMeta] = useState<VideoMeta>(VERIFIED_DEFAULT_META);
  const [viewMode, setViewMode] = useState<ViewMode>('ascii');
  const [splitRatio, setSplitRatio] = useState<number>(0.42);
  const [draggingSplit, setDraggingSplit] = useState(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [cinemaPhase, setCinemaPhase] = useState<CinemaPhase>('idle');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isTheaterMode, setIsTheaterMode] = useState(false);
  const [isPortraitPhone, setIsPortraitPhone] = useState(() =>
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth && window.innerWidth < 900 : false
  );
  const [forceRotateLandscape, setForceRotateLandscape] = useState(true);
  const [showTheaterControls, setShowTheaterControls] = useState(true);
  const [gridInfo, setGridInfo] = useState<{ cols: number; rows: number }>({ cols: 124, rows: 32 });
  const [videoReady, setVideoReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeMobileTab, setActiveMobileTab] = useState<'studio' | 'cinema' | 'code' | 'specs'>('studio');

  // Export state
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStatus, setExportStatus] = useState('Ready');
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const sideOriginalRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<WebAsciiEyeEngine | null>(null);
  const exportAbortRef = useRef<boolean>(false);
  const hideControlsTimerRef = useRef<number | null>(null);

  const settingsRef = useRef(settings);
  const viewModeRef = useRef(viewMode);
  const splitRatioRef = useRef(splitRatio);
  const cinemaPhaseRef = useRef<CinemaPhase>('idle');
  const phaseStartMsRef = useRef<number>(0);
  const cinemaModeActiveRef = useRef<boolean>(false);

  const activeTheater = isFullscreen || isTheaterMode;
  const shouldRotateLandscape = activeTheater && isPortraitPhone && forceRotateLandscape;

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    viewModeRef.current = viewMode;
  }, [viewMode]);

  useEffect(() => {
    splitRatioRef.current = splitRatio;
  }, [splitRatio]);

  // Initialize ASCII engine once
  useEffect(() => {
    engineRef.current = new WebAsciiEyeEngine();
    return () => {
      engineRef.current = null;
    };
  }, []);

  // Keep canvas crisp at devicePixelRatio using local layout dimensions
  // (clientWidth/clientHeight stays accurate even when CSS-rotated 90° for landscape!)
  const resizeCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const container = stageContainerRef.current;
    if (!canvas || !container) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(320, Math.floor(container.clientWidth));
    const h = Math.max(200, Math.floor(container.clientHeight));

    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }
  }, []);

  useEffect(() => {
    resizeCanvas();
    const id = window.requestAnimationFrame(resizeCanvas);
    const ro = new ResizeObserver(resizeCanvas);
    if (stageContainerRef.current) ro.observe(stageContainerRef.current);
    const onResize = () => {
      setIsPortraitPhone(window.innerHeight > window.innerWidth && window.innerWidth < 900);
      resizeCanvas();
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.cancelAnimationFrame(id);
      ro.disconnect();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, [resizeCanvas, viewMode, activeTheater, shouldRotateLandscape]);

  const revealTheaterControls = useCallback(() => {
    setShowTheaterControls(true);
    if (hideControlsTimerRef.current) {
      window.clearTimeout(hideControlsTimerRef.current);
    }
    hideControlsTimerRef.current = window.setTimeout(() => {
      setShowTheaterControls(false);
    }, 2800);
  }, []);

  const unlockOrientationSafe = useCallback(() => {
    try {
      const orientation = screen.orientation as ScreenOrientation & { unlock?: () => void };
      if (orientation && typeof orientation.unlock === 'function') {
        orientation.unlock();
      }
    } catch {
      // ignore if unsupported
    }
  }, []);

  const exitLandscapeFullscreen = useCallback(async () => {
    setIsTheaterMode(false);
    setForceRotateLandscape(true);
    if (hideControlsTimerRef.current) {
      window.clearTimeout(hideControlsTimerRef.current);
      hideControlsTimerRef.current = null;
    }
    unlockOrientationSafe();
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
    }
  }, [unlockOrientationSafe]);

  const enterLandscapeFullscreen = useCallback(async () => {
    setIsTheaterMode(true);
    setForceRotateLandscape(true);
    revealTheaterControls();

    const el = stageContainerRef.current;
    if (el && !document.fullscreenElement && typeof el.requestFullscreen === 'function') {
      try {
        await el.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
      } catch {
        // Fallback to fixed CSS landscape theater (e.g. iOS Safari / restricted iframe)
      }
    }

    // Attempt OS-level hardware landscape lock where supported (Android Chrome / Edge)
    try {
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (mode: 'landscape') => Promise<void>;
      };
      if (orientation && typeof orientation.lock === 'function') {
        await orientation.lock('landscape');
      }
    } catch {
      // Portrait phones without orientation.lock automatically use 90° CSS landscape theater
    }
  }, [revealTheaterControls]);

  // Track native fullscreen changes, lock body scroll in theater mode, and support Escape key
  useEffect(() => {
    let wasNativeFs = Boolean(document.fullscreenElement);
    const onFsChange = () => {
      const fsActive = Boolean(document.fullscreenElement);
      setIsFullscreen(fsActive);
      if (wasNativeFs && !fsActive) {
        setIsTheaterMode(false);
        setForceRotateLandscape(true);
        unlockOrientationSafe();
      }
      wasNativeFs = fsActive;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (isTheaterMode || document.fullscreenElement)) {
        exitLandscapeFullscreen();
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isTheaterMode, exitLandscapeFullscreen, unlockOrientationSafe]);

  useEffect(() => {
    if (activeTheater) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prevOverflow;
      };
    }
  }, [activeTheater]);

  useEffect(() => {
    return () => {
      if (hideControlsTimerRef.current) {
        window.clearTimeout(hideControlsTimerRef.current);
      }
    };
  }, []);

  // Continuous rendering loop synced to untouched source video
  useEffect(() => {
    let rafId = 0;
    let lastGridUpdate = 0;

    const drawLoop = (nowMs: number) => {
      const canvas = canvasRef.current;
      const video = videoRef.current;
      const engine = engineRef.current;

      if (canvas && video && engine && !exporting) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          const s = settingsRef.current;
          const phase = cinemaPhaseRef.current;

          if (phase === 'intro') {
            const elapsed = (nowMs - phaseStartMsRef.current) / 1000;
            const p = elapsed / INTRO_DURATION_S;
            if (p >= 1) {
              cinemaPhaseRef.current = 'video';
              setCinemaPhase('video');
              engine.resetTemporal();
              video.currentTime = 0;
              video.play().catch(() => {});
              setIsPlaying(true);
              phaseStartMsRef.current = nowMs;
            } else {
              engine.renderCinematicCard(ctx, w, h, 'intro', p);
            }
          } else if (phase === 'outro-1') {
            const elapsed = (nowMs - phaseStartMsRef.current) / 1000;
            const p = elapsed / OUTRO_1_DURATION_S;
            if (p >= 1) {
              cinemaPhaseRef.current = 'outro-2';
              setCinemaPhase('outro-2');
              phaseStartMsRef.current = nowMs;
            } else {
              engine.renderCinematicCard(ctx, w, h, 'outro-1', p);
            }
          } else if (phase === 'outro-2') {
            const elapsed = (nowMs - phaseStartMsRef.current) / 1000;
            const p = elapsed / OUTRO_2_DURATION_S;
            if (p >= 1) {
              cinemaPhaseRef.current = 'idle';
              cinemaModeActiveRef.current = false;
              setCinemaPhase('idle');
              setIsPlaying(false);
            } else {
              engine.renderCinematicCard(ctx, w, h, 'outro-2', p);
            }
          } else if (video.readyState >= 2) {
            const dur = video.duration || 16.25;
            const t = video.currentTime;
            let fadeAlpha = 1;

            if (cinemaModeActiveRef.current) {
              if (s.showIntro && t < 0.65) fadeAlpha = Math.max(0.02, t / 0.65);
              if (s.showOutro && dur - t < 0.65) fadeAlpha = Math.max(0.02, (dur - t) / 0.65);
            }

            const vm = viewModeRef.current;
            const info = engine.renderFrame(ctx, w, h, video, s, nowMs / 1000, {
              fadeAlpha,
              showOriginal: vm === 'original',
              splitRatio: vm === 'split' ? splitRatioRef.current : null,
            });

            if (nowMs - lastGridUpdate > 300) {
              lastGridUpdate = nowMs;
              setGridInfo((prev) =>
                prev.cols === info.cols && prev.rows === info.rows ? prev : info
              );
            }
          } else {
            ctx.fillStyle = '#000000';
            ctx.fillRect(0, 0, w, h);
          }
        }
      }

      rafId = window.requestAnimationFrame(drawLoop);
    };

    rafId = window.requestAnimationFrame(drawLoop);
    return () => window.cancelAnimationFrame(rafId);
  }, [exporting]);

  // Keep side-by-side reference video synced to main hidden video
  useEffect(() => {
    const mainVid = videoRef.current;
    const sideVid = sideOriginalRef.current;
    if (!mainVid || !sideVid || viewMode !== 'side-by-side') return;

    const sync = () => {
      if (Math.abs(sideVid.currentTime - mainVid.currentTime) > 0.08) {
        sideVid.currentTime = mainVid.currentTime;
      }
      if (!mainVid.paused && sideVid.paused) sideVid.play().catch(() => {});
      if (mainVid.paused && !sideVid.paused) sideVid.pause();
    };

    const interval = window.setInterval(sync, 120);
    return () => window.clearInterval(interval);
  }, [viewMode]);

  const handleVideoLoaded = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    setVideoReady(true);
    setLoadError(null);
    engineRef.current?.resetTemporal();

    setVideoMeta((prev) => ({
      ...prev,
      width: video.videoWidth || prev.width,
      height: video.videoHeight || prev.height,
      duration: video.duration || prev.duration,
      aspectRatio: (video.videoWidth || 324) / (video.videoHeight || 150),
    }));

    // Autoplay silently on arrival so the user sees her real ASCII eyes alive right away
    video.muted = true;
    video
      .play()
      .then(() => setIsPlaying(true))
      .catch(() => {
        setIsPlaying(false);
        video.currentTime = Math.min(0.4, (video.duration || 1) * 0.05);
      });
  }, []);

  const handleVideoEnded = useCallback(() => {
    if (cinemaModeActiveRef.current && settingsRef.current.showOutro) {
      cinemaPhaseRef.current = 'outro-1';
      setCinemaPhase('outro-1');
      phaseStartMsRef.current = performance.now();
      return;
    }

    // Loop smoothly in Studio mode
    const video = videoRef.current;
    if (video) {
      engineRef.current?.resetTemporal();
      video.currentTime = 0;
      video.play().catch(() => setIsPlaying(false));
    }
  }, []);

  const handlePlayPause = async () => {
    const video = videoRef.current;
    if (!video) return;

    if (cinemaPhaseRef.current !== 'idle' && cinemaPhaseRef.current !== 'video') {
      cinemaPhaseRef.current = 'video';
      cinemaModeActiveRef.current = false;
      setCinemaPhase('video');
      await video.play().catch(() => {});
      setIsPlaying(true);
      return;
    }

    if (video.paused) {
      await video.play().catch(() => {});
      setIsPlaying(true);
    } else {
      video.pause();
      setIsPlaying(false);
    }
  };

  const handleReplay = async () => {
    const video = videoRef.current;
    if (!video) return;
    cinemaModeActiveRef.current = false;
    cinemaPhaseRef.current = 'idle';
    setCinemaPhase('idle');
    engineRef.current?.resetTemporal();
    video.currentTime = 0;
    await video.play().catch(() => {});
    setIsPlaying(true);
  };

  const handlePlayCinema = async () => {
    const video = videoRef.current;
    if (!video) return;

    cinemaModeActiveRef.current = true;
    video.muted = false;
    setIsMuted(false);
    engineRef.current?.resetTemporal();
    setViewMode('ascii');

    if (settings.showIntro) {
      video.pause();
      video.currentTime = 0;
      cinemaPhaseRef.current = 'intro';
      setCinemaPhase('intro');
      phaseStartMsRef.current = performance.now();
      setIsPlaying(true);
    } else {
      cinemaPhaseRef.current = 'video';
      setCinemaPhase('video');
      video.currentTime = 0;
      await video.play().catch(() => {
        video.muted = true;
        setIsMuted(true);
        return video.play().catch(() => {});
      });
      setIsPlaying(true);
    }

    await enterLandscapeFullscreen();
  };

  const handleToggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    const nextMuted = !isMuted;
    video.muted = nextMuted;
    setIsMuted(nextMuted);
  };

  const handleSeek = (value: number) => {
    const video = videoRef.current;
    if (!video) return;
    cinemaPhaseRef.current = 'idle';
    cinemaModeActiveRef.current = false;
    setCinemaPhase('idle');
    engineRef.current?.resetTemporal();
    video.currentTime = value;
    setCurrentTime(value);
  };

  const handleToggleFullscreen = async () => {
    if (activeTheater) {
      await exitLandscapeFullscreen();
    } else {
      await enterLandscapeFullscreen();
    }
  };

  const handleUploadFile = (file: File) => {
    const nextUrl = URL.createObjectURL(file);
    setVideoUrl((prev) => {
      if (prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return nextUrl;
    });
    setVideoMeta({
      name: file.name,
      width: 0,
      height: 0,
      duration: 0,
      fps: 30,
      frameCount: 0,
      sizeBytes: file.size,
      aspectRatio: 16 / 9,
      isDefaultSource: false,
    });
    setVideoReady(false);
    setLoadError(null);
    cinemaModeActiveRef.current = false;
    cinemaPhaseRef.current = 'idle';
    setCinemaPhase('idle');
  };

  const handleSplitPointer = useCallback((clientX: number) => {
    const container = stageContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const ratio = Math.max(0.05, Math.min(0.95, (clientX - rect.left) / Math.max(1, rect.width)));
    setSplitRatio(ratio);
  }, []);

  useEffect(() => {
    if (!draggingSplit) return;
    const onMove = (e: PointerEvent) => handleSplitPointer(e.clientX);
    const onUp = () => setDraggingSplit(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [draggingSplit, handleSplitPointer]);

  // Deterministic frame-by-frame JPEG batch -> FFmpeg CFR H.264 MP4 export
  const handleStartExport = async (includeAudio: boolean) => {
    if (exporting) return;

    exportAbortRef.current = false;
    setExporting(true);
    setExportError(null);
    setExportResult(null);
    setExportProgress(0.01);
    setExportStatus('Preparing frame-perfect export...');

    try {
      const result = await runDeterministicMp4Export({
        videoUrl,
        isDefaultSource: videoMeta.isDefaultSource,
        settings,
        includeAudio,
        fps: 30,
        isCancelled: () => exportAbortRef.current,
        onProgress: (p, msg) => {
          setExportProgress(p);
          setExportStatus(msg);
        },
      });

      if (result) {
        setExportResult(result);
        // Trigger clean automatic download immediately while keeping in-modal preview open
        const a = document.createElement('a');
        a.href = `${result.downloadUrl}?dl=1`;
        a.download = result.filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setExporting(false);
    }
  };

  const handleCancelExport = () => {
    exportAbortRef.current = true;
    setExporting(false);
    setExportStatus('Export cancelled');
  };

  const updateSettings = (partial: Partial<AsciiSettings>) => {
    setSettings((prev) => ({ ...prev, ...partial }));
  };

  return (
    <div className="min-h-screen bg-black text-zinc-100">
      {/* Hidden untouched source video driving pixel-by-pixel ASCII conversion */}
      <video
        ref={videoRef}
        src={videoUrl}
        playsInline
        muted={isMuted}
        crossOrigin="anonymous"
        preload="auto"
        onLoadedData={handleVideoLoaded}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={handleVideoEnded}
        onError={() => setLoadError('Could not decode the selected video file.')}
        className="hidden"
      />

      {/* Minimal 3-Zone Top Bar */}
      <header className="sticky top-0 z-40 border-b border-zinc-900 bg-black/90 backdrop-blur-md pt-safe">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 h-13 sm:h-auto sm:py-4 flex items-center justify-between gap-4 sm:gap-8">
          <a
            href="#studio"
            className="font-display text-xl sm:text-2xl font-medium tracking-tight text-zinc-100 whitespace-nowrap shrink-0"
          >
            Her Eyes
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm text-zinc-400">
            <a href="#studio" className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0">
              Studio
            </a>
            <button
              type="button"
              onClick={handlePlayCinema}
              className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Cinema
            </button>
            <a href="#python-code" className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0">
              Python Code
            </a>
            <a href="#specs" className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0">
              Specs
            </a>
          </nav>

          <button
            type="button"
            onClick={() => {
              setExportError(null);
              setExportModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 sm:gap-2 min-h-[38px] sm:min-h-0 px-3.5 sm:px-4 py-1.5 sm:py-2 rounded-xl bg-rose-600 hover:bg-rose-500 active:scale-[0.98] text-xs font-medium text-white transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="sm:hidden">Export</span>
            <span className="hidden sm:inline">Export MP4</span>
          </button>
        </div>
      </header>

      <main className="max-w-[1380px] mx-auto px-4 sm:px-6 pb-24 md:pb-20">
        {/* Intro Title Row */}
        <section id="studio" className="pt-5 pb-5 sm:pt-10 sm:pb-8 flex flex-col lg:flex-row lg:items-end justify-between gap-4 sm:gap-6 scroll-mt-16">
          <div className="max-w-2xl">
            <h1 className="font-display text-3xl sm:text-5xl font-medium text-zinc-100 tracking-tight leading-[1.1] text-balance">
              Every blink, preserved in light and characters.
            </h1>
            <p className="text-xs sm:text-sm text-zinc-400 mt-2.5 sm:mt-3 leading-relaxed max-w-xl">
              Frame-by-frame colourful ASCII transformation built directly from the untouched source
              footage. Switch colour palettes, compare original pixels, or play the full romantic cut.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handlePlayCinema}
              className="w-full sm:w-auto min-h-[46px] sm:min-h-0 inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-100 hover:bg-white active:scale-[0.98] text-black text-sm font-medium transition-all whitespace-nowrap cursor-pointer"
            >
              <Clapperboard className="w-4 h-4" />
              Play Full Cinema
            </button>
          </div>
        </section>

        {/* Main Studio Workspace: Pure Black Stage + Right Controls */}
        <section className="grid grid-cols-1 xl:grid-cols-[1fr_340px] gap-6 items-start">
          {/* Stage Column */}
          <div className="flex flex-col gap-4 min-w-0">
            {/* View Mode Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
              <div className="grid grid-cols-4 sm:inline-flex items-center gap-1 p-1 rounded-xl bg-zinc-950 border border-zinc-800/80 w-full sm:w-auto">
                {(
                  [
                    { id: 'ascii', label: 'ASCII', shortLabel: 'ASCII' },
                    { id: 'split', label: 'Split Wipe', shortLabel: 'Split' },
                    { id: 'side-by-side', label: 'Side by Side', shortLabel: 'Compare' },
                    { id: 'original', label: 'Original', shortLabel: 'Source' },
                  ] as Array<{ id: ViewMode; label: string; shortLabel: string }>
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setViewMode(tab.id)}
                    className={`min-h-[42px] sm:min-h-0 px-2 sm:px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      viewMode === tab.id
                        ? 'bg-zinc-800 text-zinc-100'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <span className="sm:hidden">{tab.shortLabel}</span>
                    <span className="hidden sm:inline">{tab.label}</span>
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-center sm:justify-end gap-2 text-[11px] sm:text-xs text-zinc-500 font-mono-code">
                <span>{gridInfo.cols}×{gridInfo.rows} grid</span>
                <span aria-hidden="true">·</span>
                <span>{videoMeta.width}×{videoMeta.height} src</span>
                <span aria-hidden="true">·</span>
                <span>{videoMeta.fps.toFixed(0)} fps</span>
              </div>
            </div>

            {/* Pure Black Canvas Stage */}
            <div
              className={`grid gap-3 sm:gap-4 ${
                viewMode === 'side-by-side' ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'
              }`}
            >
              {viewMode === 'side-by-side' && (
                <div className="relative aspect-[16/9] md:aspect-[2.16/1] bg-black rounded-2xl overflow-hidden border border-zinc-800/80 flex items-center justify-center">
                  <video
                    ref={sideOriginalRef}
                    src={videoUrl}
                    muted
                    playsInline
                    className="w-full h-full object-contain"
                  />
                  <span className="absolute bottom-2.5 left-2.5 text-[11px] font-medium text-zinc-300 bg-black/75 px-2.5 py-1 rounded-md">
                    Original Video
                  </span>
                </div>
              )}

              {/* Placeholder preserving layout height when stage pops into fixed landscape theater */}
              {activeTheater && (
                <div
                  className={`bg-black rounded-2xl border border-zinc-900 ${
                    viewMode === 'side-by-side'
                      ? 'aspect-[16/9] md:aspect-[2.16/1]'
                      : 'aspect-[16/10] sm:aspect-[19/9] lg:aspect-[2.16/1] lg:min-h-[300px]'
                  }`}
                  aria-hidden="true"
                />
              )}

              <div
                ref={stageContainerRef}
                onClick={() => {
                  if (activeTheater) revealTheaterControls();
                }}
                onPointerDown={(e) => {
                  if (!activeTheater && viewMode === 'split') {
                    setDraggingSplit(true);
                    handleSplitPointer(e.clientX);
                  }
                }}
                className={`${
                  activeTheater
                    ? shouldRotateLandscape
                      ? 'fixed top-1/2 left-1/2 z-[100] w-[100dvh] h-[100dvw] -translate-x-1/2 -translate-y-1/2 rotate-90 bg-black overflow-hidden touch-none'
                      : 'fixed inset-0 z-[100] w-[100dvw] h-[100dvh] bg-black overflow-hidden'
                    : `relative bg-black rounded-2xl overflow-hidden border border-zinc-800/80 ${
                        viewMode === 'side-by-side'
                          ? 'aspect-[16/9] md:aspect-[2.16/1]'
                          : 'aspect-[16/10] sm:aspect-[19/9] lg:aspect-[2.16/1] lg:min-h-[300px]'
                      }`
                } ${!activeTheater && viewMode === 'split' ? 'cursor-ew-resize select-none touch-none' : ''}`}
              >
                <canvas
                  ref={canvasRef}
                  className="block w-full h-full"
                  aria-label="Live colourful ASCII eye video transformation canvas"
                />

                {!videoReady && !loadError && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black text-sm text-zinc-400">
                    Loading original eye video...
                  </div>
                )}

                {loadError && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black text-sm text-rose-400 px-6 text-center">
                    {loadError}
                  </div>
                )}

                {!activeTheater && viewMode === 'split' && videoReady && (
                  <>
                    <span className="pointer-events-none absolute top-3 left-3 text-[11px] text-zinc-200 bg-black/70 px-2.5 py-1 rounded-md">
                      Original
                    </span>
                    <span className="pointer-events-none absolute top-3 right-3 text-[11px] text-rose-300 bg-black/70 px-2.5 py-1 rounded-md">
                      ASCII
                    </span>
                  </>
                )}

                {/* Auto-fading Landscape Fullscreen Cinema Controls */}
                {activeTheater && (
                  <div
                    className={`absolute inset-x-0 bottom-0 transition-opacity duration-300 ${
                      showTheaterControls || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
                    }`}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="bg-gradient-to-t from-black/85 via-black/45 to-transparent px-5 pt-10 pb-4 flex flex-col gap-2.5">
                      <div className="flex items-center gap-3">
                        <span className="font-mono-code text-[11px] text-zinc-300 w-9 text-right shrink-0">
                          {formatTime(currentTime)}
                        </span>
                        <input
                          type="range"
                          className="studio-range flex-1"
                          min={0}
                          max={Math.max(1, videoMeta.duration || 16.25)}
                          step={0.03}
                          value={Math.min(currentTime, videoMeta.duration || 16.25)}
                          onChange={(e) => {
                            revealTheaterControls();
                            handleSeek(parseFloat(e.target.value));
                          }}
                          aria-label="Seek video timeline"
                        />
                        <span className="font-mono-code text-[11px] text-zinc-300 w-9 shrink-0">
                          {formatTime(videoMeta.duration || 16.25)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              revealTheaterControls();
                              handlePlayPause();
                            }}
                            className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-xl bg-white/15 hover:bg-white/25 backdrop-blur-sm text-xs font-medium text-white cursor-pointer"
                          >
                            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                            <span>{isPlaying ? 'Pause' : 'Play'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              revealTheaterControls();
                              handleReplay();
                            }}
                            aria-label="Replay"
                            className="inline-flex items-center justify-center min-h-[42px] min-w-[42px] rounded-xl bg-white/10 hover:bg-white/20 backdrop-blur-sm text-white cursor-pointer"
                          >
                            <RotateCcw className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              revealTheaterControls();
                              handleToggleMute();
                            }}
                            aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                            className="inline-flex items-center justify-center min-h-[42px] min-w-[42px] rounded-xl bg-white/10 hover:bg-white/20 backdrop-blur-sm text-white cursor-pointer"
                          >
                            {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4 text-rose-400" />}
                          </button>
                        </div>

                        <div className="flex items-center gap-2">
                          {isPortraitPhone && (
                            <button
                              type="button"
                              onClick={() => {
                                revealTheaterControls();
                                setForceRotateLandscape((v) => !v);
                              }}
                              aria-label="Toggle landscape rotation"
                              className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 rounded-xl bg-white/10 hover:bg-white/20 backdrop-blur-sm text-xs text-white cursor-pointer whitespace-nowrap"
                            >
                              <RotateCw className="w-3.5 h-3.5" />
                              <span>{shouldRotateLandscape ? 'Portrait' : 'Landscape'}</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={handleToggleFullscreen}
                            aria-label="Exit fullscreen"
                            className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3.5 rounded-xl bg-white/15 hover:bg-white/25 backdrop-blur-sm text-xs font-medium text-white cursor-pointer whitespace-nowrap"
                          >
                            <Minimize2 className="w-4 h-4" />
                            <span>Exit</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Playback Transport Bar */}
            <div className="rounded-2xl border border-zinc-800/80 bg-zinc-950/90 px-3.5 sm:px-4 py-3 sm:py-3.5 flex flex-col gap-2.5 sm:gap-3">
              <div className="flex items-center gap-2.5 sm:gap-3 min-h-[32px]">
                <span className="font-mono-code text-[11px] sm:text-xs text-zinc-400 w-9 sm:w-10 text-right shrink-0">
                  {formatTime(currentTime)}
                </span>
                <input
                  type="range"
                  className="studio-range flex-1"
                  min={0}
                  max={Math.max(1, videoMeta.duration || 16.25)}
                  step={0.03}
                  value={Math.min(currentTime, videoMeta.duration || 16.25)}
                  onChange={(e) => handleSeek(parseFloat(e.target.value))}
                  aria-label="Seek video timeline"
                />
                <span className="font-mono-code text-[11px] sm:text-xs text-zinc-400 w-9 sm:w-10 shrink-0">
                  {formatTime(videoMeta.duration || 16.25)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 sm:gap-4">
                <div className="flex items-center gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    onClick={handlePlayPause}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-0 px-4 sm:px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 active:scale-[0.97] text-xs font-medium text-zinc-100 transition-all cursor-pointer whitespace-nowrap"
                  >
                    {isPlaying ? <Pause className="w-4 h-4 sm:w-3.5 sm:h-3.5" /> : <Play className="w-4 h-4 sm:w-3.5 sm:h-3.5" />}
                    <span>{isPlaying ? 'Pause' : 'Play'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleReplay}
                    title="Replay from start"
                    aria-label="Replay from start"
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 px-2.5 sm:px-3 py-2 rounded-xl hover:bg-zinc-900 active:scale-[0.97] text-xs text-zinc-300 hover:text-zinc-100 transition-all cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                    <span className="hidden sm:inline">Replay</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleMute}
                    title={isMuted ? 'Unmute original audio' : 'Mute audio'}
                    aria-label={isMuted ? 'Unmute original audio' : 'Mute audio'}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 px-2.5 sm:px-3 py-2 rounded-xl hover:bg-zinc-900 active:scale-[0.97] text-xs text-zinc-300 hover:text-zinc-100 transition-all cursor-pointer whitespace-nowrap"
                  >
                    {isMuted ? (
                      <VolumeX className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                    ) : (
                      <Volume2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-rose-400" />
                    )}
                    <span className="hidden sm:inline">{isMuted ? 'Muted' : 'Audio On'}</span>
                  </button>
                </div>

                <div className="flex items-center gap-2 sm:gap-3">
                  {cinemaPhase !== 'idle' && (
                    <span className="text-xs text-rose-400">
                      {cinemaPhase === 'intro'
                        ? 'Intro'
                        : cinemaPhase === 'video'
                        ? 'Feature'
                        : 'Outro'}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleToggleFullscreen}
                    title="Fullscreen cinema view"
                    aria-label="Fullscreen cinema view"
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 px-2.5 sm:px-3 py-2 rounded-xl hover:bg-zinc-900 active:scale-[0.97] text-xs text-zinc-300 hover:text-zinc-100 transition-all cursor-pointer whitespace-nowrap"
                  >
                    <Maximize2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                    <span className="hidden sm:inline">Fullscreen</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Right Control Rail */}
          <ControlRail
            settings={settings}
            onChange={updateSettings}
            onReset={() => setSettings(DEFAULT_SETTINGS)}
            onUploadFile={handleUploadFile}
            fileName={videoMeta.name}
          />
        </section>

        {/* Verified Source Video Technical Specs */}
        <section id="specs" className="py-12 sm:py-20 mt-6 sm:mt-10 border-t border-zinc-900 scroll-mt-16">
          <div className="max-w-2xl mb-7 sm:mb-10">
            <p className="text-xs text-rose-400 font-medium mb-2">Stage 1 Inspection</p>
            <h2 className="font-display text-2xl sm:text-4xl font-medium text-zinc-100 leading-tight text-balance">
              Untouched Original Footage Metadata
            </h2>
            <p className="text-sm text-zinc-400 mt-2.5 sm:mt-3 leading-relaxed">
              Every frame rendered in this studio and in the Python exporter comes directly from your
              original uploaded video—no AI eye synthesis, no altered expressions, no cropped details.
            </p>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 border-t border-zinc-800/80 gap-x-4">
            {VERIFIED_STREAM_SPECS.map((item) => (
              <div
                key={item.label}
                className="py-4 sm:py-5 pr-2 sm:pr-6 border-b border-zinc-800/80 min-w-0"
              >
                <div className="text-[11px] sm:text-xs text-zinc-500">{item.label}</div>
                <div className="font-mono-code text-xs sm:text-sm text-zinc-100 mt-1 sm:mt-1.5 break-words">
                  {item.value}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Complete HER_EYES Python Source Browser + ZIP Download */}
        <PythonExplorer />
      </main>

      <footer className="border-t border-zinc-900 py-8 pb-24 md:pb-8">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-2 sm:gap-4 text-xs text-zinc-500">
          <span className="font-display text-base text-zinc-300">Her Eyes</span>
          <span>Made with love, just for you.</span>
        </div>
      </footer>

      {/* Mobile Bottom Thumb Navigation (compact 52px bar, <=15% total sticky height) */}
      <nav
        aria-label="Primary mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-zinc-800/90 bg-black/92 backdrop-blur-md pb-safe"
      >
        <div className="grid grid-cols-4 h-[52px]">
          <a
            href="#studio"
            onClick={() => setActiveMobileTab('studio')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium active:bg-zinc-900/60 transition-colors ${
              activeMobileTab === 'studio' ? 'text-rose-400' : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            <Sparkles className="w-[18px] h-[18px]" />
            <span>Studio</span>
          </a>
          <button
            type="button"
            onClick={() => {
              setActiveMobileTab('cinema');
              handlePlayCinema();
            }}
            className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium active:bg-zinc-900/60 transition-colors cursor-pointer ${
              activeMobileTab === 'cinema' ? 'text-rose-400' : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            <Clapperboard className="w-[18px] h-[18px]" />
            <span>Cinema</span>
          </button>
          <a
            href="#python-code"
            onClick={() => setActiveMobileTab('code')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium active:bg-zinc-900/60 transition-colors ${
              activeMobileTab === 'code' ? 'text-rose-400' : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            <Code2 className="w-[18px] h-[18px]" />
            <span>Code</span>
          </a>
          <a
            href="#specs"
            onClick={() => setActiveMobileTab('specs')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium active:bg-zinc-900/60 transition-colors ${
              activeMobileTab === 'specs' ? 'text-rose-400' : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            <Info className="w-[18px] h-[18px]" />
            <span>Specs</span>
          </a>
        </div>
      </nav>

      <ExportModal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        preset={settings.exportPreset}
        onPresetChange={(p: ExportPreset) => updateSettings({ exportPreset: p })}
        showIntro={settings.showIntro}
        showOutro={settings.showOutro}
        exporting={exporting}
        progress={exportProgress}
        statusText={exportStatus}
        errorText={exportError}
        result={exportResult}
        onStartExport={handleStartExport}
        onCancelExport={handleCancelExport}
        onResetResult={() => {
          setExportResult(null);
          setExportError(null);
          setExportProgress(0);
          setExportStatus('Ready');
        }}
      />
    </div>
  );
}
