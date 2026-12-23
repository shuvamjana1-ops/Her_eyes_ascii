# HER EYES — Colourful ASCII Video Transformation

A Python desktop studio that transforms your untouched original eye video frame by frame into colourful, glowing ASCII cinema art—inspired by creative Python ASCII experiments (`Biswajit-sahoo-code/Py-animation/tree/main/Colour -eye`).

## Original Source Video (Untouched)

Verified properties from `ffprobe` on `input/original_eye_video.mp4` (`VID-20261014-WA0008_1.mp4`):

- **Resolution**: `324 × 150` (aspect ratio `2.16:1`)
- **Codec**: H.264 / AVC (`yuvj420p`, `bt709`)
- **Frame Rate**: `30 fps` (`avg_frame_rate: 29.969 fps`)
- **Frames**: `487` frames
- **Video Duration**: `16.25 seconds` (`16.31 s` total container)
- **Audio**: AAC-LC stereo, `48 kHz`, `128 kbps`
- **File Size**: `1,510,333` bytes (`1.44 MB`)

## Windows Installation & Setup

Open **PowerShell** or **Command Prompt** inside the `HER_EYES` folder:

```powershell
# 1. Verify Python 3.11+ is installed
python --version

# 2. Create and activate a virtual environment
python -m venv .venv
.venv\Scripts\activate

# 3. Upgrade pip and install dependencies
python -m pip install --upgrade pip
pip install -r requirements.txt

# 4. Install FFmpeg for Android/Instagram-compatible H.264 MP4 export
winget install Gyan.FFmpeg

# 5. Restart your terminal, verify FFmpeg, and launch the studio
ffmpeg -version
python main.py
```

## Project Structure

```
HER_EYES/
├── main.py                # Tkinter desktop application
├── video_processor.py     # OpenCV video inspection & ordered frame decoding
├── ascii_engine.py        # Vectorized NumPy brightness-to-ASCII engine + anti-flicker smoothing
├── colour_engine.py       # Original RGB preservation & artistic colour modes
├── renderer.py            # Pre-cached glyph atlas renderer with subtle optical glow
├── animation.py           # Romantic intro/outro transitions & Pygame player
├── video_exporter.py      # FFmpeg H.264 yuv420p MP4 exporter (720p/1080p, audio or silent)
├── config.py              # Defaults, palettes, presets, and copy
├── requirements.txt       # Python dependencies
├── input/
│   └── original_eye_video.mp4
├── output/
│   └── her_eyes_ascii.mp4
└── assets/
```

## Colour Modes

1. **Original Colour** — True RGB sampled directly from each video frame.
2. **Romantic Pink-Purple** — Soft rose, orchid pink, and luminous lavender grading.
3. **Rainbow Prism** — Smooth chromatic spectrum blended with original eye contours.
4. **Midnight Cyan** — Deep sapphire sclera to crisp ice-cyan catchlights.
5. **Warm Amber** — Candlelit copper, gold, and warm ivory tones.

## Export Compatibility

Exports use `libx264`, `-pix_fmt yuv420p`, `-crf 18`, and `-movflags +faststart` at even `720p` or `1080p` dimensions so the final MP4 plays smoothly on Android phones, WhatsApp, and Instagram Reels.
