"""Cinematic romantic intro/outro generator and Pygame live player."""

from __future__ import annotations

from pathlib import Path
from typing import Iterator

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from config import FINAL_LINE, INTRO_LINE, OUTRO_LINES, SERIF_FONT_CANDIDATES


def _load_serif_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for candidate in SERIF_FONT_CANDIDATES:
        path = Path(candidate)
        if path.exists():
            try:
                return ImageFont.truetype(str(path), size=size)
            except OSError:
                continue
    return ImageFont.load_default()


def _ease_in_out(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


def apply_fade(frame_rgb: np.ndarray, alpha: float) -> np.ndarray:
    """Multiply frame brightness by alpha in [0, 1] for pure-black crossfades."""
    factor = max(0.0, min(1.0, alpha))
    if factor >= 0.999:
        return frame_rgb
    return (frame_rgb.astype(np.float32) * factor).clip(0, 255).astype(np.uint8)


def _draw_centred_lines(
    size: tuple[int, int],
    lines: list[tuple[str, float, tuple[int, int, int], int]],
    y_center_ratio: float = 0.5,
) -> np.ndarray:
    width, height = size
    img = Image.new("RGB", (width, height), (0, 0, 0))
    draw = ImageDraw.Draw(img)

    line_metrics = []
    total_h = 0
    for text, alpha, colour, font_size in lines:
        font = _load_serif_font(font_size)
        bbox = draw.textbbox((0, 0), text, font=font)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        line_metrics.append((text, alpha, colour, font, tw, th, bbox[0], bbox[1]))
        total_h += th + int(font_size * 0.65)

    cursor_y = height * y_center_ratio - total_h / 2.0
    for text, alpha, colour, font, tw, th, bx, by in line_metrics:
        if alpha > 0.01 and text:
            c = tuple(int(max(0, min(255, ch * alpha))) for ch in colour)
            x = (width - tw) / 2.0 - bx
            y = cursor_y - by
            draw.text((x, y), text, fill=c, font=font)
        cursor_y += th + int(getattr(font, "size", 32) * 0.65)

    return np.asarray(img, dtype=np.uint8)


def generate_intro_frames(
    output_size: tuple[int, int],
    fps: float,
    duration_s: float = 3.6,
) -> Iterator[np.ndarray]:
    """Generate romantic typing + fade intro: 'Somewhere in this universe...'."""
    total_frames = max(1, int(round(duration_s * fps)))
    font_size = max(24, int(output_size[1] * 0.056))
    for i in range(total_frames):
        p = i / max(1, total_frames - 1)
        type_progress = min(1.0, p / 0.56)
        visible_chars = int(round(len(INTRO_LINE) * type_progress))
        shown_text = INTRO_LINE[:visible_chars]

        if p < 0.72:
            alpha = _ease_in_out(min(1.0, p / 0.16))
        else:
            alpha = 1.0 - _ease_in_out((p - 0.72) / 0.28)

        yield _draw_centred_lines(
            output_size,
            [(shown_text, alpha, (242, 232, 236), font_size)],
        )


def generate_outro_frames(
    output_size: tuple[int, int],
    fps: float,
    duration_s: float = 7.4,
) -> Iterator[np.ndarray]:
    """Generate romantic outro cards followed by the final dedication line."""
    total_frames = max(1, int(round(duration_s * fps)))
    title_size = max(22, int(output_size[1] * 0.050))
    sub_size = max(20, int(output_size[1] * 0.044))

    for i in range(total_frames):
        p = i / max(1, total_frames - 1)

        if p < 0.60:
            local = p / 0.60
            a1 = _ease_in_out(min(1.0, local / 0.25))
            a2 = _ease_in_out(max(0.0, min(1.0, (local - 0.28) / 0.28)))
            fade_out = 1.0 - _ease_in_out(max(0.0, (local - 0.78) / 0.22))
            yield _draw_centred_lines(
                output_size,
                [
                    (OUTRO_LINES[0], a1 * fade_out, (215, 205, 214), sub_size),
                    (OUTRO_LINES[1], a2 * fade_out, (248, 210, 224), title_size),
                ],
            )
        else:
            local = (p - 0.60) / 0.40
            fade_in = _ease_in_out(min(1.0, local / 0.30))
            fade_out = 1.0 - _ease_in_out(max(0.0, (local - 0.80) / 0.20))
            alpha = fade_in * fade_out
            yield _draw_centred_lines(
                output_size,
                [(FINAL_LINE, alpha, (255, 224, 232), title_size)],
            )


def play_video_pygame(video_path: str | Path, title: str = "HER EYES — ASCII Cinema") -> None:
    """Lightweight Pygame player for smooth fullscreen-friendly preview."""
    import cv2
    import pygame

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise RuntimeError(f"Could not open video for Pygame playback: {video_path}")

    fps = float(cap.get(cv2.CAP_PROP_FPS)) or 30.0
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

    display_w = min(1280, width)
    display_h = int(round(display_w * (height / max(1, width))))

    pygame.init()
    screen = pygame.display.set_mode((display_w, display_h))
    pygame.display.set_caption(title)
    clock = pygame.time.Clock()
    paused = False
    running = True

    try:
        while running:
            for event in pygame.event.get():
                if event.type == pygame.QUIT:
                    running = False
                elif event.type == pygame.KEYDOWN:
                    if event.key == pygame.K_ESCAPE:
                        running = False
                    elif event.key == pygame.K_SPACE:
                        paused = not paused
                    elif event.key == pygame.K_r:
                        cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                        paused = False

            if not paused:
                ok, frame_bgr = cap.read()
                if not ok:
                    cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                    continue
                frame_rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
                frame_rgb = cv2.resize(frame_rgb, (display_w, display_h), interpolation=cv2.INTER_AREA)
                surface = pygame.surfarray.make_surface(np.transpose(frame_rgb, (1, 0, 2)))
                screen.blit(surface, (0, 0))
                pygame.display.flip()

            clock.tick(fps)
    finally:
        cap.release()
        pygame.quit()
