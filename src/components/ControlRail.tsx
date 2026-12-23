import React, { useState } from 'react';
import { ChevronDown, ChevronUp, RotateCcw, Upload } from 'lucide-react';
import { AsciiSettings, ColourMode, ExportPreset, PaletteKey } from '../types/studio';
import { ASCII_PALETTES, COLOUR_MODES } from '../utils/videoSpecs';

interface ControlRailProps {
  settings: AsciiSettings;
  onChange: (next: Partial<AsciiSettings>) => void;
  onReset: () => void;
  onUploadFile: (file: File) => void;
  fileName: string;
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  displayValue: string;
  onChange: (val: number) => void;
}

function SliderRow({ label, value, min, max, step, displayValue, onChange }: SliderRowProps) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-zinc-300 font-medium">{label}</span>
        <span className="font-mono-code text-rose-400">{displayValue}</span>
      </div>
      <div className="min-h-[38px] md:min-h-[26px] flex items-center">
        <input
          type="range"
          className="studio-range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(parseFloat(e.target.value))}
          aria-label={label}
        />
      </div>
    </div>
  );
}

export function ControlRail({
  settings,
  onChange,
  onReset,
  onUploadFile,
  fileName,
}: ControlRailProps) {
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [slidersExpanded, setSlidersExpanded] = useState(true);

  return (
    <aside className="bg-zinc-950/90 border border-zinc-800/80 rounded-2xl p-4 sm:p-6 flex flex-col gap-5 sm:gap-6">
      <div className="flex items-start justify-between gap-3 pb-4 border-b border-zinc-800/70">
        <div className="min-w-0">
          <h2 className="font-display text-2xl font-medium text-zinc-100 leading-tight">
            Grade &amp; Render
          </h2>
          <p className="text-xs text-zinc-400 mt-1 truncate" title={fileName}>
            Source: {fileName}
          </p>
        </div>
        <button
          type="button"
          onClick={onReset}
          title="Reset controls to default"
          className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-100 active:scale-[0.98] transition-all min-h-[44px] sm:min-h-0 px-3 sm:px-2.5 sm:py-1.5 rounded-xl sm:rounded-lg hover:bg-zinc-900 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Reset
        </button>
      </div>

      {/* Upload Video */}
      <div>
        <input
          ref={fileInputRef}
          type="file"
          accept="video/mp4,video/webm,video/quicktime,video/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onUploadFile(file);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="w-full min-h-[48px] sm:min-h-0 py-2.5 px-4 rounded-xl border border-zinc-700/80 bg-zinc-900/70 hover:bg-zinc-800/90 active:scale-[0.99] text-sm font-medium text-zinc-100 inline-flex items-center justify-center gap-2 transition-all whitespace-nowrap cursor-pointer"
        >
          <Upload className="w-4 h-4 text-rose-400" />
          Replace Source Video
        </button>
      </div>

      {/* Colour Mode */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-zinc-300">Colour Mode</span>
          <span className="text-xs text-zinc-500">
            {COLOUR_MODES.find((m) => m.id === settings.colourMode)?.label}
          </span>
        </div>
        <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
          {COLOUR_MODES.map((mode) => {
            const active = settings.colourMode === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                onClick={() => onChange({ colourMode: mode.id as ColourMode })}
                title={mode.note}
                className={`group flex flex-col items-center justify-center gap-1.5 min-h-[60px] sm:min-h-0 py-2 px-1 rounded-xl border transition-all cursor-pointer active:scale-[0.96] ${
                  active
                    ? 'border-rose-500/80 bg-zinc-900 text-zinc-100'
                    : 'border-zinc-800/80 bg-black/40 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                }`}
              >
                <span
                  className="w-5 h-5 rounded-full border border-white/20 transition-transform group-hover:scale-110 shrink-0"
                  style={{ background: mode.swatch }}
                />
                <span className="text-[11px] font-medium whitespace-nowrap max-w-full truncate">
                  {mode.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Character Palette */}
      <div className="space-y-2">
        <label htmlFor="palette-select" className="text-xs font-medium text-zinc-300 block">
          Character Palette
        </label>
        <select
          id="palette-select"
          value={settings.paletteKey}
          onChange={(e) => onChange({ paletteKey: e.target.value as PaletteKey })}
          className="w-full min-h-[46px] sm:min-h-0 rounded-xl bg-black border border-zinc-800 text-sm text-zinc-100 px-3 py-2.5 focus:outline-none focus:border-rose-500/80 cursor-pointer"
        >
          {(Object.keys(ASCII_PALETTES) as PaletteKey[]).map((key) => (
            <option key={key} value={key} className="bg-zinc-950 text-zinc-100">
              {ASCII_PALETTES[key].label}
            </option>
          ))}
        </select>
        <p className="font-mono-code text-[11px] text-zinc-500 truncate">
          {ASCII_PALETTES[settings.paletteKey].chars.slice(0, 28)}
        </p>
      </div>

      {/* Collapsible toggle on mobile / tablet for fine sliders */}
      <button
        type="button"
        onClick={() => setSlidersExpanded((v) => !v)}
        className="xl:hidden flex items-center justify-between w-full min-h-[44px] px-1 pt-3 border-t border-zinc-800/70 text-xs font-medium text-zinc-200 cursor-pointer"
        aria-expanded={slidersExpanded}
      >
        <span>Fine Tuning Sliders</span>
        {slidersExpanded ? (
          <ChevronUp className="w-4 h-4 text-zinc-400" />
        ) : (
          <ChevronDown className="w-4 h-4 text-zinc-400" />
        )}
      </button>

      {/* Sliders */}
      <div
        className={`${
          slidersExpanded ? 'block' : 'hidden xl:block'
        } space-y-2.5 sm:space-y-3 pt-1 xl:pt-2 xl:border-t xl:border-zinc-800/70`}
      >
        <SliderRow
          label="ASCII Resolution"
          value={settings.columns}
          min={64}
          max={184}
          step={4}
          displayValue={`${settings.columns} cols`}
          onChange={(v) => onChange({ columns: v })}
        />
        <SliderRow
          label="Character Density"
          value={settings.density}
          min={0.65}
          max={1.4}
          step={0.05}
          displayValue={settings.density.toFixed(2)}
          onChange={(v) => onChange({ density: v })}
        />
        <SliderRow
          label="Brightness"
          value={settings.brightness}
          min={-0.3}
          max={0.3}
          step={0.02}
          displayValue={`${settings.brightness >= 0 ? '+' : ''}${settings.brightness.toFixed(2)}`}
          onChange={(v) => onChange({ brightness: v })}
        />
        <SliderRow
          label="Contrast"
          value={settings.contrast}
          min={0.75}
          max={2.2}
          step={0.05}
          displayValue={settings.contrast.toFixed(2)}
          onChange={(v) => onChange({ contrast: v })}
        />
        <SliderRow
          label="Colour Intensity"
          value={settings.colourIntensity}
          min={0}
          max={2}
          step={0.05}
          displayValue={settings.colourIntensity.toFixed(2)}
          onChange={(v) => onChange({ colourIntensity: v })}
        />
        <SliderRow
          label="Subtle Glow"
          value={settings.glowStrength}
          min={0}
          max={1}
          step={0.05}
          displayValue={Math.round(settings.glowStrength * 100) + '%'}
          onChange={(v) => onChange({ glowStrength: v })}
        />
        <SliderRow
          label="Temporal Smoothing"
          value={settings.temporalSmoothing}
          min={0}
          max={0.8}
          step={0.04}
          displayValue={Math.round(settings.temporalSmoothing * 100) + '%'}
          onChange={(v) => onChange({ temporalSmoothing: v })}
        />
        <SliderRow
          label="Eyelash &amp; Iris Sharpness"
          value={settings.edgeBoost}
          min={0}
          max={0.7}
          step={0.02}
          displayValue={Math.round(settings.edgeBoost * 100) + '%'}
          onChange={(v) => onChange({ edgeBoost: v })}
        />
      </div>

      {/* Cinema & Export options */}
      <div className="space-y-2 pt-4 border-t border-zinc-800/70">
        <div className="flex items-center justify-between gap-3 text-xs pb-1">
          <span className="text-zinc-300 font-medium">Export Resolution</span>
          <div className="flex items-center gap-1 p-1 bg-black rounded-xl border border-zinc-800">
            {(['720p', '1080p'] as ExportPreset[]).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onChange({ exportPreset: preset })}
                className={`min-h-[36px] sm:min-h-0 px-3 sm:px-2.5 py-1 text-xs rounded-lg sm:rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  settings.exportPreset === preset
                    ? 'bg-zinc-800 text-zinc-100 font-medium'
                    : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        <label className="flex items-center justify-between text-xs text-zinc-300 cursor-pointer min-h-[44px] sm:min-h-[34px]">
          <span>Include Romantic Intro</span>
          <input
            type="checkbox"
            checked={settings.showIntro}
            onChange={(e) => onChange({ showIntro: e.target.checked })}
            className="w-5 h-5 sm:w-4 sm:h-4 accent-rose-500 rounded cursor-pointer"
          />
        </label>

        <label className="flex items-center justify-between text-xs text-zinc-300 cursor-pointer min-h-[44px] sm:min-h-[34px]">
          <span>Include Romantic Outro</span>
          <input
            type="checkbox"
            checked={settings.showOutro}
            onChange={(e) => onChange({ showOutro: e.target.checked })}
            className="w-5 h-5 sm:w-4 sm:h-4 accent-rose-500 rounded cursor-pointer"
          />
        </label>
      </div>
    </aside>
  );
}
