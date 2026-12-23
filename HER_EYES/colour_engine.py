"""RGB colour preservation and artistic colour-grading engine."""

from __future__ import annotations

import numpy as np

from config import RenderSettings


def _boost_saturation(rgb: np.ndarray, factor: float) -> np.ndarray:
    """Boost or attenuate colour saturation in RGB space (vectorized)."""
    lum = (0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2])[..., None]
    out = lum + (rgb - lum) * factor
    return np.clip(out, 0.0, 255.0)


def _hsv_to_rgb(h: np.ndarray, s: np.ndarray, v: np.ndarray) -> np.ndarray:
    """Fast vectorized HSV (0..1) to RGB (0..255) conversion."""
    h6 = (h % 1.0) * 6.0
    i = np.floor(h6).astype(np.int32) % 6
    f = h6 - np.floor(h6)
    p = v * (1.0 - s)
    q = v * (1.0 - f * s)
    t = v * (1.0 - (1.0 - f) * s)

    r = np.choose(i, [v, q, p, p, t, v])
    g = np.choose(i, [t, v, v, q, p, p])
    b = np.choose(i, [p, p, t, v, v, q])
    return np.stack([r, g, b], axis=-1) * 255.0


class ColourEngine:
    """Maps source pixel RGB colours into vibrant ASCII cell colours."""

    @staticmethod
    def apply(
        source_rgb: np.ndarray,
        luminance: np.ndarray,
        timestamp_s: float,
        settings: RenderSettings,
    ) -> np.ndarray:
        """Return uint8 array of shape (rows, cols, 3) with final character colours."""
        mode = settings.colour_mode
        intensity = float(np.clip(settings.colour_intensity, 0.0, 2.0))
        rows, cols = luminance.shape

        # Lift midtones gently so colourful characters pop against pure black
        lift = 0.24 + 0.76 * np.power(np.clip(luminance, 0.0, 1.0), 0.78)
        base_rgb = np.clip(source_rgb * lift[..., None], 0.0, 255.0)
        original = _boost_saturation(base_rgb, intensity)

        if mode == "Original Colour":
            # Slight warm richness preservation for natural skin and eye catchlights
            result = original * np.array([1.03, 1.00, 1.01], dtype=np.float32)

        elif mode == "Romantic Pink-Purple":
            # Blend real eye shading into rose, orchid pink, and luminous violet
            y_grad = np.linspace(0.0, 1.0, rows, dtype=np.float32)[:, None]
            x_grad = np.linspace(0.0, 1.0, cols, dtype=np.float32)[None, :]
            wave = 0.5 + 0.5 * np.sin((x_grad * 2.2 + y_grad * 1.1) * np.pi + timestamp_s * 0.45)

            low_col = np.array([128.0, 32.0, 148.0], dtype=np.float32)
            mid_col = np.array([236.0, 72.0, 153.0], dtype=np.float32)
            high_col = np.array([255.0, 214.0, 238.0], dtype=np.float32)

            t = np.clip(luminance, 0.0, 1.0)[..., None]
            artistic = np.where(
                t < 0.55,
                low_col + (mid_col - low_col) * (t / 0.55),
                mid_col + (high_col - mid_col) * ((t - 0.55) / 0.45),
            )
            artistic = artistic * (0.85 + 0.20 * wave[..., None])
            blend = np.clip(0.55 + 0.25 * intensity, 0.35, 0.90)
            result = original * (1.0 - blend) + artistic * blend

        elif mode == "Rainbow Prism":
            x_grid = np.linspace(0.0, 1.0, cols, dtype=np.float32)[None, :]
            y_grid = np.linspace(0.0, 0.22, rows, dtype=np.float32)[:, None]
            hue = (x_grid * 0.85 + y_grid + timestamp_s * 0.08) % 1.0
            sat = np.full_like(luminance, np.clip(0.68 * intensity, 0.25, 0.96))
            val = np.clip(0.22 + 0.95 * luminance, 0.0, 1.0)
            prism = _hsv_to_rgb(hue, sat, val)
            # Keep 28% of original eye hues so iris & reflections remain authentic
            result = original * 0.28 + prism * 0.72

        elif mode == "Midnight Cyan":
            t = np.clip(luminance, 0.0, 1.0)[..., None]
            deep = np.array([18.0, 48.0, 108.0], dtype=np.float32)
            mid = np.array([34.0, 211.0, 238.0], dtype=np.float32)
            bright = np.array([232.0, 251.0, 255.0], dtype=np.float32)
            artistic = np.where(
                t < 0.6,
                deep + (mid - deep) * (t / 0.6),
                mid + (bright - mid) * ((t - 0.6) / 0.4),
            )
            result = original * 0.25 + artistic * 0.75

        elif mode == "Warm Amber":
            t = np.clip(luminance, 0.0, 1.0)[..., None]
            deep = np.array([86.0, 34.0, 12.0], dtype=np.float32)
            mid = np.array([245.0, 158.0, 62.0], dtype=np.float32)
            bright = np.array([255.0, 240.0, 206.0], dtype=np.float32)
            artistic = np.where(
                t < 0.6,
                deep + (mid - deep) * (t / 0.6),
                mid + (bright - mid) * ((t - 0.6) / 0.4),
            )
            result = original * 0.30 + artistic * 0.70

        else:
            result = original

        # Dark cells fade smoothly into the pure black background
        mask = np.clip((luminance - 0.025) / 0.14, 0.0, 1.0)[..., None]
        result = result * mask
        return np.clip(result, 0, 255).astype(np.uint8)
