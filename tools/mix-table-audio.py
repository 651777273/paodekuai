#!/usr/bin/env python3
"""Deterministic tabletop card-game SFX mixer built from real CC0 recordings.

Outputs:
  - audio/table-sfx.mp3      (44.1 kHz stereo, 192 kbps CBR, gapless Xing/LAME)
  - audio/table-sfx.json     (cue map in seconds: {cue: [[start, duration], ...]})
  - qa/牌桌音效试听.mp3       (~9s audition reel at intended relative loudness)
"""

from __future__ import annotations

import json
import math
import subprocess
import sys
from pathlib import Path
from typing import Sequence

import numpy as np
from scipy import interpolate, signal

SR = 44100
CHANNELS = 2
INITIAL_SILENCE_SEC = 0.100
GUARD_SILENCE_SEC = 0.095
TRAILING_SILENCE_SEC = 0.100
TARGET_AUDITION_SEC = 9.0

ROOT = Path.cwd()
CASINO_DIR = ROOT / "qa" / "audio-sources" / "casino" / "Audio"
IMPACT_PATH = ROOT / "qa" / "audio-sources" / "impact.wav"
OUT_SPRITE_MP3 = ROOT / "audio" / "table-sfx.mp3"
OUT_SPRITE_JSON = ROOT / "audio" / "table-sfx.json"
OUT_AUDITION_MP3 = ROOT / "qa" / "牌桌音效试听.mp3"

REQUIRED_CASINO_FILES = (
    "cardFan1.ogg",
    "cardFan2.ogg",
    "cardPlace1.ogg",
    "cardPlace2.ogg",
    "cardPlace3.ogg",
    "cardPlace4.ogg",
    "cardShove1.ogg",
    "cardShove2.ogg",
    "cardShove3.ogg",
    "cardShove4.ogg",
    "cardShuffle.ogg",
    "cardSlide1.ogg",
    "cardSlide2.ogg",
    "cardSlide3.ogg",
    "cardSlide4.ogg",
    "cardSlide5.ogg",
    "cardSlide6.ogg",
    "cardSlide7.ogg",
    "cardSlide8.ogg",
    "chipLay1.ogg",
    "chipLay2.ogg",
    "chipsStack3.ogg",
)

TARGET_TRUE_PEAKS_DBFS = {
    "deal": -13.5,
    "select": -21.0,
    "single": -12.0,
    "pair": -11.5,
    "triple": -11.0,
    "combo": -10.0,
    "plane": -10.0,
    "bomb": -5.0,
    "pass": -17.5,
    "clear": -15.0,
    "turn": -15.5,
    "win": -11.0,
    "lose": -13.0,
    "correct": -13.5,
    "incorrect": -14.0,
}


def db_to_lin(db: float) -> float:
    return 10.0 ** (db / 20.0)


def ms_to_samples(ms: float) -> int:
    return max(0, int(round(ms * SR / 1000.0)))


def sec_to_samples(sec: float) -> int:
    return max(0, int(round(sec * SR)))


def decode_audio(path: Path, channels: int = 1) -> np.ndarray:
    if not path.is_file():
        raise FileNotFoundError(f"Missing audio source: {path}")
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(path),
        "-f",
        "f32le",
        "-ar",
        str(SR),
        "-ac",
        str(channels),
        "pipe:1",
    ]
    proc = subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    raw = np.frombuffer(proc.stdout, dtype="<f4").copy()
    if raw.size == 0:
        raise ValueError(f"Decoded empty audio from: {path}")
    if channels == 1:
        return raw.astype(np.float64)
    n_frames = raw.size // channels
    return raw[: n_frames * channels].reshape(n_frames, channels).astype(np.float64)


def encode_mp3(stereo: np.ndarray, out_path: Path) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    clipped = np.clip(stereo, -0.9999, 0.9999).astype("<f4", copy=False)
    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "f32le",
        "-ar",
        str(SR),
        "-ac",
        "2",
        "-i",
        "pipe:0",
        "-c:a",
        "libmp3lame",
        "-ar",
        str(SR),
        "-ac",
        "2",
        "-b:a",
        "192k",
        "-write_xing",
        "1",
        "-id3v2_version",
        "0",
        str(out_path),
    ]
    subprocess.run(cmd, input=clipped.tobytes(), check=True, stderr=subprocess.PIPE)


def biquad_peaking_sos(fc: float, gain_db: float, q: float) -> np.ndarray:
    fc = min(max(fc, 20.0), SR * 0.45)
    a_amp = 10.0 ** (gain_db / 40.0)
    w0 = 2.0 * math.pi * fc / SR
    cos_w0 = math.cos(w0)
    alpha = math.sin(w0) / (2.0 * q)
    b0 = 1.0 + alpha * a_amp
    b1 = -2.0 * cos_w0
    b2 = 1.0 - alpha * a_amp
    a0 = 1.0 + alpha / a_amp
    a1 = -2.0 * cos_w0
    a2 = 1.0 - alpha / a_amp
    return np.array([[b0 / a0, b1 / a0, b2 / a0, 1.0, a1 / a0, a2 / a0]], dtype=np.float64)


def apply_filter_chain(
    audio: np.ndarray,
    hpf_hz: float | None = None,
    lpf_hz: float | None = None,
    peaking: Sequence[tuple[float, float, float]] = (),
) -> np.ndarray:
    y = np.asarray(audio, dtype=np.float64).copy()
    if y.size == 0:
        return y
    sos_blocks: list[np.ndarray] = []
    if hpf_hz is not None and hpf_hz > 15.0:
        sos_blocks.append(signal.butter(2, hpf_hz / (SR * 0.5), btype="highpass", output="sos"))
    if lpf_hz is not None and lpf_hz < SR * 0.47:
        sos_blocks.append(signal.butter(2, lpf_hz / (SR * 0.5), btype="lowpass", output="sos"))
    for fc, gain_db, q in peaking:
        if abs(gain_db) > 1e-3:
            sos_blocks.append(biquad_peaking_sos(fc, gain_db, q))
    if not sos_blocks:
        return y
    sos = np.vstack(sos_blocks)
    return signal.sosfilt(sos, y, axis=0)


def apply_fades(audio: np.ndarray, fade_in_ms: float = 1.5, fade_out_ms: float = 8.0) -> np.ndarray:
    y = np.asarray(audio, dtype=np.float64).copy()
    n = y.shape[0]
    if n == 0:
        return y
    fi = min(ms_to_samples(fade_in_ms), n)
    fo = min(ms_to_samples(fade_out_ms), n)
    if fi > 1:
        ramp_in = 0.5 * (1.0 - np.cos(np.linspace(0.0, math.pi, fi)))
        if y.ndim == 2:
            y[:fi] *= ramp_in[:, None]
        else:
            y[:fi] *= ramp_in
    if fo > 1:
        ramp_out = 0.5 * (1.0 + np.cos(np.linspace(0.0, math.pi, fo)))
        if y.ndim == 2:
            y[-fo:] *= ramp_out[:, None]
        else:
            y[-fo:] *= ramp_out
    return y


def trim_silence(
    audio: np.ndarray,
    start_rel_db: float = -34.0,
    end_rel_db: float = -46.0,
    pre_ms: float = 1.5,
    post_ms: float = 6.0,
    fade_in_ms: float = 1.0,
    fade_out_ms: float = 6.0,
) -> np.ndarray:
    y = np.asarray(audio, dtype=np.float64)
    n = y.shape[0]
    if n == 0:
        return y
    env = np.max(np.abs(y), axis=1) if y.ndim == 2 else np.abs(y)
    peak = float(np.max(env))
    if peak < 1e-7:
        return y
    start_idx_arr = np.flatnonzero(env >= peak * db_to_lin(start_rel_db))
    end_idx_arr = np.flatnonzero(env >= peak * db_to_lin(end_rel_db))
    if start_idx_arr.size == 0 or end_idx_arr.size == 0:
        return y
    start = max(0, int(start_idx_arr[0]) - ms_to_samples(pre_ms))
    end = min(n, int(end_idx_arr[-1]) + ms_to_samples(post_ms) + 1)
    if end <= start + 8:
        end = min(n, start + 16)
    trimmed = y[start:end].copy()
    return apply_fades(trimmed, fade_in_ms=fade_in_ms, fade_out_ms=fade_out_ms)


def truncate_sample(
    audio: np.ndarray,
    max_ms: float,
    fade_out_ms: float = 14.0,
    offset_ms: float = 0.0,
    fade_in_ms: float = 1.2,
) -> np.ndarray:
    y = np.asarray(audio, dtype=np.float64)
    start = min(ms_to_samples(offset_ms), max(0, y.shape[0] - 1))
    end = min(y.shape[0], start + ms_to_samples(max_ms))
    chunk = y[start:end].copy()
    return apply_fades(chunk, fade_in_ms=fade_in_ms, fade_out_ms=fade_out_ms)


def resample_speed(audio: np.ndarray, speed: float) -> np.ndarray:
    if abs(speed - 1.0) < 1e-4 or audio.shape[0] < 4:
        return np.asarray(audio, dtype=np.float64).copy()
    n_in = audio.shape[0]
    n_out = max(4, int(round(n_in / speed)))
    x_in = np.arange(n_in, dtype=np.float64)
    x_out = np.linspace(0.0, n_in - 1, n_out, dtype=np.float64)
    if audio.ndim == 1:
        cs = interpolate.CubicSpline(x_in, audio)
        return cs(x_out)
    out = np.empty((n_out, audio.shape[1]), dtype=np.float64)
    for ch in range(audio.shape[1]):
        cs = interpolate.CubicSpline(x_in, audio[:, ch])
        out[:, ch] = cs(x_out)
    return out


def pan_to_stereo(audio: np.ndarray, pan: float = 0.0, width: float = 0.7) -> np.ndarray:
    p = float(np.clip(pan, -1.0, 1.0))
    angle = (p + 1.0) * (math.pi * 0.25)
    g_l = math.cos(angle)
    g_r = math.sin(angle)
    if audio.ndim == 1:
        return np.column_stack((audio * g_l, audio * g_r))
    mid = 0.5 * (audio[:, 0] + audio[:, 1])
    side = 0.5 * (audio[:, 0] - audio[:, 1]) * width
    st_l = mid + side
    st_r = mid - side
    return np.column_stack((st_l * g_l * math.sqrt(2.0), st_r * g_r * math.sqrt(2.0)))


def measure_true_peak(audio: np.ndarray) -> float:
    if audio.size == 0:
        return 0.0
    up = signal.resample_poly(np.asarray(audio, dtype=np.float64), 4, 1, axis=0)
    return float(np.max(np.abs(up)))


def normalize_true_peak(audio: np.ndarray, target_dbfs: float) -> np.ndarray:
    y = np.asarray(audio, dtype=np.float64).copy()
    tp = measure_true_peak(y)
    if tp < 1e-8:
        return y
    gain = db_to_lin(target_dbfs) / tp
    return y * gain


def remove_dc(audio: np.ndarray) -> np.ndarray:
    if audio.size == 0:
        return audio
    return audio - np.mean(audio, axis=0, keepdims=True)


class StereoMixer:
    def __init__(self) -> None:
        self._layers: list[tuple[int, np.ndarray]] = []

    def add(
        self,
        audio: np.ndarray,
        offset_ms: float = 0.0,
        gain_db: float = 0.0,
        pan: float = 0.0,
        width: float = 0.7,
    ) -> None:
        st = pan_to_stereo(audio, pan=pan, width=width) * db_to_lin(gain_db)
        start = ms_to_samples(offset_ms)
        self._layers.append((start, st))

    def render(self, min_ms: float = 0.0, max_ms: float | None = None) -> np.ndarray:
        total = ms_to_samples(min_ms)
        for start, st in self._layers:
            total = max(total, start + st.shape[0])
        if max_ms is not None:
            total = min(total, ms_to_samples(max_ms))
        if total <= 0:
            return np.zeros((1, 2), dtype=np.float64)
        buf = np.zeros((total, 2), dtype=np.float64)
        for start, st in self._layers:
            if start >= total:
                continue
            end = min(total, start + st.shape[0])
            buf[start:end] += st[: end - start]
        return buf


def synth_wood_note(
    freq_hz: float,
    dur_ms: float,
    rng: np.random.Generator,
    brightness: float = 0.32,
    mallet_gain: float = 0.14,
) -> np.ndarray:
    n = max(16, ms_to_samples(dur_ms))
    t = np.arange(n, dtype=np.float64) / SR
    tau1 = (dur_ms / 1000.0) * 0.24
    tau2 = tau1 * 0.34
    tau3 = tau1 * 0.16
    body = (
        1.00 * np.sin(2.0 * math.pi * freq_hz * t) * np.exp(-t / max(tau1, 0.012))
        + brightness * 0.36 * np.sin(2.0 * math.pi * (freq_hz * 2.756) * t + 0.3) * np.exp(-t / max(tau2, 0.006))
        + brightness * 0.14 * np.sin(2.0 * math.pi * (freq_hz * 3.98) * t + 0.7) * np.exp(-t / max(tau3, 0.004))
    )
    attack = 1.0 - np.exp(-t / 0.0014)
    noise = rng.standard_normal(n)
    mallet = apply_filter_chain(noise, hpf_hz=900.0, lpf_hz=4200.0) * np.exp(-t / 0.0045) * mallet_gain
    note = body * attack + mallet
    return apply_fades(note, fade_in_ms=0.8, fade_out_ms=min(24.0, dur_ms * 0.25))


def synth_wood_knock(freq_hz: float, dur_ms: float, rng: np.random.Generator) -> np.ndarray:
    n = max(16, ms_to_samples(dur_ms))
    t = np.arange(n, dtype=np.float64) / SR
    pitch_env = freq_hz * (1.0 + 0.28 * np.exp(-t / 0.005))
    phase = 2.0 * math.pi * np.cumsum(pitch_env) / SR
    tone = (
        np.sin(phase) * np.exp(-t / 0.022)
        + 0.35 * np.sin(2.38 * phase + 0.4) * np.exp(-t / 0.010)
    )
    click = apply_filter_chain(rng.standard_normal(n), hpf_hz=700.0, lpf_hz=3200.0) * np.exp(-t / 0.003) * 0.25
    out = tone * (1.0 - np.exp(-t / 0.0009)) + click
    return apply_fades(out, fade_in_ms=0.5, fade_out_ms=min(14.0, dur_ms * 0.3))


def load_sources() -> tuple[dict[str, np.ndarray], np.ndarray | None]:
    bank: dict[str, np.ndarray] = {}
    for fname in REQUIRED_CASINO_FILES:
        stem = Path(fname).stem
        raw = decode_audio(CASINO_DIR / fname, channels=1)
        raw = remove_dc(raw)
        if stem.startswith("chip"):
            cleaned = apply_filter_chain(raw, hpf_hz=180.0, lpf_hz=12500.0)
            cleaned = trim_silence(cleaned, start_rel_db=-32.0, end_rel_db=-46.0, pre_ms=1.0, post_ms=8.0)
        elif stem == "cardShuffle":
            cleaned = apply_filter_chain(raw, hpf_hz=110.0, lpf_hz=10500.0)
            cleaned = trim_silence(cleaned, start_rel_db=-34.0, end_rel_db=-46.0, pre_ms=1.5, post_ms=10.0)
        else:
            cleaned = apply_filter_chain(raw, hpf_hz=90.0, lpf_hz=11500.0)
            cleaned = trim_silence(cleaned, start_rel_db=-34.0, end_rel_db=-46.0, pre_ms=1.5, post_ms=8.0)
        peak = float(np.max(np.abs(cleaned)))
        if peak > 1e-8:
            cleaned = cleaned / peak
        bank[stem] = cleaned

    impact_stereo: np.ndarray | None = None
    if IMPACT_PATH.is_file() and IMPACT_PATH.stat().st_size > 0:
        imp = decode_audio(IMPACT_PATH, channels=2)
        imp = remove_dc(imp)
        imp = trim_silence(
            imp,
            start_rel_db=-20.0,
            end_rel_db=-48.0,
            pre_ms=0.4,
            post_ms=12.0,
            fade_in_ms=0.5,
            fade_out_ms=15.0,
        )
        pk = float(np.max(np.abs(imp)))
        if pk > 1e-8:
            imp = imp / pk
        impact_stereo = imp

    return bank, impact_stereo


def finalize_clip(
    stereo: np.ndarray,
    target_dbfs: float,
    hpf_hz: float | None = None,
    lpf_hz: float | None = None,
    peaking: Sequence[tuple[float, float, float]] = (),
    trim_start_db: float = -34.0,
    trim_end_db: float = -48.0,
    pre_ms: float = 1.0,
    fade_in_ms: float = 0.8,
    fade_out_ms: float = 10.0,
) -> np.ndarray:
    y = remove_dc(stereo)
    y = apply_filter_chain(y, hpf_hz=hpf_hz, lpf_hz=lpf_hz, peaking=peaking)
    y = trim_silence(
        y,
        start_rel_db=trim_start_db,
        end_rel_db=trim_end_db,
        pre_ms=pre_ms,
        post_ms=8.0,
        fade_in_ms=fade_in_ms,
        fade_out_ms=fade_out_ms,
    )
    return normalize_true_peak(y, target_dbfs)


def build_deal_variants(bank: dict[str, np.ndarray]) -> list[np.ndarray]:
    def _tight_onset(
        mono: np.ndarray,
        thresh_db: float = -16.0,
        pre_ms: float = 1.5,
        max_ms: float = 102.0,
        fade_out_ms: float = 24.0,
    ) -> np.ndarray:
        y = np.asarray(mono, dtype=np.float64)
        peak = float(np.max(np.abs(y)))
        if peak < 1e-8 or y.shape[0] <= 16:
            return y.copy()
        hits = np.flatnonzero(np.abs(y) >= peak * db_to_lin(thresh_db))
        start = max(0, int(hits[0]) - ms_to_samples(pre_ms)) if hits.size > 0 else 0
        end = min(y.shape[0], start + ms_to_samples(max_ms))
        if end - start < 16:
            start = 0
            end = min(y.shape[0], ms_to_samples(max_ms))
        seg = y[start:end].copy()
        seg_ms = seg.shape[0] * 1000.0 / SR
        return apply_fades(seg, fade_in_ms=0.9, fade_out_ms=min(fade_out_ms, seg_ms * 0.42))

    def _unit_rms(mono: np.ndarray, target_rms: float = 0.14) -> np.ndarray:
        rms = float(np.sqrt(np.mean(mono * mono)))
        if rms < 1e-8:
            return mono.copy()
        scaled = mono * (target_rms / rms)
        pk = float(np.max(np.abs(scaled)))
        if pk > 1.0:
            scaled = scaled / pk
        return scaled

    def _zero_phase_env(stereo: np.ndarray, win_ms: float = 5.0) -> np.ndarray:
        env = np.max(np.abs(stereo), axis=1)
        alpha = math.exp(-1.0 / max(1, ms_to_samples(win_ms)))
        b_e = np.array([1.0 - alpha], dtype=np.float64)
        a_e = np.array([1.0, -alpha], dtype=np.float64)
        fwd = signal.lfilter(b_e, a_e, env)
        rev = signal.lfilter(b_e, a_e, env[::-1])[::-1]
        return np.maximum(fwd, rev)

    def _rms_dbfs(audio: np.ndarray) -> float:
        return 20.0 * math.log10(max(float(np.sqrt(np.mean(audio * audio))), 1e-12))

    def _shape_dynamics(
        stereo: np.ndarray,
        target_peak_db: float = -11.0,
        target_rms_db: float = -35.5,
    ) -> np.ndarray:
        env = _zero_phase_env(stereo, win_ms=5.0)
        env_peak = float(np.max(env))
        if env_peak < 1e-8:
            return stereo
        env_db = 20.0 * np.log10(np.maximum(env / env_peak, 1e-6))

        # Gentle baseline lookahead compression to unify the three swoosh beats
        over_base = np.maximum(0.0, env_db - (-14.0))
        gr_base = np.power(10.0, (-over_base * (1.0 - 1.0 / 2.2)) / 20.0)
        y = normalize_true_peak(stereo * gr_base[:, None], target_peak_db)
        rms = _rms_dbfs(y)

        if rms < -36.4:
            lo, hi = 0.0, 1.0
            best = y
            for _ in range(12):
                mid = 0.5 * (lo + hi)
                thresh = -14.0 - 18.0 * mid
                ratio = 2.2 + 3.8 * mid
                over = np.maximum(0.0, env_db - thresh)
                gr = np.power(10.0, (-over * (1.0 - 1.0 / ratio)) / 20.0)
                cand = stereo * gr[:, None]
                pk = float(np.max(np.abs(cand)))
                if pk > 1e-8:
                    drive = 1.0 + 1.8 * mid
                    cand = np.tanh(drive * (cand / pk)) / math.tanh(drive)
                cand = normalize_true_peak(cand, target_peak_db)
                best = cand
                if _rms_dbfs(cand) < target_rms_db:
                    lo = mid
                else:
                    hi = mid
            y = best
        elif rms > -34.4:
            lo, hi = 0.0, 0.45
            best = y
            for _ in range(12):
                mid = 0.5 * (lo + hi)
                under = np.maximum(0.0, -9.0 - env_db)
                exp_g = np.power(10.0, (-under * mid) / 20.0)
                cand = normalize_true_peak(y * exp_g[:, None], target_peak_db)
                best = cand
                if _rms_dbfs(cand) > target_rms_db:
                    lo = mid
                else:
                    hi = mid
            y = best

        y = apply_fades(y, fade_in_ms=0.6, fade_out_ms=16.0)
        return normalize_true_peak(y, target_peak_db)

    specs = [
        (
            ("cardSlide1", "cardSlide4", "cardSlide7"),
            ("cardShove1", "cardFan1", "cardShove3"),
            ("cardPlace1", "cardPlace2", "cardPlace3"),
            (0.0, 148.0, 296.0),
            (1.04, 1.00, 1.03),
            (-0.20, 0.00, 0.20),
        ),
        (
            ("cardSlide2", "cardSlide5", "cardSlide8"),
            ("cardFan1", "cardShove2", "cardFan2"),
            ("cardPlace2", "cardPlace4", "cardPlace1"),
            (0.0, 144.0, 288.0),
            (1.00, 1.05, 1.01),
            (-0.18, 0.02, 0.21),
        ),
        (
            ("cardSlide3", "cardSlide6", "cardSlide1"),
            ("cardShove4", "cardFan2", "cardShove2"),
            ("cardPlace3", "cardPlace1", "cardPlace4"),
            (0.0, 150.0, 300.0),
            (1.02, 1.04, 0.98),
            (-0.21, -0.02, 0.19),
        ),
    ]

    beat_accents_db = (0.0, -0.4, 0.3)
    clips: list[np.ndarray] = []

    for slides, brushes, places, times, speeds, pans in specs:
        mix = StereoMixer()
        for idx in range(3):
            sl = _unit_rms(
                _tight_onset(
                    resample_speed(bank[slides[idx]], speeds[idx]),
                    thresh_db=-16.0,
                    pre_ms=1.5,
                    max_ms=102.0,
                    fade_out_ms=26.0,
                )
            )
            br = _unit_rms(
                _tight_onset(
                    resample_speed(bank[brushes[idx]], speeds[idx] * 1.06),
                    thresh_db=-16.0,
                    pre_ms=1.5,
                    max_ms=86.0,
                    fade_out_ms=24.0,
                )
            )
            pl = _unit_rms(
                _tight_onset(
                    resample_speed(bank[places[idx]], speeds[idx] * 0.99),
                    thresh_db=-15.0,
                    pre_ms=1.0,
                    max_ms=70.0,
                    fade_out_ms=18.0,
                )
            )

            br_delay = 4.0 + idx * 0.5
            pl_delay = 15.0 + idx * 1.5
            br_off = ms_to_samples(br_delay)
            pl_off = ms_to_samples(pl_delay)
            beat_len = max(sl.shape[0], br_off + br.shape[0], pl_off + pl.shape[0])
            probe = np.zeros(beat_len, dtype=np.float64)
            probe[: sl.shape[0]] += sl
            probe[br_off : br_off + br.shape[0]] += br * db_to_lin(-5.5)
            probe[pl_off : pl_off + pl.shape[0]] += pl * db_to_lin(-6.0)

            probe_rms = float(np.sqrt(np.mean(probe * probe)))
            balance_db = 20.0 * math.log10(0.14 / max(probe_rms, 1e-6)) + beat_accents_db[idx]

            mix.add(sl, offset_ms=times[idx], gain_db=balance_db, pan=pans[idx])
            mix.add(br, offset_ms=times[idx] + br_delay, gain_db=balance_db - 5.5, pan=pans[idx] * 0.92)
            mix.add(pl, offset_ms=times[idx] + pl_delay, gain_db=balance_db - 6.0, pan=pans[idx] * 0.85)

        rendered = mix.render(max_ms=442.0)
        y = remove_dc(rendered)
        y = apply_filter_chain(
            y,
            hpf_hz=115.0,
            lpf_hz=10400.0,
            peaking=((420.0, 1.4, 1.0), (2100.0, 1.5, 1.2), (5200.0, -1.6, 1.4)),
        )
        y = trim_silence(
            y,
            start_rel_db=-18.0,
            end_rel_db=-46.0,
            pre_ms=1.0,
            post_ms=6.0,
            fade_in_ms=0.8,
            fade_out_ms=18.0,
        )
        max_samples = ms_to_samples(445.0)
        if y.shape[0] > max_samples:
            y = apply_fades(y[:max_samples].copy(), fade_in_ms=0.6, fade_out_ms=22.0)

        clip = _shape_dynamics(y, target_peak_db=-11.0, target_rms_db=-35.5)
        clips.append(clip)

    return clips


def build_select_variants(bank: dict[str, np.ndarray]) -> list[np.ndarray]:
    configs = [
        ("cardSlide5", 1.18, 62.0, 0.04, 190.0, 10800.0),
        ("cardSlide8", 1.12, 68.0, -0.04, 210.0, 10200.0),
    ]
    clips: list[np.ndarray] = []
    for key, spd, max_ms, pan, hpf, lpf in configs:
        s = truncate_sample(resample_speed(bank[key], spd), max_ms=max_ms, fade_in_ms=1.0, fade_out_ms=18.0)
        mix = StereoMixer()
        mix.add(s, offset_ms=0.0, gain_db=0.0, pan=pan)
        clip = finalize_clip(
            mix.render(),
            target_dbfs=TARGET_TRUE_PEAKS_DBFS["select"],
            hpf_hz=hpf,
            lpf_hz=lpf,
            peaking=((2400.0, 1.4, 1.3),),
            fade_out_ms=12.0,
        )
        clips.append(clip)
    return clips


def build_single_variants(bank: dict[str, np.ndarray]) -> list[np.ndarray]:
    configs = [
        ("cardPlace1", "cardSlide1", 1.00, 1.08, -0.04),
        ("cardPlace2", "cardSlide3", 0.97, 1.04, 0.04),
        ("cardPlace4", "cardSlide6", 1.03, 1.10, 0.00),
    ]
    clips: list[np.ndarray] = []
    for p_key, s_key, p_spd, s_spd, pan in configs:
        pl = truncate_sample(resample_speed(bank[p_key], p_spd), max_ms=132.0, fade_out_ms=22.0)
        sl = truncate_sample(resample_speed(bank[s_key], s_spd), max_ms=68.0, fade_out_ms=20.0)
        mix = StereoMixer()
        mix.add(sl, offset_ms=0.0, gain_db=-10.5, pan=pan * 0.7)
        mix.add(pl, offset_ms=6.0, gain_db=0.0, pan=pan)
        clip = finalize_clip(
            mix.render(),
            target_dbfs=TARGET_TRUE_PEAKS_DBFS["single"],
            hpf_hz=95.0,
            lpf_hz=10400.0,
            peaking=((310.0, 2.0, 1.1), (2200.0, 1.0, 1.4), (5200.0, -1.6, 1.6)),
            fade_out_ms=14.0,
        )
        clips.append(clip)
    return clips


def build_pair_variants(bank: dict[str, np.ndarray]) -> list[np.ndarray]:
    configs = [
        (("cardPlace1", "cardPlace3"), "cardSlide2", 52.0, (1.03, 0.97)),
        (("cardPlace2", "cardPlace4"), "cardSlide4", 56.0, (1.00, 0.95)),
        (("cardPlace3", "cardPlace1"), "cardSlide7", 50.0, (1.05, 0.99)),
    ]
    clips: list[np.ndarray] = []
    for (p1, p2), s_key, gap_ms, (sp1, sp2) in configs:
        mix = StereoMixer()
        sl = truncate_sample(resample_speed(bank[s_key], 1.10), max_ms=85.0, fade_out_ms=22.0)
        c1 = truncate_sample(resample_speed(bank[p1], sp1), max_ms=118.0, fade_out_ms=20.0)
        c2 = truncate_sample(resample_speed(bank[p2], sp2), max_ms=132.0, fade_out_ms=24.0)
        mix.add(sl, offset_ms=0.0, gain_db=-9.5, pan=-0.05)
        mix.add(c1, offset_ms=5.0, gain_db=-1.6, pan=-0.09)
        mix.add(c2, offset_ms=5.0 + gap_ms, gain_db=0.0, pan=0.09)
        clip = finalize_clip(
            mix.render(),
            target_dbfs=TARGET_TRUE_PEAKS_DBFS["pair"],
            hpf_hz=98.0,
            lpf_hz=10200.0,
            peaking=((290.0, 1.8, 1.0), (4800.0, -1.5, 1.5)),
            fade_out_ms=16.0,
        )
        clips.append(clip)
    return clips


def build_triple_variants(bank: dict[str, np.ndarray]) -> list[np.ndarray]:
    configs = [
        (("cardPlace1", "cardPlace2", "cardPlace4"), "cardShove1", (0.0, 44.0, 92.0), (1.06, 1.01, 0.95)),
        (("cardPlace2", "cardPlace3", "cardPlace1"), "cardShove2", (0.0, 47.0, 96.0), (1.04, 0.99, 0.94)),
    ]
    clips: list[np.ndarray] = []
    for places, sh_key, offsets, speeds in configs:
        mix = StereoMixer()
        sh = truncate_sample(resample_speed(bank[sh_key], 1.08), max_ms=125.0, fade_out_ms=30.0)
        mix.add(sh, offset_ms=10.0, gain_db=-10.0, pan=0.0)
        gains = (-2.6, -1.2, 0.0)
        pans = (-0.12, 0.0, 0.12)
        for idx in range(3):
            c = truncate_sample(resample_speed(bank[places[idx]], speeds[idx]), max_ms=124.0, fade_out_ms=22.0)
            mix.add(c, offset_ms=offsets[idx], gain_db=gains[idx], pan=pans[idx])
        clip = finalize_clip(
            mix.render(),
            target_dbfs=TARGET_TRUE_PEAKS_DBFS["triple"],
            hpf_hz=95.0,
            lpf_hz=10000.0,
            peaking=((280.0, 2.0, 1.0), (4600.0, -1.8, 1.4)),
            fade_out_ms=18.0,
        )
        clips.append(clip)
    return clips


def build_combo_variants(bank: dict[str, np.ndarray]) -> list[np.ndarray]:
    configs = [
        (
            ("cardSlide1", "cardSlide2", "cardSlide4", "cardSlide6", "cardSlide7"),
            "cardFan1",
            "cardPlace4",
            "cardShove3",
            (0.0, 38.0, 76.0, 116.0, 158.0),
        ),
        (
            ("cardSlide3", "cardSlide5", "cardSlide1", "cardSlide8", "cardSlide2"),
            "cardFan2",
            "cardPlace2",
            "cardShove4",
            (0.0, 36.0, 74.0, 114.0, 154.0),
        ),
    ]
    clips: list[np.ndarray] = []
    for slides, fan_key, tail_place, shove_key, offsets in configs:
        mix = StereoMixer()
        fan = truncate_sample(resample_speed(bank[fan_key], 1.15), max_ms=215.0, fade_out_ms=42.0)
        mix.add(fan, offset_ms=8.0, gain_db=-7.5, pan=0.0)
        for i, s_key in enumerate(slides):
            spd = 1.02 + (i - 2) * 0.035
            pan = -0.16 + i * 0.08
            sl = truncate_sample(resample_speed(bank[s_key], spd), max_ms=78.0, fade_out_ms=22.0)
            mix.add(sl, offset_ms=offsets[i], gain_db=-3.2 + i * 0.45, pan=pan)
        tail_t = offsets[-1] + 34.0
        pl = truncate_sample(resample_speed(bank[tail_place], 0.96), max_ms=138.0, fade_out_ms=28.0)
        sh = truncate_sample(resample_speed(bank[shove_key], 1.04), max_ms=145.0, fade_out_ms=38.0)
        mix.add(sh, offset_ms=tail_t - 10.0, gain_db=-7.8, pan=0.12)
        mix.add(pl, offset_ms=tail_t, gain_db=0.0, pan=0.14)
        clip = finalize_clip(
            mix.render(),
            target_dbfs=TARGET_TRUE_PEAKS_DBFS["combo"],
            hpf_hz=110.0,
            lpf_hz=10200.0,
            peaking=((320.0, 1.6, 1.0), (4500.0, -2.0, 1.5)),
            fade_out_ms=20.0,
        )
        clips.append(clip)
    return clips


def build_plane_variants(bank: dict[str, np.ndarray]) -> list[np.ndarray]:
    configs = [
        (
            ("cardSlide1", "cardSlide3", "cardSlide5", "cardSlide2", "cardSlide6", "cardSlide8"),
            ("cardPlace1", "cardPlace3", "cardPlace4"),
            "cardFan2",
            "cardShuffle",
        ),
        (
            ("cardSlide4", "cardSlide2", "cardSlide7", "cardSlide1", "cardSlide5", "cardSlide3"),
            ("cardPlace2", "cardPlace4", "cardPlace1"),
            "cardFan1",
            "cardShuffle",
        ),
    ]
    clips: list[np.ndarray] = []
    for slides, places, fan_key, shuf_key in configs:
        mix = StereoMixer()
        group_a = (0.0, 31.0, 62.0)
        group_b = (150.0, 182.0, 214.0)
        pans_a = (-0.18, -0.09, 0.00)
        pans_b = (-0.02, 0.09, 0.19)
        for i in range(3):
            s_a = truncate_sample(resample_speed(bank[slides[i]], 1.08 + i * 0.03), max_ms=72.0, fade_out_ms=20.0)
            mix.add(s_a, offset_ms=group_a[i], gain_db=-3.8 + i * 0.4, pan=pans_a[i])
            s_b = truncate_sample(resample_speed(bank[slides[i + 3]], 1.04 + i * 0.035), max_ms=74.0, fade_out_ms=20.0)
            mix.add(s_b, offset_ms=group_b[i], gain_db=-2.8 + i * 0.45, pan=pans_b[i])
        mix.add(
            truncate_sample(resample_speed(bank[places[0]], 1.02), max_ms=110.0, fade_out_ms=22.0),
            offset_ms=86.0,
            gain_db=-2.4,
            pan=-0.04,
        )
        mix.add(
            truncate_sample(resample_speed(bank[fan_key], 1.18), max_ms=190.0, fade_out_ms=40.0),
            offset_ms=115.0,
            gain_db=-9.0,
            pan=0.04,
        )
        mix.add(
            truncate_sample(resample_speed(bank[shuf_key], 1.12), max_ms=130.0, offset_ms=25.0, fade_out_ms=36.0),
            offset_ms=205.0,
            gain_db=-11.5,
            pan=0.06,
        )
        mix.add(
            truncate_sample(resample_speed(bank[places[1]], 0.99), max_ms=122.0, fade_out_ms=24.0),
            offset_ms=242.0,
            gain_db=-1.2,
            pan=0.06,
        )
        mix.add(
            truncate_sample(resample_speed(bank[places[2]], 0.94), max_ms=145.0, fade_out_ms=28.0),
            offset_ms=286.0,
            gain_db=0.0,
            pan=0.14,
        )
        clip = finalize_clip(
            mix.render(max_ms=480.0),
            target_dbfs=TARGET_TRUE_PEAKS_DBFS["plane"],
            hpf_hz=118.0,
            lpf_hz=9900.0,
            peaking=((310.0, 1.5, 1.0), (3900.0, -2.2, 1.4)),
            fade_out_ms=22.0,
        )
        clips.append(clip)
    return clips


def synth_bomb_punch(dur_ms: float, rng: np.random.Generator, variant: int) -> np.ndarray:
    n = ms_to_samples(dur_ms)
    t = np.arange(n, dtype=np.float64) / SR
    f_start = 185.0 if variant == 0 else 172.0
    f_end = 64.0 if variant == 0 else 58.0
    freq = f_end + (f_start - f_end) * np.exp(-t / 0.036)
    phase = 2.0 * math.pi * np.cumsum(freq) / SR
    sub_body = np.sin(phase) * np.exp(-t / 0.088)
    warm_harm = np.tanh(1.9 * np.sin(phase + 0.15)) * 0.45 * np.exp(-t / 0.055)
    mid_thud = np.sin(2.0 * math.pi * (245.0 - 95.0 * np.minimum(t / 0.06, 1.0)) * t) * 0.35 * np.exp(-t / 0.032)
    snap_noise = apply_filter_chain(
        rng.standard_normal(n),
        hpf_hz=650.0,
        lpf_hz=5200.0,
        peaking=((1900.0, 3.0, 1.1),),
    )
    snap = snap_noise * np.exp(-t / 0.016) * 0.52
    crackle_noise = apply_filter_chain(rng.standard_normal(n), hpf_hz=1200.0, lpf_hz=7200.0)
    crackle = crackle_noise * np.exp(-t / 0.095) * (0.14 if variant == 0 else 0.16)
    attack = 1.0 - np.exp(-t / 0.0005)
    mono = (sub_body + warm_harm + mid_thud + snap + crackle) * attack
    return apply_fades(mono, fade_in_ms=0.4, fade_out_ms=55.0)


def build_bomb_variants(
    bank: dict[str, np.ndarray],
    impact_stereo: np.ndarray | None,
) -> list[np.ndarray]:
    durations_ms = (700.0, 740.0)
    clips: list[np.ndarray] = []
    for variant, dur_ms in enumerate(durations_ms):
        rng = np.random.default_rng(7070 + variant * 131)
        n_target = ms_to_samples(dur_ms)
        t = np.arange(n_target, dtype=np.float64) / SR
        mix = StereoMixer()

        has_impact = impact_stereo is not None and impact_stereo.shape[0] > ms_to_samples(120.0)
        if has_impact and impact_stereo is not None:
            spd = 1.00 if variant == 0 else 0.95
            imp = resample_speed(impact_stereo, spd)
            if imp.shape[0] > n_target:
                imp = imp[:n_target].copy()
            env_len = imp.shape[0]
            t_imp = np.arange(env_len, dtype=np.float64) / SR
            decay_shape = np.exp(-np.maximum(0.0, t_imp - 0.14) / 0.21)
            imp *= decay_shape[:, None]
            imp = apply_filter_chain(
                imp,
                hpf_hz=52.0,
                lpf_hz=8800.0,
                peaking=((190.0, 2.4, 1.0), (1750.0, 1.8, 1.2), (5600.0, -2.0, 1.4)),
            )
            imp = apply_fades(imp, fade_in_ms=0.4, fade_out_ms=65.0)
            mix.add(imp, offset_ms=0.0, gain_db=0.0, pan=0.0, width=0.62)

        punch = synth_bomb_punch(dur_ms=min(420.0, dur_ms * 0.6), rng=rng, variant=variant)
        mix.add(punch, offset_ms=0.0, gain_db=-4.2 if has_impact else 0.0, pan=0.0)

        heavy_shove = truncate_sample(
            resample_speed(bank["cardShove1" if variant == 0 else "cardShove4"], 0.80),
            max_ms=210.0,
            fade_in_ms=0.5,
            fade_out_ms=55.0,
        )
        heavy_place = truncate_sample(
            resample_speed(bank["cardPlace4" if variant == 0 else "cardPlace2"], 0.78),
            max_ms=165.0,
            fade_in_ms=0.4,
            fade_out_ms=42.0,
        )
        heavy_shuf = truncate_sample(
            resample_speed(bank["cardShuffle"], 0.86 if variant == 0 else 0.82),
            max_ms=260.0,
            offset_ms=10.0,
            fade_in_ms=0.8,
            fade_out_ms=70.0,
        )
        mix.add(heavy_place, offset_ms=0.0, gain_db=-4.5 if has_impact else -1.5, pan=-0.04)
        mix.add(heavy_shove, offset_ms=2.0, gain_db=-5.5 if has_impact else -2.2, pan=0.04)
        mix.add(heavy_shuf, offset_ms=14.0, gain_db=-10.5 if has_impact else -6.8, pan=0.0)

        scatter_keys = ("cardSlide2", "cardSlide5", "cardFan1", "cardSlide7") if variant == 0 else (
            "cardSlide4",
            "cardSlide8",
            "cardFan2",
            "cardSlide1",
        )
        scatter_offsets = (18.0, 52.0, 96.0, 148.0)
        scatter_pans = (-0.22, 0.19, -0.15, 0.21)
        for idx, sk in enumerate(scatter_keys):
            piece = truncate_sample(
                resample_speed(bank[sk], 1.15 + idx * 0.07),
                max_ms=95.0 - idx * 10.0,
                fade_in_ms=1.0,
                fade_out_ms=28.0,
            )
            piece = apply_filter_chain(piece, hpf_hz=850.0, lpf_hz=8600.0)
            mix.add(
                piece,
                offset_ms=scatter_offsets[idx],
                gain_db=(-11.5 if has_impact else -8.2) - idx * 2.1,
                pan=scatter_pans[idx],
            )

        rendered = mix.render(min_ms=dur_ms, max_ms=dur_ms)
        tail_env = np.ones(rendered.shape[0], dtype=np.float64)
        tail_start = ms_to_samples(dur_ms * 0.62)
        if tail_start < rendered.shape[0]:
            tail_n = rendered.shape[0] - tail_start
            tail_env[tail_start:] = 0.5 * (1.0 + np.cos(np.linspace(0.0, math.pi, tail_n)))
        rendered *= tail_env[:, None]
        rendered = remove_dc(rendered)
        rendered = apply_filter_chain(
            rendered,
            hpf_hz=48.0,
            lpf_hz=9200.0,
            peaking=((155.0, 2.0, 1.1), (2100.0, 1.5, 1.2)),
        )
        rendered = apply_fades(rendered, fade_in_ms=0.4, fade_out_ms=48.0)
        env = np.max(np.abs(rendered), axis=1)
        peak = float(np.max(env))
        if peak > 1e-8:
            onset = np.flatnonzero(env >= peak * db_to_lin(-18.0))
            if onset.size > 0 and int(onset[0]) > ms_to_samples(0.8):
                shift = int(onset[0]) - ms_to_samples(0.4)
                rendered = np.vstack((rendered[shift:], np.zeros((shift, 2), dtype=np.float64)))
        rendered = apply_fades(rendered, fade_in_ms=0.4, fade_out_ms=36.0)
        rendered = normalize_true_peak(rendered, TARGET_TRUE_PEAKS_DBFS["bomb"])
        clips.append(rendered)
    return clips


def build_pass_variants(bank: dict[str, np.ndarray]) -> list[np.ndarray]:
    configs = [
        ("cardShove2", "cardSlide3", 0.94, 128.0, -0.06),
        ("cardShove3", "cardSlide6", 0.98, 120.0, 0.06),
    ]
    clips: list[np.ndarray] = []
    for sh_key, sl_key, spd, max_ms, pan in configs:
        sh = truncate_sample(resample_speed(bank[sh_key], spd), max_ms=max_ms, fade_in_ms=2.0, fade_out_ms=34.0)
        sl = truncate_sample(resample_speed(bank[sl_key], spd * 0.92), max_ms=92.0, fade_in_ms=2.0, fade_out_ms=28.0)
        mix = StereoMixer()
        mix.add(sh, offset_ms=0.0, gain_db=0.0, pan=pan)
        mix.add(sl, offset_ms=14.0, gain_db=-7.5, pan=-pan * 0.5)
        clip = finalize_clip(
            mix.render(),
            target_dbfs=TARGET_TRUE_PEAKS_DBFS["pass"],
            hpf_hz=120.0,
            lpf_hz=6400.0,
            peaking=((420.0, 1.5, 1.1),),
            fade_in_ms=2.0,
            fade_out_ms=20.0,
        )
        clips.append(clip)
    return clips


def build_clear_variants(bank: dict[str, np.ndarray]) -> list[np.ndarray]:
    configs = [
        ("cardShove4", "cardShuffle", 1.04, 245.0),
        ("cardShove1", "cardFan1", 0.98, 255.0),
    ]
    clips: list[np.ndarray] = []
    for sh_key, sw_key, spd, max_ms in configs:
        mix = StereoMixer()
        sh = truncate_sample(resample_speed(bank[sh_key], spd), max_ms=165.0, fade_in_ms=2.5, fade_out_ms=42.0)
        sw = truncate_sample(resample_speed(bank[sw_key], spd * 1.05), max_ms=max_ms - 45.0, offset_ms=12.0, fade_out_ms=52.0)
        mix.add(sh, offset_ms=0.0, gain_db=0.0, pan=-0.12)
        mix.add(sw, offset_ms=42.0, gain_db=-5.5, pan=0.10)
        clip = finalize_clip(
            mix.render(max_ms=max_ms),
            target_dbfs=TARGET_TRUE_PEAKS_DBFS["clear"],
            hpf_hz=115.0,
            lpf_hz=8200.0,
            peaking=((340.0, 1.2, 1.0),),
            fade_in_ms=2.0,
            fade_out_ms=26.0,
        )
        clips.append(clip)
    return clips


def build_turn_variants(bank: dict[str, np.ndarray]) -> list[np.ndarray]:
    clips: list[np.ndarray] = []
    for variant, chip_key in enumerate(("chipLay1", "chipLay2")):
        rng = np.random.default_rng(2100 + variant * 43)
        mix = StereoMixer()
        chip = truncate_sample(resample_speed(bank[chip_key], 1.04 if variant == 0 else 0.98), max_ms=85.0, fade_out_ms=22.0)
        n1 = synth_wood_note(587.33, 145.0, rng, brightness=0.26, mallet_gain=0.10)  # D5
        n2 = synth_wood_note(880.00, 195.0, rng, brightness=0.30, mallet_gain=0.09)  # A5
        mix.add(chip, offset_ms=0.0, gain_db=-1.5, pan=-0.06)
        mix.add(n1, offset_ms=4.0, gain_db=-5.0, pan=-0.04)
        mix.add(n2, offset_ms=72.0, gain_db=-3.8, pan=0.06)
        clip = finalize_clip(
            mix.render(),
            target_dbfs=TARGET_TRUE_PEAKS_DBFS["turn"],
            hpf_hz=185.0,
            lpf_hz=9600.0,
            peaking=((1200.0, 1.2, 1.2),),
            fade_out_ms=22.0,
        )
        clips.append(clip)
    return clips


def build_win_variants(bank: dict[str, np.ndarray]) -> list[np.ndarray]:
    rng = np.random.default_rng(3101)
    mix = StereoMixer()
    chip1 = truncate_sample(resample_speed(bank["chipLay1"], 1.02), max_ms=90.0, fade_out_ms=20.0)
    chip2 = truncate_sample(resample_speed(bank["chipLay2"], 1.06), max_ms=95.0, fade_out_ms=22.0)
    stack = truncate_sample(resample_speed(bank["chipsStack3"], 1.03), max_ms=210.0, fade_out_ms=52.0)

    notes = (
        (523.25, 0.0, 210.0, -4.5, -0.10),   # C5
        (659.25, 78.0, 220.0, -4.0, -0.03),  # E5
        (783.99, 156.0, 250.0, -3.5, 0.04),  # G5
        (1046.50, 238.0, 340.0, -2.2, 0.10), # C6
        (783.99, 238.0, 310.0, -9.5, -0.06), # G5 soft harmony
    )
    mix.add(chip1, offset_ms=0.0, gain_db=-2.8, pan=-0.10)
    mix.add(chip2, offset_ms=78.0, gain_db=-3.6, pan=0.05)
    mix.add(stack, offset_ms=162.0, gain_db=-3.2, pan=0.08)
    for freq, off, dur, gdb, pan in notes:
        tone = synth_wood_note(freq, dur, rng, brightness=0.34, mallet_gain=0.09)
        mix.add(tone, offset_ms=off, gain_db=gdb, pan=pan)

    clip = finalize_clip(
        mix.render(max_ms=640.0),
        target_dbfs=TARGET_TRUE_PEAKS_DBFS["win"],
        hpf_hz=175.0,
        lpf_hz=10400.0,
        peaking=((1400.0, 1.4, 1.1), (4800.0, -1.6, 1.4)),
        fade_out_ms=36.0,
    )
    return [clip]


def build_lose_variants(bank: dict[str, np.ndarray]) -> list[np.ndarray]:
    rng = np.random.default_rng(4102)
    mix = StereoMixer()
    chip = truncate_sample(resample_speed(bank["chipLay2"], 0.90), max_ms=95.0, fade_out_ms=26.0)
    pl = truncate_sample(resample_speed(bank["cardPlace3"], 0.92), max_ms=115.0, fade_out_ms=28.0)
    n1 = synth_wood_note(440.00, 190.0, rng, brightness=0.18, mallet_gain=0.08)  # A4
    n2 = synth_wood_note(329.63, 280.0, rng, brightness=0.14, mallet_gain=0.07)  # E4
    mix.add(chip, offset_ms=0.0, gain_db=-5.5, pan=-0.06)
    mix.add(n1, offset_ms=4.0, gain_db=-3.2, pan=-0.04)
    mix.add(pl, offset_ms=138.0, gain_db=-7.5, pan=0.04)
    mix.add(n2, offset_ms=140.0, gain_db=-2.4, pan=0.04)
    clip = finalize_clip(
        mix.render(max_ms=460.0),
        target_dbfs=TARGET_TRUE_PEAKS_DBFS["lose"],
        hpf_hz=155.0,
        lpf_hz=7200.0,
        peaking=((380.0, 1.5, 1.0),),
        fade_out_ms=32.0,
    )
    return [clip]


def build_correct_variants(bank: dict[str, np.ndarray]) -> list[np.ndarray]:
    clips: list[np.ndarray] = []
    for variant, chip_key in enumerate(("chipLay1", "chipLay2")):
        rng = np.random.default_rng(5100 + variant * 67)
        mix = StereoMixer()
        chip = truncate_sample(resample_speed(bank[chip_key], 1.08), max_ms=80.0, fade_out_ms=20.0)
        n1 = synth_wood_note(659.25, 125.0, rng, brightness=0.32, mallet_gain=0.10)  # E5
        n2 = synth_wood_note(987.77, 195.0, rng, brightness=0.36, mallet_gain=0.09)  # B5
        harm = synth_wood_note(783.99, 175.0, rng, brightness=0.20, mallet_gain=0.04)  # G5 soft
        mix.add(chip, offset_ms=0.0, gain_db=-2.0, pan=-0.05)
        mix.add(n1, offset_ms=3.0, gain_db=-4.2, pan=-0.04)
        mix.add(n2, offset_ms=66.0, gain_db=-2.6, pan=0.06)
        mix.add(harm, offset_ms=66.0, gain_db=-10.5, pan=-0.02)
        clip = finalize_clip(
            mix.render(max_ms=290.0),
            target_dbfs=TARGET_TRUE_PEAKS_DBFS["correct"],
            hpf_hz=190.0,
            lpf_hz=10200.0,
            fade_out_ms=24.0,
        )
        clips.append(clip)
    return clips


def build_incorrect_variants(bank: dict[str, np.ndarray]) -> list[np.ndarray]:
    clips: list[np.ndarray] = []
    for variant, pl_key in enumerate(("cardPlace2", "cardPlace4")):
        rng = np.random.default_rng(6100 + variant * 71)
        mix = StereoMixer()
        k1 = synth_wood_knock(310.0, 95.0, rng)
        k2 = synth_wood_knock(246.94, 130.0, rng)
        tap = truncate_sample(resample_speed(bank[pl_key], 0.88), max_ms=95.0, fade_out_ms=24.0)
        mix.add(k1, offset_ms=0.0, gain_db=-1.0, pan=-0.05)
        mix.add(tap, offset_ms=82.0, gain_db=-6.5, pan=0.04)
        mix.add(k2, offset_ms=84.0, gain_db=0.0, pan=0.05)
        clip = finalize_clip(
            mix.render(max_ms=250.0),
            target_dbfs=TARGET_TRUE_PEAKS_DBFS["incorrect"],
            hpf_hz=145.0,
            lpf_hz=6200.0,
            peaking=((290.0, 1.5, 1.2),),
            fade_out_ms=20.0,
        )
        clips.append(clip)
    return clips


def assemble_sprite_sheet(
    cues: dict[str, list[np.ndarray]],
) -> tuple[np.ndarray, dict[str, list[list[float]]]]:
    init_pad = np.zeros((sec_to_samples(INITIAL_SILENCE_SEC), 2), dtype=np.float64)
    guard_pad = np.zeros((sec_to_samples(GUARD_SILENCE_SEC), 2), dtype=np.float64)
    tail_pad = np.zeros((sec_to_samples(TRAILING_SILENCE_SEC), 2), dtype=np.float64)

    segments: list[np.ndarray] = [init_pad]
    cursor = init_pad.shape[0]
    cue_map: dict[str, list[list[float]]] = {}

    cue_order = (
        "deal",
        "select",
        "single",
        "pair",
        "triple",
        "combo",
        "plane",
        "bomb",
        "pass",
        "clear",
        "turn",
        "win",
        "lose",
        "correct",
        "incorrect",
    )

    for idx_k, key in enumerate(cue_order):
        variants = cues[key]
        entries: list[list[float]] = []
        for idx_v, clip in enumerate(variants):
            start_sec = round(cursor / SR, 4)
            dur_sec = round(clip.shape[0] / SR, 4)
            entries.append([start_sec, dur_sec])
            segments.append(clip)
            cursor += clip.shape[0]
            is_last = (idx_k == len(cue_order) - 1) and (idx_v == len(variants) - 1)
            if not is_last:
                segments.append(guard_pad)
                cursor += guard_pad.shape[0]
        cue_map[key] = entries

    segments.append(tail_pad)
    master = np.vstack(segments)
    return master, cue_map


def build_audition_reel(cues: dict[str, list[np.ndarray]]) -> np.ndarray:
    order = ("deal", "select", "single", "pair", "combo", "plane", "bomb", "pass", "win")
    clips = [cues[k][0] for k in order]
    gap_weights = (0.60, 0.50, 0.58, 0.65, 0.72, 0.80, 1.05, 0.62)
    lead_sec = 0.25
    tail_sec = 0.45

    clip_total_sec = sum(c.shape[0] / SR for c in clips)
    available_gap_sec = max(2.8, TARGET_AUDITION_SEC - lead_sec - tail_sec - clip_total_sec)
    weight_sum = sum(gap_weights)
    gaps_sec = [available_gap_sec * (w / weight_sum) for w in gap_weights]

    parts: list[np.ndarray] = [np.zeros((sec_to_samples(lead_sec), 2), dtype=np.float64)]
    for i, clip in enumerate(clips):
        parts.append(clip)
        if i < len(gaps_sec):
            parts.append(np.zeros((sec_to_samples(gaps_sec[i]), 2), dtype=np.float64))
    parts.append(np.zeros((sec_to_samples(tail_sec), 2), dtype=np.float64))
    return np.vstack(parts)


def main() -> int:
    bank, impact_stereo = load_sources()

    cues: dict[str, list[np.ndarray]] = {
        "deal": build_deal_variants(bank),
        "select": build_select_variants(bank),
        "single": build_single_variants(bank),
        "pair": build_pair_variants(bank),
        "triple": build_triple_variants(bank),
        "combo": build_combo_variants(bank),
        "plane": build_plane_variants(bank),
        "bomb": build_bomb_variants(bank, impact_stereo),
        "pass": build_pass_variants(bank),
        "clear": build_clear_variants(bank),
        "turn": build_turn_variants(bank),
        "win": build_win_variants(bank),
        "lose": build_lose_variants(bank),
        "correct": build_correct_variants(bank),
        "incorrect": build_incorrect_variants(bank),
    }

    sprite_audio, cue_map = assemble_sprite_sheet(cues)
    audition_audio = build_audition_reel(cues)

    encode_mp3(sprite_audio, OUT_SPRITE_MP3)
    OUT_SPRITE_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_SPRITE_JSON.write_text(
        json.dumps(cue_map, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    encode_mp3(audition_audio, OUT_AUDITION_MP3)

    return 0


if __name__ == "__main__":
    sys.exit(main())
