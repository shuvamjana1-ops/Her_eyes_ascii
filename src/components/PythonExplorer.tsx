import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, FileCode2, Terminal } from 'lucide-react';
import { PythonProjectFile } from '../types/studio';
import { downloadPythonProjectZip } from '../utils/asciiEngine';

const WINDOWS_COMMANDS = `python --version
python -m venv .venv
.venv\\Scripts\\activate
python -m pip install --upgrade pip
pip install -r requirements.txt
winget install Gyan.FFmpeg
ffmpeg -version
python main.py`;

export function PythonExplorer() {
  const [files, setFiles] = useState<PythonProjectFile[]>([]);
  const [selectedName, setSelectedName] = useState<string>('main.py');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [zipping, setZipping] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/python-project')
      .then((res) => {
        if (!res.ok) throw new Error('Unable to load HER_EYES source files.');
        return res.json();
      })
      .then((data) => {
        if (!active) return;
        setFiles(data.files ?? []);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Load failed');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const selectedFile = files.find((f) => f.name === selectedName) ?? files[0] ?? null;

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // clipboard unavailable in restricted iframe
    }
  };

  const handleDownloadZip = async () => {
    if (!files.length || zipping) return;
    setZipping(true);
    try {
      await downloadPythonProjectZip(files, true);
    } finally {
      setZipping(false);
    }
  };

  return (
    <section id="python-code" className="py-12 sm:py-20 border-t border-zinc-900 scroll-mt-16">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-5 sm:gap-6 mb-7 sm:mb-10">
        <div className="max-w-2xl">
          <p className="text-xs text-rose-400 font-medium mb-2">Desktop Python Application</p>
          <h2 className="font-display text-2xl sm:text-4xl font-medium text-zinc-100 leading-tight text-balance">
            Complete HER_EYES Python Source Code
          </h2>
          <p className="text-sm text-zinc-400 mt-2.5 sm:mt-3 leading-relaxed">
            Built with Python 3.11+, OpenCV, NumPy, Pillow, Pygame, Tkinter, and FFmpeg. Includes
            your untouched original video placed inside{' '}
            <span className="font-mono-code text-zinc-200 break-all">
              HER_EYES/input/original_eye_video.mp4
            </span>.
          </p>
        </div>

        <button
          type="button"
          onClick={handleDownloadZip}
          disabled={loading || zipping || files.length === 0}
          className="w-full md:w-auto min-h-[48px] sm:min-h-0 inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 active:scale-[0.98] disabled:bg-zinc-800 disabled:text-zinc-500 text-sm font-medium text-white transition-all whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-4 h-4" />
          {zipping ? 'Packaging ZIP...' : 'Download HER_EYES.zip'}
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-900/60 bg-rose-950/20 px-4 py-3 text-sm text-rose-300 mb-6">
          {error}
        </div>
      )}

      {/* Windows setup strip */}
      <div className="rounded-2xl border border-zinc-800/80 bg-zinc-950/70 p-4 sm:p-6 mb-6 sm:mb-8">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div className="inline-flex items-center gap-2 text-xs sm:text-sm font-medium text-zinc-200 min-w-0 truncate">
            <Terminal className="w-4 h-4 text-rose-400 shrink-0" />
            <span className="truncate">Windows PowerShell Quick Start</span>
          </div>
          <button
            type="button"
            onClick={() => handleCopy(WINDOWS_COMMANDS, 'windows-cmd')}
            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-100 min-h-[40px] sm:min-h-0 px-2.5 py-1 rounded-lg hover:bg-zinc-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedKey === 'windows-cmd' ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                Copied
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                Copy
              </>
            )}
          </button>
        </div>
        <pre className="font-mono-code text-[11px] sm:text-xs text-zinc-300 overflow-x-auto leading-6 studio-scroll">
          {WINDOWS_COMMANDS}
        </pre>
      </div>

      {/* File browser + code viewer */}
      <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] border border-zinc-800/80 rounded-2xl overflow-hidden bg-zinc-950">
        <div className="border-b lg:border-b-0 lg:border-r border-zinc-800/80 p-2.5 sm:p-3 flex lg:flex-col gap-1.5 lg:gap-1 overflow-x-auto overscroll-x-contain studio-scroll">
          {loading ? (
            <div className="text-xs text-zinc-500 p-3">Loading project files...</div>
          ) : (
            files.map((file) => {
              const active = selectedFile?.name === file.name;
              return (
                <button
                  key={file.name}
                  type="button"
                  onClick={() => setSelectedName(file.name)}
                  className={`flex items-center justify-between gap-2 min-h-[44px] lg:min-h-0 px-3 py-2 rounded-xl lg:rounded-lg text-left text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-zinc-800/90 text-zinc-100 font-medium'
                      : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900/70'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 font-mono-code">
                    <FileCode2 className={`w-3.5 h-3.5 ${active ? 'text-rose-400' : 'text-zinc-600'}`} />
                    {file.name}
                  </span>
                  <span className="text-[11px] text-zinc-500 hidden lg:inline font-mono-code">
                    {(file.size / 1024).toFixed(1)}K
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex flex-col min-w-0">
          <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-2.5 sm:py-3 border-b border-zinc-800/80 bg-black/50">
            <span className="font-mono-code text-xs text-zinc-300 truncate">
              {selectedFile ? selectedFile.path : 'HER_EYES/main.py'}
            </span>
            {selectedFile && (
              <button
                type="button"
                onClick={() => handleCopy(selectedFile.content, selectedFile.name)}
                className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-100 min-h-[40px] sm:min-h-0 px-2.5 py-1 rounded-lg hover:bg-zinc-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedKey === selectedFile.name ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy file
                  </>
                )}
              </button>
            )}
          </div>
          <pre className="p-4 sm:p-5 font-mono-code text-[11px] sm:text-xs text-zinc-300 leading-5 sm:leading-6 overflow-auto max-h-[380px] lg:max-h-[520px] studio-scroll bg-black/40">
            <code>{selectedFile?.content ?? ''}</code>
          </pre>
        </div>
      </div>
    </section>
  );
}
