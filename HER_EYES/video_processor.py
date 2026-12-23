"""OpenCV video loader, metadata inspector, and frame extraction pipeline."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Iterator

import cv2
import numpy as np


@dataclass(frozen=True)
class VideoMetadata:
    """Technical metadata read directly from the untouched source video."""

    path: Path
    width: int
    height: int
    fps: float
    frame_count: int
    duration_s: float
    aspect_ratio: float
    file_size_bytes: int


class VideoProcessor:
    """Handles read-only decoding of the original eye video in exact frame order."""

    def __init__(self, video_path: str | Path) -> None:
        self.path = Path(video_path).expanduser().resolve()
        if not self.path.exists():
            raise FileNotFoundError(f"Source video not found: {self.path}")
        self.metadata = self.inspect(self.path)

    @staticmethod
    def inspect(video_path: Path) -> VideoMetadata:
        """Inspect FPS, dimensions, frame count, and duration using OpenCV."""
        cap = cv2.VideoCapture(str(video_path))
        if not cap.isOpened():
            raise RuntimeError(f"OpenCV could not open video: {video_path}")

        try:
            width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
            height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
            fps = float(cap.get(cv2.CAP_PROP_FPS)) or 30.0
            frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))

            if frame_count <= 0:
                counted = 0
                while True:
                    ok, _ = cap.read()
                    if not ok:
                        break
                    counted += 1
                frame_count = counted

            duration_s = frame_count / fps if fps > 0 else 0.0
            aspect_ratio = (width / height) if height > 0 else 16 / 9
            file_size_bytes = video_path.stat().st_size

            return VideoMetadata(
                path=video_path,
                width=width,
                height=height,
                fps=fps,
                frame_count=frame_count,
                duration_s=duration_s,
                aspect_ratio=aspect_ratio,
                file_size_bytes=file_size_bytes,
            )
        finally:
            cap.release()

    def compute_grid_size(
        self,
        columns: int,
        char_aspect_ratio: float = 0.52,
        low_res_preview: bool = False,
    ) -> tuple[int, int]:
        """Compute ASCII grid (cols, rows) preserving the exact eye aspect ratio."""
        effective_cols = max(48, int(columns * (0.68 if low_res_preview else 1.0)))
        effective_rows = max(
            18,
            int(round(effective_cols / max(0.1, self.metadata.aspect_ratio) * char_aspect_ratio)),
        )
        return effective_cols, effective_rows

    def iter_frames_rgb(
        self,
        target_size: tuple[int, int] | None = None,
    ) -> Iterator[tuple[int, float, np.ndarray]]:
        """Yield (frame_index, timestamp_s, rgb_frame) strictly in original sequence."""
        cap = cv2.VideoCapture(str(self.path))
        if not cap.isOpened():
            raise RuntimeError(f"Failed to reopen video: {self.path}")

        fps = self.metadata.fps or 30.0
        index = 0
        try:
            while True:
                ok, frame_bgr = cap.read()
                if not ok:
                    break

                frame_rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
                if target_size is not None:
                    # AREA interpolation preserves iris/eyelash structure while avoiding aliasing
                    frame_rgb = cv2.resize(frame_rgb, target_size, interpolation=cv2.INTER_AREA)

                timestamp_s = index / fps
                yield index, timestamp_s, frame_rgb
                index += 1
        finally:
            cap.release()

    def read_frame_rgb(self, frame_index: int) -> np.ndarray | None:
        """Read a single original RGB frame for side-by-side preview."""
        cap = cv2.VideoCapture(str(self.path))
        if not cap.isOpened():
            return None
        try:
            cap.set(cv2.CAP_PROP_POS_FRAMES, max(0, min(frame_index, self.metadata.frame_count - 1)))
            ok, frame_bgr = cap.read()
            if not ok:
                return None
            return cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
        finally:
            cap.release()
