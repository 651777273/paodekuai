#!/usr/bin/env python3
"""Process the three FlowMusic BGM masters into game-ready MP3 files.

Uses only the Python standard library and ffmpeg to process ONLY:
  - qa/flowmusic/coffee-house.m4a  -> audio/coffee-house.mp3      (午后手冲)
  - qa/flowmusic/neon-cruise.m4a   -> audio/bgm/neon-cruise.mp3   (霓虹夜航)
  - qa/flowmusic/jiangnan-rain.m4a -> audio/bgm/jiangnan-rain.mp3 (雨落江南)

Output format:
  - 44.1 kHz stereo MP3, 192 kbps CBR (libmp3lame, Xing/LAME gapless header)
  - Two-pass linear EBU R128 loudness normalization to -20 LUFS (TP -1.5 dBTP)
  - 20 ms half-sine (raised-cosine) edge fades at both seams to prevent clicks
  - Clean ID3v2.3 tags with Chinese title and artist "FlowMusic"
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

ROOT_DIR = Path(__file__).resolve().parent.parent
FLOWMUSIC_DIR = ROOT_DIR / "qa" / "flowmusic"
AUDIO_DIR = ROOT_DIR / "audio"

ARTIST = "FlowMusic"
SAMPLE_RATE = 44100
CHANNELS = 2
BITRATE = "192k"

TARGET_LUFS = -20.0
TARGET_TP = -1.5
TARGET_LRA = 11.0
SEAM_FADE_SEC = 0.020  # 20 ms soft raised-cosine fade at start & end seams

LOUDNORM_JSON_RE = re.compile(r'\{[^{}]*"input_i"[^{}]*\}', re.DOTALL)


@dataclass(frozen=True)
class TrackSpec:
    track_id: str
    title: str
    src: Path
    dst: Path


TRACKS: tuple[TrackSpec, ...] = (
    TrackSpec(
        track_id="coffee-house",
        title="午后手冲",
        src=FLOWMUSIC_DIR / "coffee-house.m4a",
        dst=AUDIO_DIR / "coffee-house.mp3",
    ),
    TrackSpec(
        track_id="neon-cruise",
        title="霓虹夜航",
        src=FLOWMUSIC_DIR / "neon-cruise.m4a",
        dst=AUDIO_DIR / "bgm" / "neon-cruise.mp3",
    ),
    TrackSpec(
        track_id="jiangnan-rain",
        title="雨落江南",
        src=FLOWMUSIC_DIR / "jiangnan-rain.m4a",
        dst=AUDIO_DIR / "bgm" / "jiangnan-rain.mp3",
    ),
)


def _is_finite_number(value: object) -> bool:
    try:
        return math.isfinite(float(value))
    except (TypeError, ValueError):
        return False


def measure_loudness(ffmpeg_bin: str, src: Path) -> dict[str, str] | None:
    """Pass 1: measure integrated loudness, true peak, LRA, and threshold."""
    loudnorm_filter = (
        f"loudnorm=I={TARGET_LUFS}:TP={TARGET_TP}:LRA={TARGET_LRA}:print_format=json"
    )
    cmd = [
        ffmpeg_bin,
        "-hide_banner",
        "-nostats",
        "-loglevel",
        "info",
        "-i",
        str(src),
        "-vn",
        "-sn",
        "-dn",
        "-af",
        loudnorm_filter,
        "-f",
        "null",
        "-",
    ]
    proc = subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if proc.returncode != 0:
        raise RuntimeError(
            f"ffmpeg loudness analysis failed for {src.name}:\n{proc.stderr.strip()}"
        )

    matches = LOUDNORM_JSON_RE.findall(proc.stderr)
    if not matches:
        return None

    stats = json.loads(matches[-1])
    required = ("input_i", "input_tp", "input_lra", "input_thresh", "target_offset")
    if all(_is_finite_number(stats.get(k)) for k in required):
        return stats
    return None


def build_filter_chain(stats: dict[str, str] | None) -> str:
    """Build pass 2 filter chain: linear -20 LUFS loudnorm, 44.1 kHz, soft seam fades."""
    if stats is not None:
        loudnorm = (
            f"loudnorm=I={TARGET_LUFS}:TP={TARGET_TP}:LRA={TARGET_LRA}"
            f":measured_I={stats['input_i']}"
            f":measured_TP={stats['input_tp']}"
            f":measured_LRA={stats['input_lra']}"
            f":measured_thresh={stats['input_thresh']}"
            f":offset={stats['target_offset']}"
            f":linear=true"
        )
    else:
        loudnorm = f"loudnorm=I={TARGET_LUFS}:TP={TARGET_TP}:LRA={TARGET_LRA}"

    fade = f"afade=t=in:st=0:d={SEAM_FADE_SEC:.3f}:curve=hsin"
    # Resample to 44.1 kHz after loudnorm (which runs at 192 kHz internally), then apply
    # sample-accurate 20 ms raised-cosine fades at both start and exact end seams.
    return f"{loudnorm},aresample={SAMPLE_RATE},{fade},areverse,{fade},areverse"


def process_track(ffmpeg_bin: str, track: TrackSpec) -> str:
    stats = measure_loudness(ffmpeg_bin, track.src)
    filter_chain = build_filter_chain(stats)

    track.dst.parent.mkdir(parents=True, exist_ok=True)
    tmp_out = track.dst.with_name(f".{track.dst.stem}.tmp.mp3")

    cmd = [
        ffmpeg_bin,
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(track.src),
        "-vn",
        "-sn",
        "-dn",
        "-af",
        filter_chain,
        "-c:a",
        "libmp3lame",
        "-b:a",
        BITRATE,
        "-ar",
        str(SAMPLE_RATE),
        "-ac",
        str(CHANNELS),
        "-write_xing",
        "1",
        "-map_metadata",
        "-1",
        "-id3v2_version",
        "3",
        "-metadata",
        f"title={track.title}",
        "-metadata",
        f"artist={ARTIST}",
        str(tmp_out),
    ]

    try:
        proc = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        if proc.returncode != 0:
            raise RuntimeError(
                f"ffmpeg encode failed for {track.src.name}:\n{proc.stderr.strip()}"
            )
        os.replace(tmp_out, track.dst)
    except Exception:
        tmp_out.unlink(missing_ok=True)
        raise

    in_lufs = f"{float(stats['input_i']):.1f}" if stats else "auto"
    rel_dst = track.dst.relative_to(ROOT_DIR).as_posix()
    return f"[OK] {track.track_id} ({track.title}) {in_lufs} -> {TARGET_LUFS:.1f} LUFS => {rel_dst}"


def main() -> int:
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        print("Error: ffmpeg not found in PATH.", file=sys.stderr)
        return 1

    missing = [t.src for t in TRACKS if not t.src.is_file()]
    if missing:
        print("Error: missing FlowMusic source file(s):", file=sys.stderr)
        for path in missing:
            print(f"  - {path.relative_to(ROOT_DIR).as_posix()}", file=sys.stderr)
        return 1

    workers = min(len(TRACKS), max(1, os.cpu_count() or 1))
    results: dict[str, str] = {}
    with ThreadPoolExecutor(max_workers=workers) as pool:
        future_map = {
            pool.submit(process_track, ffmpeg_bin, track): track for track in TRACKS
        }
        for future in as_completed(future_map):
            track = future_map[future]
            results[track.track_id] = future.result()

    for track in TRACKS:
        print(results[track.track_id])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
