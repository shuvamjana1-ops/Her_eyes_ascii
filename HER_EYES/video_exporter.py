"""FFmpeg H.264 MP4 exporter optimized for Android phones and Instagram."""

from __future__ import annotations

import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Callable

from animation import apply_fade, generate_intro_frames, generate_outro_frames
from ascii_engine import AsciiEngine
from colour_engine import ColourEngine
from config import EXPORT_RESOLUTIONS, RenderSettings
from renderer import AsciiRenderer
from video_processor import VideoProcessor

ProgressCallback = Callable[[float, str], None]


class VideoExporter:
    """Exports the transformed colourful ASCII video as H.264 MP4."""

    @staticmethod
    def find_ffmpeg() -> str | None:
        return shutil.which("ffmpeg")

    def export(
        self,
        source_video: str | Path,
        output_path: str | Path,
        settings: RenderSettings,
        include_audio: bool | None = None,
        progress_cb: ProgressCallback | None = None,
        cancel_check: Callable[[], bool] | None = None,
    ) -> Path:
        """Render every untouched video frame into an H.264 MP4 file."""
        ffmpeg = self.find_ffmpeg()
        if not ffmpeg:
            raise RuntimeError(
                "FFmpeg was not found on PATH. Install FFmpeg on Windows and restart your terminal."
            )

        out_path = Path(output_path).expanduser().resolve()
        out_path.parent.mkdir(parents=True, exist_ok=True)
        use_audio = settings.include_audio if include_audio is None else include_audio

        processor = VideoProcessor(source_video)
        meta = processor.metadata
        output_size = EXPORT_RESOLUTIONS.get(settings.export_preset, EXPORT_RESOLUTIONS["1080p"])
        out_w, out_h = output_size

        # Ensure even frame dimensions for strict H.264 yuv420p compatibility
        out_w -= out_w % 2
        out_h -= out_h % 2
        output_size = (out_w, out_h)

        grid_cols, grid_rows = processor.compute_grid_size(
            columns=settings.columns,
            char_aspect_ratio=settings.char_aspect_ratio,
            low_res_preview=False,
        )

        fps = meta.fps if meta.fps > 1 else 30.0
        intro_frames = int(round(settings.intro_duration_s * fps)) if settings.show_intro else 0
        outro_frames = int(round(settings.outro_duration_s * fps)) if settings.show_outro else 0
        total_steps = max(1, intro_frames + meta.frame_count + outro_frames)

        engine = AsciiEngine()
        renderer = AsciiRenderer()

        with tempfile.TemporaryDirectory(prefix="her_eyes_") as tmp_dir:
            silent_mp4 = Path(tmp_dir) / "video_only.mp4"
            cmd = [
                ffmpeg,
                "-y",
                "-f", "rawvideo",
                "-vcodec", "rawvideo",
                "-pix_fmt", "rgb24",
                "-s", f"{out_w}x{out_h}",
                "-r", f"{fps:.6f}",
                "-i", "-",
                "-c:v", "libx264",
                "-profile:v", "high",
                "-level", "4.1",
                "-preset", "medium",
                "-crf", "18",
                "-g", str(max(1, int(round(fps)))),
                "-keyint_min", str(max(1, int(round(fps)))),
                "-sc_threshold", "0",
                "-bf", "2",
                "-vsync", "cfr",
                "-pix_fmt", "yuv420p",
                "-color_range", "tv",
                "-colorspace", "bt709",
                "-color_primaries", "bt709",
                "-color_trc", "bt709",
                "-movflags", "+faststart",
                str(silent_mp4),
            ]

            proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
            assert proc.stdin is not None
            written = 0

            try:
                if settings.show_intro:
                    for frame in generate_intro_frames(output_size, fps, settings.intro_duration_s):
                        if cancel_check and cancel_check():
                            raise RuntimeError("Export cancelled by user.")
                        proc.stdin.write(frame.tobytes())
                        written += 1
                        if progress_cb and written % 4 == 0:
                            progress_cb(written / total_steps, "Rendering romantic intro...")

                fade_frames = max(1, int(round(0.65 * fps)))
                for idx, ts_s, frame_rgb in processor.iter_frames_rgb(target_size=(grid_cols, grid_rows)):
                    if cancel_check and cancel_check():
                        raise RuntimeError("Export cancelled by user.")

                    ascii_frame = engine.convert(frame_rgb, settings)
                    colours = ColourEngine.apply(ascii_frame.source_rgb, ascii_frame.luminance, ts_s, settings)
                    rendered = renderer.render(ascii_frame, colours, output_size, settings)

                    if settings.show_intro and idx < fade_frames:
                        rendered = apply_fade(rendered, idx / fade_frames)
                    elif settings.show_outro and idx >= meta.frame_count - fade_frames:
                        rem = max(0, meta.frame_count - 1 - idx)
                        rendered = apply_fade(rendered, rem / fade_frames)

                    proc.stdin.write(rendered.tobytes())
                    written += 1
                    if progress_cb and (written % 3 == 0 or idx == meta.frame_count - 1):
                        progress_cb(
                            written / total_steps,
                            f"Rendering eye frame {idx + 1} / {meta.frame_count}",
                        )

                if settings.show_outro:
                    for frame in generate_outro_frames(output_size, fps, settings.outro_duration_s):
                        if cancel_check and cancel_check():
                            raise RuntimeError("Export cancelled by user.")
                        proc.stdin.write(frame.tobytes())
                        written += 1
                        if progress_cb and written % 4 == 0:
                            progress_cb(written / total_steps, "Rendering romantic outro...")

                proc.stdin.close()
                stderr_out = proc.stderr.read().decode("utf-8", errors="ignore") if proc.stderr else ""
                ret = proc.wait()
                if ret != 0:
                    raise RuntimeError(f"FFmpeg encoding failed (exit {ret}): {stderr_out[-400:]}")
            except Exception:
                proc.kill()
                proc.wait()
                raise

            if use_audio:
                if progress_cb:
                    progress_cb(0.96, "Muxing original audio stream...")
                total_dur = written / fps
                delay_ms = int(round(settings.intro_duration_s * 1000)) if settings.show_intro else 0
                af_parts = ["aresample=async=1:first_pts=0"]
                if delay_ms > 0:
                    af_parts.append(f"adelay={delay_ms}|{delay_ms}")
                af_parts.append(f"apad=whole_dur={total_dur:.3f}")

                mux_cmd = [
                    ffmpeg,
                    "-y",
                    "-i", str(silent_mp4),
                    "-i", str(processor.path),
                    "-map", "0:v:0",
                    "-map", "1:a:0?",
                    "-c:v", "copy",
                    "-af", ",".join(af_parts),
                    "-c:a", "aac",
                    "-b:a", "160k",
                    "-ar", "48000",
                    "-ac", "2",
                    "-t", f"{total_dur:.3f}",
                    "-movflags", "+faststart",
                    str(out_path),
                ]

                mux_res = subprocess.run(mux_cmd, capture_output=True, text=True)
                if mux_res.returncode != 0:
                    shutil.copy2(silent_mp4, out_path)
            else:
                shutil.copy2(silent_mp4, out_path)

        if progress_cb:
            progress_cb(1.0, f"Saved {out_path.name}")
        return out_path
