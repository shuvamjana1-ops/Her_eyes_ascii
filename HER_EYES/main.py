"""HER EYES — Desktop ASCII Eye Video Transformation Studio (Tkinter)."""

from __future__ import annotations

import threading
import time
import tkinter as tk
from pathlib import Path
from tkinter import filedialog, messagebox, ttk

import cv2
from PIL import Image, ImageTk

from animation import play_video_pygame
from ascii_engine import AsciiEngine
from colour_engine import ColourEngine
from config import (
    ASCII_PALETTES,
    COLOUR_MODES,
    DEFAULT_INPUT_VIDEO,
    DEFAULT_OUTPUT_SILENT,
    DEFAULT_OUTPUT_VIDEO,
    EXPORT_RESOLUTIONS,
    RenderSettings,
)
from renderer import AsciiRenderer
from video_exporter import VideoExporter
from video_processor import VideoProcessor


class HerEyesApp(tk.Tk):
    """Lightweight dark-mode desktop studio for transforming eye videos into colourful ASCII art."""

    def __init__(self) -> None:
        super().__init__()
        self.title("Her Eyes — Colourful ASCII Video Studio")
        self.configure(bg="#060606")
        self.geometry("1260x760")
        self.minsize(1024, 640)

        self.settings = RenderSettings()
        self.processor: VideoProcessor | None = None
        self.engine = AsciiEngine()
        self.renderer = AsciiRenderer()
        self.exporter = VideoExporter()

        self.playing = False
        self.show_original = False
        self.frame_index = 0
        self.last_photo: ImageTk.PhotoImage | None = None
        self.cap: cv2.VideoCapture | None = None
        self.export_thread: threading.Thread | None = None
        self.cancel_export = False

        self._build_ui()
        if DEFAULT_INPUT_VIDEO.exists():
            self.load_video(DEFAULT_INPUT_VIDEO)

        self.protocol("WM_DELETE_WINDOW", self._on_close)

    def _build_ui(self) -> None:
        style = ttk.Style(self)
        style.theme_use("clam")
        style.configure("TProgressbar", troughcolor="#141414", background="#ec4899", thickness=8)

        # Left preview stage (pure black)
        self.stage_frame = tk.Frame(self, bg="#000000")
        self.stage_frame.pack(side=tk.LEFT, fill=tk.BOTH, expand=True, padx=(16, 8), pady=16)

        self.canvas_label = tk.Label(self.stage_frame, bg="#000000", text="Upload or load a video to begin.", fg="#71717a", font=("Consolas", 13))
        self.canvas_label.pack(fill=tk.BOTH, expand=True)

        transport = tk.Frame(self.stage_frame, bg="#0b0b0c", pady=10, padx=12)
        transport.pack(fill=tk.X)

        self.play_btn = self._btn(transport, "Play", self.toggle_play)
        self.play_btn.pack(side=tk.LEFT, padx=(0, 8))
        self._btn(transport, "Replay", self.replay).pack(side=tk.LEFT, padx=(0, 8))
        self.preview_mode_btn = self._btn(transport, "View Original", self.toggle_original_preview)
        self.preview_mode_btn.pack(side=tk.LEFT, padx=(0, 8))

        self.meta_var = tk.StringVar(value="No video loaded")
        tk.Label(transport, textvariable=self.meta_var, bg="#0b0b0c", fg="#a1a1aa", font=("Consolas", 9)).pack(side=tk.RIGHT)

        # Right control rail
        controls = tk.Frame(self, bg="#0c0c0e", width=330, padx=16, pady=16)
        controls.pack(side=tk.RIGHT, fill=tk.Y, padx=(8, 16), pady=16)
        controls.pack_propagate(False)

        tk.Label(controls, text="Her Eyes Studio", bg="#0c0c0e", fg="#fafafa", font=("Georgia", 18)).pack(anchor="w")
        tk.Label(controls, text="Original-frame ASCII transformation", bg="#0c0c0e", fg="#a1a1aa", font=("Segoe UI", 9)).pack(anchor="w", pady=(2, 14))

        self._btn(controls, "Upload / Select Video", self.choose_video, accent=True).pack(fill=tk.X, pady=(0, 12))

        self.colour_mode_var = tk.StringVar(value=self.settings.colour_mode)
        self._dropdown(controls, "Colour Mode", self.colour_mode_var, list(COLOUR_MODES), self._sync_settings)

        self.palette_var = tk.StringVar(value=self.settings.palette_name)
        self._dropdown(controls, "Character Palette", self.palette_var, list(ASCII_PALETTES.keys()), self._sync_settings)

        self.export_res_var = tk.StringVar(value=self.settings.export_preset)
        self._dropdown(controls, "Export Resolution", self.export_res_var, list(EXPORT_RESOLUTIONS.keys()), self._sync_settings)

        self.cols_var = self._slider(controls, "ASCII Resolution (cols)", 64, 200, self.settings.columns, 4)
        self.density_var = self._slider(controls, "Character Density", 0.6, 1.4, self.settings.density, 0.05)
        self.bright_var = self._slider(controls, "Brightness", -0.35, 0.35, self.settings.brightness, 0.02)
        self.contrast_var = self._slider(controls, "Contrast", 0.7, 2.2, self.settings.contrast, 0.05)
        self.intensity_var = self._slider(controls, "Colour Intensity", 0.0, 2.0, self.settings.colour_intensity, 0.05)
        self.glow_var = self._slider(controls, "Subtle Glow", 0.0, 1.0, self.settings.glow_strength, 0.05)

        self.intro_var = tk.BooleanVar(value=True)
        self.outro_var = tk.BooleanVar(value=True)
        self.low_res_var = tk.BooleanVar(value=False)

        tk.Checkbutton(controls, text="Romantic Intro & Fade", variable=self.intro_var, command=self._sync_settings, bg="#0c0c0e", fg="#d4d4d8", selectcolor="#18181b", activebackground="#0c0c0e").pack(anchor="w", pady=(6, 0))
        tk.Checkbutton(controls, text="Romantic Outro Card", variable=self.outro_var, command=self._sync_settings, bg="#0c0c0e", fg="#d4d4d8", selectcolor="#18181b", activebackground="#0c0c0e").pack(anchor="w")
        tk.Checkbutton(controls, text="Low-Res Fast Preview", variable=self.low_res_var, command=self._sync_settings, bg="#0c0c0e", fg="#d4d4d8", selectcolor="#18181b", activebackground="#0c0c0e").pack(anchor="w", pady=(0, 10))

        self.progress = ttk.Progressbar(controls, mode="determinate", maximum=100)
        self.progress.pack(fill=tk.X, pady=(4, 4))
        self.status_var = tk.StringVar(value="Ready.")
        tk.Label(controls, textvariable=self.status_var, bg="#0c0c0e", fg="#a1a1aa", font=("Segoe UI", 8), anchor="w").pack(fill=tk.X, pady=(0, 10))

        self._btn(controls, "Export MP4 (With Audio)", lambda: self.start_export(include_audio=True), accent=True).pack(fill=tk.X, pady=(0, 6))
        self._btn(controls, "Export MP4 (Silent)", lambda: self.start_export(include_audio=False)).pack(fill=tk.X, pady=(0, 6))
        self._btn(controls, "Open Last Export (Pygame)", self.open_pygame_preview).pack(fill=tk.X)

    def _btn(self, parent: tk.Widget, text: str, command, accent: bool = False) -> tk.Button:
        return tk.Button(
            parent,
            text=text,
            command=command,
            bg="#ec4899" if accent else "#18181b",
            fg="#ffffff" if accent else "#e4e4e7",
            activebackground="#db2777" if accent else "#27272a",
            activeforeground="#ffffff",
            relief=tk.FLAT,
            padx=12,
            pady=7,
            cursor="hand2",
            font=("Segoe UI", 9, "bold" if accent else "normal"),
        )

    def _dropdown(self, parent: tk.Widget, label: str, var: tk.StringVar, values: list[str], cb) -> None:
        tk.Label(parent, text=label, bg="#0c0c0e", fg="#a1a1aa", font=("Segoe UI", 8)).pack(anchor="w", pady=(4, 1))
        menu = ttk.Combobox(parent, textvariable=var, values=values, state="readonly")
        menu.pack(fill=tk.X, pady=(0, 4))
        menu.bind("<<ComboboxSelected>>", lambda _: cb())

    def _slider(self, parent: tk.Widget, label: str, mn: float, mx: float, val: float, step: float) -> tk.DoubleVar:
        var = tk.DoubleVar(value=val)
        row = tk.Frame(parent, bg="#0c0c0e")
        row.pack(fill=tk.X, pady=(2, 0))
        tk.Label(row, text=label, bg="#0c0c0e", fg="#d4d4d8", font=("Segoe UI", 8)).pack(side=tk.LEFT)
        val_lbl = tk.Label(row, text=f"{val:.2f}" if step < 1 else f"{int(val)}", bg="#0c0c0e", fg="#ec4899", font=("Consolas", 8))
        val_lbl.pack(side=tk.RIGHT)

        def on_change(v: str) -> None:
            fv = float(v)
            val_lbl.config(text=f"{fv:.2f}" if step < 1 else f"{int(fv)}")
            self._sync_settings()

        scale = tk.Scale(
            parent,
            from_=mn,
            to=mx,
            resolution=step,
            orient=tk.HORIZONTAL,
            variable=var,
            showvalue=False,
            bg="#0c0c0e",
            troughcolor="#1f1f23",
            highlightthickness=0,
            activebackground="#ec4899",
            command=on_change,
        )
        scale.pack(fill=tk.X)
        return var

    def _sync_settings(self) -> None:
        self.settings.colour_mode = self.colour_mode_var.get()
        self.settings.palette_name = self.palette_var.get()
        self.settings.export_preset = self.export_res_var.get()
        self.settings.columns = int(self.cols_var.get())
        self.settings.density = float(self.density_var.get())
        self.settings.brightness = float(self.bright_var.get())
        self.settings.contrast = float(self.contrast_var.get())
        self.settings.colour_intensity = float(self.intensity_var.get())
        self.settings.glow_strength = float(self.glow_var.get())
        self.settings.show_intro = bool(self.intro_var.get())
        self.settings.show_outro = bool(self.outro_var.get())
        self.settings.low_res_preview = bool(self.low_res_var.get())
        if not self.playing and self.processor:
            self._render_current_frame(seek=True)

    def choose_video(self) -> None:
        selected = filedialog.askopenfilename(
            title="Select original eye video",
            filetypes=[("Video files", "*.mp4 *.mov *.mkv *.avi *.webm")],
        )
        if selected:
            self.load_video(Path(selected))

    def load_video(self, path: Path) -> None:
        try:
            self.playing = False
            if self.cap is not None:
                self.cap.release()
            self.processor = VideoProcessor(path)
            self.cap = cv2.VideoCapture(str(path))
            self.frame_index = 0
            self.engine.reset_temporal_state()
            m = self.processor.metadata
            self.meta_var.set(f"{m.width}x{m.height} · {m.fps:.1f} fps · {m.frame_count} frames · {m.duration_s:.1f}s")
            self.status_var.set(f"Loaded {m.path.name}")
            self._render_current_frame(seek=True)
        except Exception as exc:
            messagebox.showerror("Load Error", str(exc))

    def toggle_play(self) -> None:
        if not self.processor:
            return
        self.playing = not self.playing
        self.play_btn.config(text="Pause" if self.playing else "Play")
        if self.playing:
            self._schedule_next_frame()

    def replay(self) -> None:
        if not self.processor or self.cap is None:
            return
        self.frame_index = 0
        self.cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
        self.engine.reset_temporal_state()
        self.playing = True
        self.play_btn.config(text="Pause")
        self._schedule_next_frame()

    def toggle_original_preview(self) -> None:
        self.show_original = not self.show_original
        self.preview_mode_btn.config(text="View ASCII" if self.show_original else "View Original")
        if not self.playing and self.processor:
            self._render_current_frame(seek=True)

    def _schedule_next_frame(self) -> None:
        if not self.playing or not self.processor or self.cap is None:
            return
        t0 = time.perf_counter()
        self._render_current_frame(seek=False)
        fps = self.processor.metadata.fps or 30.0
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        delay_ms = max(8, int((1000.0 / fps) - elapsed_ms))
        self.after(delay_ms, self._schedule_next_frame)

    def _render_current_frame(self, seek: bool) -> None:
        if not self.processor or self.cap is None:
            return
        if seek:
            self.cap.set(cv2.CAP_PROP_POS_FRAMES, self.frame_index)

        ok, frame_bgr = self.cap.read()
        if not ok:
            self.frame_index = 0
            self.cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
            self.engine.reset_temporal_state()
            ok, frame_bgr = self.cap.read()
            if not ok:
                return
        else:
            self.frame_index = int(self.cap.get(cv2.CAP_PROP_POS_FRAMES))

        frame_rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
        preview_w = max(480, min(960, self.canvas_label.winfo_width() or 860))
        preview_h = max(260, min(620, self.canvas_label.winfo_height() or 520))

        if self.show_original:
            ar = self.processor.metadata.aspect_ratio
            dw = preview_w
            dh = int(round(dw / ar))
            if dh > preview_h:
                dh = preview_h
                dw = int(round(dh * ar))
            display = cv2.resize(frame_rgb, (dw, dh), interpolation=cv2.INTER_AREA)
        else:
            cols, rows = self.processor.compute_grid_size(
                self.settings.columns,
                self.settings.char_aspect_ratio,
                self.settings.low_res_preview,
            )
            small = cv2.resize(frame_rgb, (cols, rows), interpolation=cv2.INTER_AREA)
            ts = self.frame_index / max(1.0, self.processor.metadata.fps)
            af = self.engine.convert(small, self.settings)
            col = ColourEngine.apply(af.source_rgb, af.luminance, ts, self.settings)
            display = self.renderer.render(af, col, (preview_w, preview_h), self.settings)

        img = Image.fromarray(display)
        photo = ImageTk.PhotoImage(image=img)
        self.last_photo = photo
        self.canvas_label.config(image=photo, text="")

    def start_export(self, include_audio: bool) -> None:
        if not self.processor:
            messagebox.showinfo("No Video", "Load a video first.")
            return
        if self.export_thread and self.export_thread.is_alive():
            return

        out_path = DEFAULT_OUTPUT_VIDEO if include_audio else DEFAULT_OUTPUT_SILENT
        self.playing = False
        self.play_btn.config(text="Play")
        self.progress["value"] = 0
        self.status_var.set("Starting export...")

        def worker() -> None:
            try:
                saved = self.exporter.export(
                    source_video=self.processor.path,
                    output_path=out_path,
                    settings=self.settings,
                    include_audio=include_audio,
                    progress_cb=lambda p, msg: self.after(0, self._update_progress, p, msg),
                    cancel_check=lambda: self.cancel_export,
                )
                self.after(0, lambda: messagebox.showinfo("Export Complete", f"Saved video to:\n{saved}"))
            except Exception as exc:
                self.after(0, lambda: messagebox.showerror("Export Failed", str(exc)))
                self.after(0, lambda: self.status_var.set("Export failed."))

        self.export_thread = threading.Thread(target=worker, daemon=True)
        self.export_thread.start()

    def _update_progress(self, progress: float, message: str) -> None:
        self.progress["value"] = max(0, min(100, progress * 100))
        self.status_var.set(message)

    def open_pygame_preview(self) -> None:
        target = DEFAULT_OUTPUT_VIDEO if DEFAULT_OUTPUT_VIDEO.exists() else DEFAULT_OUTPUT_SILENT
        if not target.exists():
            messagebox.showinfo("No Export Yet", "Export an MP4 first to preview it in Pygame.")
            return
        threading.Thread(target=play_video_pygame, args=(target,), daemon=True).start()

    def _on_close(self) -> None:
        self.cancel_export = True
        self.playing = False
        if self.cap is not None:
            self.cap.release()
        self.destroy()


if __name__ == "__main__":
    app = HerEyesApp()
    app.mainloop()
