"""Vectorized NumPy ASCII conversion engine with temporal smoothing."""

from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np

from config import RenderSettings


@dataclass
class AsciiFrame:
    """Processed ASCII character indices and aligned per-cell RGB colours."""

    char_indices: np.ndarray   # shape (rows, cols), int32
    palette: str
    luminance: np.ndarray      # shape (rows, cols), float32 in [0, 1]
    source_rgb: np.ndarray     # shape (rows, cols, 3), float32 in [0, 255]


class AsciiEngine:
    """Converts real video frames into crisp, temporally stable ASCII matrices."""

    def __init__(self) -> None:
        self._prev_lum: np.ndarray | None = None
        self._prev_rgb: np.ndarray | None = None

    def reset_temporal_state(self) -> None:
        """Clear smoothing buffers when restarting playback or switching videos."""
        self._prev_lum = None
        self._prev_rgb = None

    def convert(self, frame_rgb: np.ndarray, settings: RenderSettings) -> AsciiFrame:
        """Convert a resized RGB frame (rows, cols, 3) to an AsciiFrame."""
        rgb_f = frame_rgb.astype(np.float32)

        # ITU-R BT.709 perceived luminance preserves skin, iris, sclera, and catchlight balance
        lum = (
            0.2126 * rgb_f[..., 0]
            + 0.7152 * rgb_f[..., 1]
            + 0.0722 * rgb_f[..., 2]
        ) / 255.0

        # Subtle unsharp edge boost preserves eyelashes, eyelid crease, and pupil catchlights
        if settings.edge_boost > 0:
            blurred = cv2.GaussianBlur(lum, (0, 0), sigmaX=1.0)
            detail = lum - blurred
            lum = lum + detail * settings.edge_boost

        # Brightness, contrast, and gamma adjustment
        lum = (lum - 0.5) * settings.contrast + 0.5 + settings.brightness
        lum = np.clip(lum, 0.0, 1.0)
        if settings.gamma != 1.0:
            lum = np.power(np.maximum(lum, 1e-6), 1.0 / max(0.25, settings.gamma))

        # Adaptive temporal smoothing: suppresses sensor grain flicker while staying crisp on blinks
        alpha = float(np.clip(settings.temporal_smoothing, 0.0, 0.85))
        if (
            alpha > 0.0
            and self._prev_lum is not None
            and self._prev_lum.shape == lum.shape
            and self._prev_rgb is not None
        ):
            delta = np.abs(lum - self._prev_lum)
            # When motion is strong (blinks / pupil shift), blend weight drops rapidly
            dynamic_alpha = alpha * np.exp(-delta * 7.5)
            lum = lum * (1.0 - dynamic_alpha) + self._prev_lum * dynamic_alpha

            rgb_alpha = dynamic_alpha[..., None]
            rgb_f = rgb_f * (1.0 - rgb_alpha) + self._prev_rgb * rgb_alpha

        self._prev_lum = lum.copy()
        self._prev_rgb = rgb_f.copy()

        # Apply character density weighting before quantizing into the palette
        palette = settings.active_palette()
        max_idx = len(palette) - 1
        dense_lum = np.clip(np.power(lum, 1.0 / max(0.35, settings.density)), 0.0, 1.0)
        char_indices = np.rint(dense_lum * max_idx).astype(np.int32)

        # Suppress pure near-black background noise to keep eye framing dramatic
        char_indices[dense_lum < 0.035] = 0

        return AsciiFrame(
            char_indices=char_indices,
            palette=palette,
            luminance=dense_lum,
            source_rgb=rgb_f,
        )
