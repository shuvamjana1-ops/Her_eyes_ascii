"""Fast NumPy glyph-atlas ASCII renderer with subtle optical glow."""

from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from ascii_engine import AsciiFrame
from config import FONT_CANDIDATES, RenderSettings


def load_monospace_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    """Find the cleanest available monospace TrueType font on the host OS."""
    for candidate in FONT_CANDIDATES:
        path = Path(candidate)
        if path.exists():
            try:
                return ImageFont.truetype(str(path), size=size)
            except OSError:
                continue
    return ImageFont.load_default()


class AsciiRenderer:
    """Renders AsciiFrame matrices onto fixed-size RGB video frames at high speed."""

    def __init__(self) -> None:
        self._atlas_key: tuple[str, int, int, int] | None = None
        self._glyph_masks: np.ndarray | None = None  # shape (num_chars, cell_h, cell_w) float32
        self._cell_w: int = 8
        self._cell_h: int = 15

    def _ensure_atlas(self, palette: str, cell_w: int, cell_h: int, font_size: int) -> None:
        key = (palette, cell_w, cell_h, font_size)
        if self._atlas_key == key and self._glyph_masks is not None:
            return

        font = load_monospace_font(font_size)
        masks = np.zeros((len(palette), cell_h, cell_w), dtype=np.float32)

        for idx, ch in enumerate(palette):
            if ch == " ":
                continue
            img = Image.new("L", (cell_w, cell_h), 0)
            draw = ImageDraw.Draw(img)
            bbox = draw.textbbox((0, 0), ch, font=font)
            tw = bbox[2] - bbox[0]
            th = bbox[3] - bbox[1]
            x = (cell_w - tw) / 2.0 - bbox[0]
            y = (cell_h - th) / 2.0 - bbox[1]
            draw.text((x, y), ch, fill=255, font=font)
            masks[idx] = np.asarray(img, dtype=np.float32) / 255.0

        self._atlas_key = key
        self._glyph_masks = masks
        self._cell_w = cell_w
        self._cell_h = cell_h

    def render(
        self,
        ascii_frame: AsciiFrame,
        colours_rgb: np.ndarray,
        output_size: tuple[int, int],
        settings: RenderSettings,
    ) -> np.ndarray:
        """Composite ASCII frame centred on a pure black canvas (H, W, 3) uint8."""
        out_w, out_h = output_size
        rows, cols = ascii_frame.char_indices.shape

        # Leave gentle cinematic breathing room around the centred eyes
        max_w = int(out_w * 0.96)
        max_h = int(out_h * 0.92)
        cell_w = max(4, max_w // max(1, cols))
        cell_h = max(7, int(round(cell_w / max(0.32, settings.char_aspect_ratio))))

        if cell_h * rows > max_h:
            cell_h = max(7, max_h // max(1, rows))
            cell_w = max(4, int(round(cell_h * settings.char_aspect_ratio)))

        font_size = max(7, int(round(cell_h * 0.96)))
        self._ensure_atlas(ascii_frame.palette, cell_w, cell_h, font_size)
        assert self._glyph_masks is not None

        # Vectorized glyph assembly: (rows, cols, cell_h, cell_w) -> (rows*cell_h, cols*cell_w)
        char_idx = np.clip(ascii_frame.char_indices, 0, len(ascii_frame.palette) - 1)
        glyph_grid = self._glyph_masks[char_idx]  # (rows, cols, cell_h, cell_w)
        mask = glyph_grid.transpose(0, 2, 1, 3).reshape(rows * cell_h, cols * cell_w)

        # Broadcast per-cell RGB colours to match the assembled mask cleanly
        colour_grid = np.repeat(np.repeat(colours_rgb, cell_h, axis=0), cell_w, axis=1).astype(np.float32)
        art = colour_grid * mask[..., None]

        # Subtle optical glow pass (downsampled Gaussian blur for high performance)
        glow = float(np.clip(settings.glow_strength, 0.0, 1.0))
        if glow > 0.01:
            small_w = max(16, art.shape[1] // 4)
            small_h = max(16, art.shape[0] // 4)
            bloom_small = cv2.resize(art, (small_w, small_h), interpolation=cv2.INTER_AREA)
            bloom_small = cv2.GaussianBlur(bloom_small, (0, 0), sigmaX=4.2)
            bloom = cv2.resize(bloom_small, (art.shape[1], art.shape[0]), interpolation=cv2.INTER_LINEAR)
            art = art + bloom * (glow * 0.95)

        art_u8 = np.clip(art, 0, 255).astype(np.uint8)

        # Centre onto pure black frame canvas
        canvas = np.zeros((out_h, out_w, 3), dtype=np.uint8)
        if settings.background_rgb != (0, 0, 0):
            canvas[:] = settings.background_rgb

        art_h, art_w = art_u8.shape[:2]
        offset_x = (out_w - art_w) // 2
        offset_y = (out_h - art_h) // 2
        canvas[offset_y:offset_y + art_h, offset_x:offset_x + art_w] = art_u8
        return canvas
