import React from 'react';
import { Film, Volume2, VolumeX, X } from 'lucide-react';
import { ExportPreset } from '../types/studio';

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
  onStartExport: (includeAudio: boolean) => void;
  onCancelExport: () => void;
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
  onStartExport,
  onCancelExport,
}: ExportModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-dialog-title"
    >
      <div className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-zinc-950 p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4 mb-5">
          <div>
            <h3 id="export-dialog-title" className="font-display text-2xl font-medium text-zinc-100">
              Export ASCII Eye Video
            </h3>
            <p className="text-xs text-zinc-400 mt-1">
              Encodes H.264 MP4 (yuv420p, 30 fps) ready for Android phones &amp; Instagram.
            </p>
          </div>
          <button
            type="button"
            onClick={exporting ? onCancelExport : onClose}
            aria-label="Close export modal"
            className="p-2 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-4">
          <div className="flex items-center justify-between py-3 border-y border-zinc-800/80 text-xs">
            <span className="text-zinc-300 font-medium">Output Resolution</span>
            <div className="flex items-center gap-1 p-0.5 bg-black rounded-lg border border-zinc-800">
              {(['720p', '1080p'] as ExportPreset[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  disabled={exporting}
                  onClick={() => onPresetChange(p)}
                  className={`px-3 py-1 rounded-md transition-colors cursor-pointer ${
                    preset === p
                      ? 'bg-zinc-800 text-zinc-100 font-medium'
                      : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  {p === '1080p' ? '1080p (1920×1080)' : '720p (1280×720)'}
                </button>
              ))}
            </div>
          </div>

          <div className="text-xs text-zinc-400 flex items-center gap-2">
            <Film className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            <span>
              Original aspect ratio preserved on pure black
              {showIntro ? ' · Intro included' : ''}
              {showOutro ? ' · Outro included' : ''}
            </span>
          </div>

          {exporting && (
            <div className="space-y-2 pt-2">
              <div className="h-2 w-full bg-zinc-900 rounded-full overflow-hidden">
                <div
                  className="h-full bg-rose-500 transition-[width] duration-150"
                  style={{ width: `${Math.round(Math.max(2, Math.min(100, progress * 100)))}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>{statusText}</span>
                <span className="font-mono-code text-zinc-200">{Math.round(progress * 100)}%</span>
              </div>
            </div>
          )}

          {errorText && (
            <div className="rounded-xl border border-rose-900/60 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-300">
              {errorText}
            </div>
          )}

          {!exporting ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                onClick={() => onStartExport(true)}
                className="inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-sm font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
              >
                <Volume2 className="w-4 h-4" />
                Export With Audio
              </button>
              <button
                type="button"
                onClick={() => onStartExport(false)}
                className="inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-sm font-medium text-zinc-100 transition-colors cursor-pointer whitespace-nowrap"
              >
                <VolumeX className="w-4 h-4" />
                Export Silent MP4
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onCancelExport}
              className="w-full py-2.5 px-4 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-sm font-medium text-zinc-200 transition-colors cursor-pointer"
            >
              Cancel Export
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
