import React from 'react';
import { CheckCircle2, Download, Film, Volume2, VolumeX, X } from 'lucide-react';
import { ExportPreset } from '../types/studio';
import { ExportResult } from '../utils/frameExporter';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  preset: ExportPreset;
  onPresetChange: (preset: ExportPreset) => void;
  showIntro: boolean;
  showOutro: boolean;
  exporting: boolean;
  progress: number;
  statusText: string;
  errorText: string | null;
  result: ExportResult | null;
  onStartExport: (includeAudio: boolean) => void;
  onCancelExport: () => void;
  onResetResult: () => void;
}

export function ExportModal({
  open,
  onClose,
  preset,
  onPresetChange,
  showIntro,
  showOutro,
  exporting,
  progress,
  statusText,
  errorText,
  result,
  onStartExport,
  onCancelExport,
  onResetResult,
}: ExportModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/85 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-dialog-title"
    >
      <div className="w-full sm:max-w-xl max-h-[92dvh] overflow-y-auto studio-scroll rounded-t-3xl sm:rounded-2xl border-t sm:border border-zinc-800 bg-zinc-950 p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl">
        {/* Mobile sheet drag indicator */}
        <div className="sm:hidden w-10 h-1 bg-zinc-700 rounded-full mx-auto mb-4" aria-hidden="true" />

        <div className="flex items-start justify-between gap-4 mb-5">
          <div className="min-w-0">
            <h3 id="export-dialog-title" className="font-display text-2xl font-medium text-zinc-100">
              Export ASCII Eye Video
            </h3>
            <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
              Frame-by-frame constant 30 fps H.264 MP4 (yuv420p, bt709) ready for phones &amp; Instagram.
            </p>
          </div>
          <button
            type="button"
            onClick={exporting ? onCancelExport : onClose}
            aria-label="Close export modal"
            className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-xl text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5 sm:w-4 sm:h-4" />
          </button>
        </div>

        {result ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-sm text-emerald-400">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Export complete — smooth constant frame rate verified.</span>
            </div>

            <div className="rounded-xl overflow-hidden border border-zinc-800 bg-black aspect-video">
              <video
                src={result.downloadUrl}
                controls
                playsInline
                className="w-full h-full object-contain"
              />
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400 font-mono-code">
              <span>{result.frames} frames</span>
              <span aria-hidden="true">·</span>
              <span>{result.durationSec.toFixed(1)}s</span>
              <span aria-hidden="true">·</span>
              <span>{(result.sizeBytes / (1024 * 1024)).toFixed(2)} MB</span>
              <span aria-hidden="true">·</span>
              <span>{result.hasAudio ? 'With Audio' : 'Silent'}</span>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5 sm:gap-3 pt-1">
              <a
                href={`${result.downloadUrl}?dl=1`}
                download={result.filename}
                className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 active:scale-[0.98] text-sm font-medium text-white transition-all whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                Download {result.filename}
              </a>
              <button
                type="button"
                onClick={onResetResult}
                className="min-h-[48px] py-2.5 px-4 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-sm font-medium text-zinc-200 transition-colors cursor-pointer whitespace-nowrap"
              >
                Export Another
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 py-3 border-y border-zinc-800/80 text-xs">
              <span className="text-zinc-300 font-medium">Output Resolution</span>
              <div className="grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 bg-black rounded-xl border border-zinc-800">
                {(['720p', '1080p'] as ExportPreset[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    disabled={exporting}
                    onClick={() => onPresetChange(p)}
                    className={`min-h-[44px] sm:min-h-0 px-3 py-1.5 rounded-lg text-xs transition-colors cursor-pointer whitespace-nowrap ${
                      preset === p
                        ? 'bg-zinc-800 text-zinc-100 font-medium'
                        : 'text-zinc-500 hover:text-zinc-300'
                    }`}
                  >
                    {p === '1080p' ? '1080p HD' : '720p Fast'}
                  </button>
                ))}
              </div>
            </div>

            <div className="text-xs text-zinc-400 flex items-center gap-2">
              <Film className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span>
                Exact sequential frames · Fixed 1s keyframes
                {showIntro ? ' · Intro' : ''}
                {showOutro ? ' · Outro' : ''}
              </span>
            </div>

            {exporting && (
              <div className="space-y-2 pt-2">
                <div className="h-2.5 w-full bg-zinc-900 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-rose-500 transition-[width] duration-150"
                    style={{ width: `${Math.round(Math.max(2, Math.min(100, progress * 100)))}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs text-zinc-400">
                  <span className="truncate pr-3">{statusText}</span>
                  <span className="font-mono-code text-zinc-200 shrink-0">{Math.round(progress * 100)}%</span>
                </div>
              </div>
            )}

            {errorText && (
              <div className="rounded-xl border border-rose-900/60 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-300">
                {errorText}
              </div>
            )}

            {!exporting ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => onStartExport(true)}
                  className="min-h-[48px] inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 active:scale-[0.98] text-sm font-medium text-white transition-all cursor-pointer whitespace-nowrap"
                >
                  <Volume2 className="w-4 h-4" />
                  Export With Audio
                </button>
                <button
                  type="button"
                  onClick={() => onStartExport(false)}
                  className="min-h-[48px] inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 active:scale-[0.98] text-sm font-medium text-zinc-100 transition-all cursor-pointer whitespace-nowrap"
                >
                  <VolumeX className="w-4 h-4" />
                  Export Silent MP4
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onCancelExport}
                className="w-full min-h-[48px] py-2.5 px-4 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-sm font-medium text-zinc-200 transition-colors cursor-pointer"
              >
                Cancel Export
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
