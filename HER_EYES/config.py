"""Configuration constants, palettes, presets, and copy for HER EYES."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
INPUT_DIR = BASE_DIR / "input"
OUTPUT_DIR = BASE_DIR / "output"
ASSETS_DIR = BASE_DIR / "assets"

DEFAULT_INPUT_VIDEO = INPUT_DIR / "original_eye_video.mp4"
DEFAULT_OUTPUT_VIDEO = OUTPUT_DIR / "her_eyes_ascii.mp4"
DEFAULT_OUTPUT_SILENT = OUTPUT_DIR / "her_eyes_ascii_silent.mp4"

# Verified source metadata for VID-20261014-WA0008_1.mp4
VERIFIED_SOURCE_SPECS = {
    "filename": "VID-20261014-WA0008_1.mp4",
    "width": 324,
    "height": 150,
    "aspect_ratio": 324 / 150,
    "fps": 30.0,
    "avg_fps": 4870000 / 162501,
    "frame_count": 487,
    "video_duration_s": 16.2501,
    "audio_codec": "aac",
    "audio_sample_rate": 48000,
    "audio_channels": 2,
    "size_bytes": 1_510_333,
}

# Luminance palettes ordered from darkest -> brightest (for pure black background)
ASCII_PALETTES: dict[str, str] = {
    "Classic Eye Detail": " .:-=+*B&8$W%#@",
    "Bold Signature": " .,-~:;=!*#$@W8",
    "Minimal Fine": " .·:;+*#%@",
    "Dense Cinema": " `.-':_,^=;><+!rc*/z?sLTv)J7(|Fi{C}fI31tlu[neoZ5Yxjya]2ESwqkP6h9d4VpOGbUAKXHm8RD#$Bg0MNWQ%&@",
}

# User-requested reference palette ordered bright->dark and reversed for dark canvas
REQUESTED_PALETTE_BRIGHT_TO_DARK = "@#%W$8&B*+=-:."

COLOUR_MODES: tuple[str, ...] = (
    "Original Colour",
    "Romantic Pink-Purple",
    "Rainbow Prism",
    "Midnight Cyan",
    "Warm Amber",
)

EXPORT_RESOLUTIONS: dict[str, tuple[int, int]] = {
    "720p": (1280, 720),
    "1080p": (1920, 1080),
}

# Monospace font fallbacks prioritized for Windows, macOS, and Linux
FONT_CANDIDATES: tuple[str, ...] = (
    "C:/Windows/Fonts/consola.ttf",
    "C:/Windows/Fonts/cour.ttf",
    "C:/Windows/Fonts/lucon.ttf",
    "/System/Library/Fonts/Menlo.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
)

SERIF_FONT_CANDIDATES: tuple[str, ...] = (
    "C:/Windows/Fonts/georgia.ttf",
    "C:/Windows/Fonts/times.ttf",
    "/System/Library/Fonts/Supplemental/Georgia.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf",
)

# Cinematic romantic intro & outro lines
INTRO_LINE = "Somewhere in this universe..."
OUTRO_LINES: tuple[str, ...] = (
    "Millions of stars, countless galaxies...",
    "Yet my favourite universe is in your eyes.",
)
FINAL_LINE = "Made with love, just for you. ♥"


@dataclass
class RenderSettings:
    """User-adjustable parameters shared across preview, rendering, and export."""

    columns: int = 128
    palette_name: str = "Classic Eye Detail"
    density: float = 1.0          # 0.6 to 1.4 character density multiplier
    brightness: float = 0.08      # -0.5 to 0.5 additive luminance shift
    contrast: float = 1.25        # 0.5 to 2.5 contrast multiplier
    gamma: float = 0.92           # 0.5 to 1.8 midtone gamma curve
    colour_intensity: float = 1.18  # 0.0 to 2.0 saturation/intensity multiplier
    colour_mode: str = "Original Colour"
    glow_strength: float = 0.42   # 0.0 to 1.0 subtle bloom intensity
    temporal_smoothing: float = 0.28  # 0.0 to 0.85 EMA anti-flicker factor
    char_aspect_ratio: float = 0.52   # width / height of a monospace glyph
    edge_boost: float = 0.22      # subtle eyelash & iris contour preservation
    show_intro: bool = True
    show_outro: bool = True
    intro_duration_s: float = 3.6
    outro_duration_s: float = 7.4
    include_audio: bool = True
    export_preset: str = "1080p"
    low_res_preview: bool = False
    background_rgb: tuple[int, int, int] = (0, 0, 0)
    custom_palette: str = field(default="")

    def active_palette(self) -> str:
        """Return ordered dark->bright palette string."""
        if self.custom_palette.strip():
            return self.custom_palette
        return ASCII_PALETTES.get(self.palette_name, ASCII_PALETTES["Classic Eye Detail"])
