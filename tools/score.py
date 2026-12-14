import os
import wave
import numpy as np
from scipy import signal

SR = 44100
BPM = 90.0
BEAT_SEC = 60.0 / BPM
BAR_SEC = 4.0 * BEAT_SEC
BARS = 32
TOTAL_SEC = BARS * BAR_SEC
TOTAL_SAMPLES = int(round(TOTAL_SEC * SR))
BEAT_SAMP = int(round(BEAT_SEC * SR))
BAR_SAMP = int(round(BAR_SEC * SR))

RNG = np.random.default_rng(202609)


def midi_to_hz(m):
    return 440.0 * (2.0 ** ((m - 69.0) / 12.0))


def filt(sig, cutoff, btype="low", order=2):
    nyq = 0.5 * SR
    wn = np.clip(np.asarray(cutoff, dtype=np.float64) / nyq, 1e-4, 0.999)
    sos = signal.butter(order, wn, btype=btype, output="sos")
    return signal.sosfilt(sos, sig)


def add_pan(bus, sig, start_samp, pan=0.0):
    n = len(sig)
    if n == 0:
        return
    s = int(start_samp) % TOTAL_SAMPLES
    ang = (np.clip(pan, -1.0, 1.0) + 1.0) * (np.pi * 0.25)
    lg, rg = np.cos(ang), np.sin(ang)
    if s + n <= TOTAL_SAMPLES:
        bus[0, s:s + n] += sig * lg
        bus[1, s:s + n] += sig * rg
    else:
        k = TOTAL_SAMPLES - s
        bus[0, s:] += sig[:k] * lg
        bus[1, s:] += sig[:k] * rg
        rem = n - k
        bus[0, :rem] += sig[k:] * lg
        bus[1, :rem] += sig[k:] * rg


def b2s(bar, beat, jitter_ms=10.0):
    jit = RNG.normal(0.0, jitter_ms * 0.001 * SR)
    return int(round(bar * BAR_SAMP + beat * BEAT_SAMP + jit))


def synth_nylon(midi, dur_beats, vel=0.75, slide_from=None, harmonic=False, vib=True):
    eff_midi = midi - 12.0
    f0 = midi_to_hz(eff_midi)
    dur = max(0.18, dur_beats * BEAT_SEC)
    tail = 0.85 if harmonic else 0.65
    n = int((dur + tail) * SR)
    t = np.arange(n, dtype=np.float64) / SR

    # Subtle fingerstyle pitch settle, gentle portamento, and delayed warm vibrato
    cents = 6.5 * np.exp(-t / 0.015)
    if slide_from is not None:
        cents += (slide_from - midi) * 34.0 * np.exp(-t / 0.026)
    if vib and dur > 0.38:
        vib_env = np.clip((t - 0.18) / 0.20, 0.0, 1.0)
        cents += 6.5 * vib_env * np.sin(2.0 * np.pi * 4.8 * t)
    phase = 2.0 * np.pi * np.cumsum(f0 * (2.0 ** (cents / 1200.0))) / SR

    sig = np.zeros(n, dtype=np.float64)
    rel_env = np.where(t <= dur, 1.0, np.exp(-(t - dur) / (0.20 if harmonic else 0.15)))

    # Subtle pluck-position comb shaping (near soundhole, beta ~ 0.16..0.24)
    beta = RNG.uniform(0.16, 0.24)

    if harmonic:
        weights = [
            (1.0, 0.22, 1.1, 3.2),
            (2.0, 1.00, 1.3, 3.8),
            (3.0, 0.24, 2.0, 5.5),
            (4.0, 0.12, 3.0, 7.5),
        ]
    else:
        weights = [
            (1.0, 1.00, 1.05, 3.4),
            (2.0, 0.56, 1.55, 4.8),
            (3.0, 0.30, 2.25, 6.6),
            (4.0, 0.15, 3.20, 9.0),
            (5.0, 0.07, 4.40, 12.0),
            (6.0, 0.03, 5.80, 15.5),
        ]

    bright = 0.50 + 0.45 * vel
    for k, amp, dec_slow, dec_fast in weights:
        if k * f0 < 9000.0:
            pos_gain = 1.0 if harmonic else (0.45 + 0.55 * abs(np.sin(k * np.pi * beta)))
            a = amp * pos_gain * (bright ** (k - 1))
            # Staggered initial phase & micro-delayed partial rise to avoid harsh transient spikes
            phi0 = RNG.uniform(0.0, 2.0 * np.pi)
            att_k = np.clip((t - (k - 1) * 0.0007) / (0.0065 + 0.0012 * k), 0.0, 1.0)
            # Two-stage decay: fast initial bloom + warm sustained fundamental
            env_k = 0.42 * np.exp(-t * dec_fast) + 0.58 * np.exp(-t * dec_slow)
            sig += a * np.sin(k * phase + phi0) * env_k * att_k

    # Soft thumb/flesh pluck transient (low-mid warmth, no harsh fingernail click)
    pn = min(n, int(0.020 * SR))
    pluck = RNG.standard_normal(pn) * np.exp(-np.arange(pn) / (0.0045 * SR))
    pluck = filt(pluck, [150.0, 1050.0], "bandpass", 2)
    sig[:pn] += pluck * (0.15 * vel)

    # Classical guitar wooden body resonances (air cavity ~98 Hz + top plate ~196 Hz)
    body1 = filt(sig, [82.0, 118.0], "bandpass", 2) * 0.44
    body2 = filt(sig, [175.0, 225.0], "bandpass", 2) * 0.30
    sig = filt(sig + body1 + body2, 2600.0 + 900.0 * vel, "low", 2)
    return sig * rel_env * (0.36 * vel)


def synth_oriental(midi, dur_beats, vel=0.72, bend_cents=0.0, harmonic=False):
    eff_midi = midi - 12.0
    f0 = midi_to_hz(eff_midi)
    dur = max(0.14, dur_beats * BEAT_SEC)
    tail = 1.25 if harmonic else 0.90
    n = int((dur + tail) * SR)
    t = np.arange(n, dtype=np.float64) / SR

    # Gentle silk-string pitch settle & expressive Guzheng press/release contour
    cents = 8.5 * np.exp(-t / 0.016)
    if bend_cents != 0.0:
        bend_shape = np.sin(np.pi * np.clip(t / min(dur * 0.85, 0.48), 0.0, 1.0)) ** 1.4
        cents += (0.55 * bend_cents) * bend_shape
    phase = 2.0 * np.pi * np.cumsum(f0 * (2.0 ** (cents / 1200.0))) / SR

    sig = np.zeros(n, dtype=np.float64)
    if harmonic:
        # Keep warm fundamental so harmonic ornaments shimmer transparently without octave harshness
        partials = [
            (1.0, 0.88, 1.05, 3.0),
            (2.0, 0.38, 1.50, 4.2),
            (3.0, 0.11, 2.30, 6.0),
        ]
    else:
        partials = [
            (1.0, 1.00, 1.20, 3.2),
            (2.0, 0.48, 1.75, 4.6),
            (3.0, 0.24, 2.55, 6.4),
            (4.0, 0.11, 3.60, 8.8),
            (5.0, 0.045, 5.00, 11.5),
        ]

    for k, amp, dec_slow, dec_fast in partials:
        if k * f0 < 9500.0:
            phi0 = RNG.uniform(0.0, 2.0 * np.pi)
            att_k = np.clip((t - (k - 1) * 0.0005) / (0.0045 + 0.0009 * k), 0.0, 1.0)
            env_k = 0.40 * np.exp(-t * dec_fast) + 0.60 * np.exp(-t * dec_slow)
            sig += amp * np.sin(k * phase + phi0) * env_k * att_k

    # Delicate fingertip/plectrum transient (warm mid-presence, not piercing)
    pn = min(n, int(0.014 * SR))
    plec = RNG.standard_normal(pn) * np.exp(-np.arange(pn) / (0.0028 * SR))
    plec = filt(plec, [650.0, 2500.0], "bandpass", 2)
    sig[:pn] += plec * (0.16 * vel)

    # Warm paulownia soundboard resonance & smooth top-end roll-off
    res = filt(sig, [220.0, 440.0], "bandpass", 2) * 0.28
    sig = filt(sig + res, 3500.0, "low", 2)
    rel_env = np.where(t <= dur, 1.0, np.exp(-(t - dur) / (0.34 if harmonic else 0.26)))
    return sig * rel_env * (0.30 * vel)


def synth_rhodes(midi, dur_beats, vel=0.65):
    f0 = midi_to_hz(midi)
    dur = max(0.15, dur_beats * BEAT_SEC)
    n = int((dur + 0.45) * SR)
    t = np.arange(n, dtype=np.float64) / SR
    w = 2.0 * np.pi * f0 * t

    # Warm tonebar + velocity-sensitive bell tine
    tone = (
        1.00 * np.sin(w) * np.exp(-t * 1.15)
        + 0.34 * np.sin(2.0 * w) * np.exp(-t * 1.85)
        + 0.11 * np.sin(3.0 * w) * np.exp(-t * 2.90)
    )
    tine_amt = 0.18 + 0.38 * (vel ** 1.4)
    tine = tine_amt * (
        0.70 * np.sin(7.02 * w) * np.exp(-t * 16.0)
        + 0.30 * np.sin(14.08 * w) * np.exp(-t * 28.0)
    )
    sig = np.tanh((tone + tine) * (1.05 + 0.35 * vel))
    att = np.clip(t / 0.007, 0.0, 1.0)
    rel = np.where(t <= dur, 1.0, np.exp(-(t - dur) / 0.11))
    return sig * att * rel * (0.135 * vel)


def synth_bass(midi, dur_beats, vel=0.80):
    f0 = midi_to_hz(midi)
    dur = max(0.16, dur_beats * BEAT_SEC)
    n = int((dur + 0.22) * SR)
    t = np.arange(n, dtype=np.float64) / SR

    cents = 26.0 * np.exp(-t / 0.026)
    phase = 2.0 * np.pi * np.cumsum(f0 * (2.0 ** (cents / 1200.0))) / SR

    # Strong fundamental + 2nd/3rd harmonics so small speakers clearly reproduce bass pitch
    sig = (
        1.00 * np.sin(phase) * np.exp(-t * 1.65)
        + 0.56 * np.sin(2.0 * phase) * np.exp(-t * 2.50)
        + 0.26 * np.sin(3.0 * phase) * np.exp(-t * 4.20)
        + 0.13 * np.sin(4.0 * phase) * np.exp(-t * 6.80)
    )
    pn = min(n, int(0.016 * SR))
    thump = filt(RNG.standard_normal(pn), [140.0, 750.0], "bandpass", 2)
    sig[:pn] += thump * np.exp(-np.arange(pn) / (0.004 * SR)) * (0.35 * vel)

    sig = np.tanh(sig * 1.35)
    presence = filt(sig, [550.0, 1150.0], "bandpass", 2) * 0.28
    att = np.clip(t / 0.008, 0.0, 1.0)
    rel = np.where(t <= dur, 1.0, np.exp(-(t - dur) / 0.065))
    return (sig + presence) * att * rel * (0.36 * vel)


def synth_drum(kind, vel=0.75):
    if kind == "kick":
        n = int(0.32 * SR)
        t = np.arange(n, dtype=np.float64) / SR
        freq = 50.0 + 58.0 * np.exp(-t / 0.038)
        ph = 2.0 * np.pi * np.cumsum(freq) / SR
        body = (np.sin(ph) + 0.28 * np.sin(2.0 * ph) * np.exp(-t / 0.06)) * np.exp(-t / 0.115)
        beater = filt(RNG.standard_normal(n), [180.0, 620.0], "bandpass", 2) * np.exp(-t / 0.012) * 0.22
        return np.tanh((body + beater) * 1.25) * np.clip(t / 0.003, 0.0, 1.0) * (0.42 * vel)
    elif kind == "rim":
        n = int(0.14 * SR)
        t = np.arange(n, dtype=np.float64) / SR
        wood = (
            0.70 * np.sin(2.0 * np.pi * 830.0 * t) * np.exp(-t / 0.016)
            + 0.55 * np.sin(2.0 * np.pi * 1580.0 * t) * np.exp(-t / 0.011)
        )
        clk = filt(RNG.standard_normal(n), [900.0, 3400.0], "bandpass", 2) * np.exp(-t / 0.005) * 0.55
        return (wood + clk) * np.clip(t / 0.001, 0.0, 1.0) * (0.24 * vel)
    elif kind == "brush_tap":
        n = int(0.22 * SR)
        t = np.arange(n, dtype=np.float64) / SR
        nz = filt(RNG.standard_normal(n), [1100.0, 5400.0], "bandpass", 2)
        env = np.clip(t / 0.009, 0.0, 1.0) * np.exp(-t / 0.062)
        return nz * env * (0.20 * vel)
    elif kind == "brush_swish":
        n = int(0.36 * SR)
        t = np.arange(n, dtype=np.float64) / SR
        nz = filt(RNG.standard_normal(n), [1600.0, 6200.0], "bandpass", 2)
        env = np.sin(np.pi * np.clip(t / 0.26, 0.0, 1.0)) ** 1.6 * np.exp(-t / 0.22)
        return nz * env * (0.14 * vel)
    else:  # shaker
        n = int(0.085 * SR)
        t = np.arange(n, dtype=np.float64) / SR
        nz = filt(RNG.standard_normal(n), [4200.0, 9200.0], "bandpass", 2)
        env = np.clip(t / 0.014, 0.0, 1.0) * np.exp(-t / 0.022)
        return nz * env * (0.12 * vel)


def stereo_chorus(stereo_in, rate=0.38, depth_ms=3.0, base_ms=10.5, mix=0.35):
    n = stereo_in.shape[1]
    idx = np.arange(n, dtype=np.float64)
    cycles = max(1, int(round(rate * TOTAL_SEC)))
    phase = 2.0 * np.pi * cycles * idx / n
    d_l = (base_ms + depth_ms * np.sin(phase)) * 0.001 * SR
    d_r = (base_ms + depth_ms * np.cos(phase)) * 0.001 * SR
    pad_l = np.concatenate([stereo_in[0], stereo_in[0, :2]])
    pad_r = np.concatenate([stereo_in[1], stereo_in[1, :2]])
    wet_l = np.interp((idx - d_l) % n, np.arange(n + 2), pad_l)
    wet_r = np.interp((idx - d_r) % n, np.arange(n + 2), pad_r)
    out = np.empty_like(stereo_in)
    out[0] = stereo_in[0] * (1.0 - 0.45 * mix) + wet_r * mix
    out[1] = stereo_in[1] * (1.0 - 0.45 * mix) + wet_l * mix
    return out


def circular_reverb(stereo_in, wet=0.18):
    ir_len = int(1.30 * SR)
    t = np.arange(ir_len, dtype=np.float64) / SR
    ir = np.zeros((2, ir_len), dtype=np.float64)
    taps_l = [(0.011, 0.42), (0.023, -0.34), (0.037, 0.26), (0.053, -0.20), (0.071, 0.15)]
    taps_r = [(0.014, 0.40), (0.027, -0.32), (0.041, 0.24), (0.059, -0.19), (0.076, 0.14)]
    for dt, g in taps_l:
        ir[0, int(dt * SR)] += g
    for dt, g in taps_r:
        ir[1, int(dt * SR)] += g
    tail_l = RNG.standard_normal(ir_len) * np.exp(-t * 5.9) * 0.08
    tail_r = RNG.standard_normal(ir_len) * np.exp(-t * 5.8) * 0.08
    tail_l[:int(0.018 * SR)] = 0.0
    tail_r[:int(0.018 * SR)] = 0.0
    ir[0] += filt(tail_l, 4100.0, "low", 2)
    ir[1] += filt(tail_r, 4000.0, "low", 2)
    ir = filt(ir, 180.0, "high", 1)

    out = np.zeros_like(stereo_in)
    for ch in range(2):
        X = np.fft.rfft(stereo_in[ch], n=TOTAL_SAMPLES)
        H = np.fft.rfft(ir[ch], n=TOTAL_SAMPLES)
        out[ch] = np.fft.irfft(X * H, n=TOTAL_SAMPLES)
    return out * wet


def build_song():
    nylon_bus = np.zeros((2, TOTAL_SAMPLES), dtype=np.float64)
    orient_bus = np.zeros((2, TOTAL_SAMPLES), dtype=np.float64)
    rhodes_bus = np.zeros((2, TOTAL_SAMPLES), dtype=np.float64)
    bass_bus = np.zeros((2, TOTAL_SAMPLES), dtype=np.float64)
    drum_bus = np.zeros((2, TOTAL_SAMPLES), dtype=np.float64)

    # 32-bar harmonic progression: (bar, beat, dur, chord_notes, bass_root, bass_fifth)
    # Key: D Major / B Minor (A: 0-7, A': 8-15, B: 16-23, A'': 24-31)
    harmony = [
        # Section A (Bars 0-7)
        (0, 0.0, 4.0, [50, 54, 57, 61, 64], 38, 45),        # Dmaj9
        (1, 0.0, 4.0, [47, 51, 57, 62, 67], 35, 42),        # B7(b13)
        (2, 0.0, 4.0, [52, 55, 59, 62, 66], 40, 47),        # Em9
        (3, 0.0, 2.5, [45, 55, 61, 66], 33, 40),            # A13
        (3, 2.5, 1.5, [45, 55, 61, 64, 70], 33, 39),        # A7(b9)
        (4, 0.0, 4.0, [54, 57, 61, 64], 42, 37),            # F#m7
        (5, 0.0, 4.0, [47, 50, 54, 57, 61], 35, 42),        # Bm9
        (6, 0.0, 4.0, [52, 55, 59, 62, 66], 40, 47),        # Em9
        (7, 0.0, 2.0, [45, 55, 59, 62], 33, 40),            # A13sus4
        (7, 2.0, 2.0, [51, 55, 61, 65, 69], 39, 38),        # Eb9(#11) tritone sub
        # Section A' (Bars 8-15)
        (8, 0.0, 4.0, [50, 54, 57, 61, 64], 38, 45),        # Dmaj9
        (9, 0.0, 2.0, [49, 55, 59, 64], 37, 43),            # C#m7(b5)
        (9, 2.0, 2.0, [42, 52, 58, 62, 67], 42, 36),        # F#7(b13)
        (10, 0.0, 4.0, [47, 50, 54, 57, 61], 35, 42),       # Bm9
        (11, 0.0, 4.0, [52, 56, 62, 66, 70], 40, 47),       # E9(#11)
        (12, 0.0, 4.0, [43, 47, 54, 57, 62], 43, 38),       # Gmaj9
        (13, 0.0, 4.0, [43, 46, 52, 57, 62], 43, 38),       # Gm6 (borrowed iv6)
        (14, 0.0, 2.0, [54, 57, 61, 64], 42, 37),           # F#m7
        (14, 2.0, 2.0, [47, 51, 57, 60, 67], 35, 41),       # B7(b9)
        (15, 0.0, 2.0, [52, 55, 59, 62, 66], 40, 47),       # Em9
        (15, 2.0, 2.0, [45, 55, 61, 66], 33, 39),           # A13
        # Section B (Bars 16-23: B Minor / Teahouse spacious contrast)
        (16, 0.0, 4.0, [47, 57, 62, 64, 66], 35, 42),       # Bm11
        (17, 0.0, 4.0, [43, 47, 54, 57, 61], 43, 38),       # Gmaj7(#11)
        (18, 0.0, 4.0, [52, 55, 59, 62, 66], 40, 47),       # Em9
        (19, 0.0, 4.0, [42, 52, 58, 62, 67], 42, 37),       # F#7(b13)
        (20, 0.0, 4.0, [47, 50, 54, 57, 61], 35, 42),       # Bm9
        (21, 0.0, 4.0, [52, 56, 62, 66, 71], 40, 47),       # E7(9) Dorian
        (22, 0.0, 2.0, [43, 47, 54, 57, 62], 43, 38),       # Gmaj9
        (22, 2.0, 2.0, [42, 45, 52, 57, 61], 42, 41),       # F#m7
        (23, 0.0, 2.0, [52, 55, 62, 67], 40, 47),           # Em7
        (23, 2.0, 2.0, [45, 55, 61, 66, 70], 33, 39),       # A13(b9) fill into A''
        # Section A'' (Bars 24-31: Return + Chromatic Turnaround)
        (24, 0.0, 4.0, [50, 54, 57, 61, 64], 38, 45),       # Dmaj9
        (25, 0.0, 4.0, [47, 51, 57, 62, 67], 35, 42),       # B7(b13)
        (26, 0.0, 4.0, [52, 55, 59, 62, 66], 40, 47),       # Em9
        (27, 0.0, 4.0, [45, 55, 61, 66], 33, 40),           # A13
        (28, 0.0, 2.0, [54, 57, 61, 64], 42, 37),           # F#m7
        (28, 2.0, 2.0, [53, 56, 60, 63], 41, 36),           # Fm7 chromatic pass
        (29, 0.0, 2.0, [52, 55, 59, 62, 66], 40, 47),       # Em9
        (29, 2.0, 2.0, [51, 55, 61, 65, 69], 39, 46),       # Eb9(#11)
        (30, 0.0, 2.0, [50, 54, 57, 61, 64], 38, 45),       # Dmaj9
        (30, 2.0, 2.0, [47, 51, 57, 60, 67], 35, 41),       # B7(b9)
        (31, 0.0, 2.0, [52, 55, 59, 62, 66], 40, 47),       # Em9
        (31, 2.0, 2.0, [45, 55, 61, 66], 33, 39),           # A13 -> Bar 0 Dmaj9
    ]

    # Render Rhodes Bossa Comping & Walking/Bossa Bass
    for bar, b_start, dur, chord, r_bass, f_bass in harmony:
        # Sparse dreamy pad in first half of B (bars 16-19) for dynamic contrast
        if 16 <= bar <= 19:
            for idx_n, m in enumerate(chord):
                v = 0.46 + 0.05 * (idx_n == len(chord) - 1) + RNG.uniform(-0.03, 0.03)
                s = synth_rhodes(m, dur * 0.92, vel=v)
                add_pan(rhodes_bus, s, b2s(bar, b_start + idx_n * 0.03, 9.0), pan=-0.10)
            # Spacious half-note bass in 16-19
            add_pan(bass_bus, synth_bass(r_bass, 1.85, 0.72), b2s(bar, 0.0, 8.0), 0.0)
            add_pan(bass_bus, synth_bass(f_bass, 1.85, 0.66), b2s(bar, 2.0, 8.0), 0.0)
            continue

        if dur >= 3.5:
            # Classic Bossa 2-bar/1-bar syncopated comping: 1, 2&, 3&, (4&)
            hits = [(0.0, 1.15, 0.62), (1.5, 0.85, 0.54), (2.5, 1.25, 0.60)]
            if bar % 2 == 1:
                hits.append((3.5, 0.55, 0.48))
            for hb, hdur, hv in hits:
                for idx_n, m in enumerate(chord):
                    v = hv * (0.92 + 0.12 * (idx_n == len(chord) - 1)) + RNG.uniform(-0.03, 0.03)
                    add_pan(
                        rhodes_bus,
                        synth_rhodes(m, hdur, vel=v),
                        b2s(bar, hb + idx_n * 0.018, 11.0),
                        pan=-0.12,
                    )
            # Bossa root-fifth bass with chromatic pickup on 3&
            b_hits = [(0.0, 1.35, r_bass, 0.84), (1.5, 0.48, f_bass, 0.68), (2.0, 1.35, f_bass, 0.78), (3.5, 0.48, r_bass, 0.66)]
            for bb, bdur, bm, bv in b_hits:
                add_pan(bass_bus, synth_bass(bm, bdur, bv + RNG.uniform(-0.03, 0.03)), b2s(bar, bb, 9.0), 0.0)
        else:
            # Half-bar chord change
            hits = [(b_start, 1.10, 0.60), (b_start + 1.5, 0.52, 0.52)]
            for hb, hdur, hv in hits:
                for idx_n, m in enumerate(chord):
                    add_pan(
                        rhodes_bus,
                        synth_rhodes(m, hdur, vel=hv + RNG.uniform(-0.03, 0.03)),
                        b2s(bar, hb + idx_n * 0.016, 10.0),
                        pan=-0.12,
                    )
            add_pan(bass_bus, synth_bass(r_bass, 1.40, 0.82), b2s(bar, b_start, 8.0), 0.0)
            add_pan(bass_bus, synth_bass(f_bass, 0.48, 0.68), b2s(bar, b_start + 1.5, 8.0), 0.0)

    # Lead Melody & Counter-Lines: (bar, beat, dur, midi, vel, slide_from, harmonic)
    # Memorable D-major / B-minor pentatonic-jazz motif with rests & phrasing
    nylon_notes = [
        # --- Section A (Bars 0-7): Core Motif ---
        (0, 0.5, 0.75, 78, 0.76, None, False),   # F#5
        (0, 1.25, 0.75, 81, 0.80, None, False),  # A5
        (0, 2.0, 0.50, 83, 0.82, None, False),   # B5
        (0, 2.5, 0.50, 81, 0.75, None, False),   # A5
        (0, 3.0, 0.65, 78, 0.74, None, False),   # F#5
        (0, 3.65, 0.35, 76, 0.68, None, False),  # E5
        (1, 0.0, 1.35, 74, 0.78, 76, False),     # D5 (slide from E5)
        (1, 2.0, 0.50, 71, 0.68, None, False),   # B4
        (1, 2.5, 0.50, 74, 0.73, None, False),   # D5
        (1, 3.0, 0.60, 78, 0.77, None, False),   # F#5
        (1, 3.6, 0.40, 76, 0.70, None, False),   # E5
        (2, 0.0, 0.85, 79, 0.79, None, False),   # G5
        (2, 0.85, 0.55, 78, 0.74, None, False),  # F#5
        (2, 1.4, 0.55, 76, 0.72, None, False),   # E5
        (2, 2.0, 0.85, 74, 0.75, None, False),   # D5
        (2, 2.85, 0.45, 71, 0.67, None, False),  # B4
        (2, 3.3, 0.70, 74, 0.72, None, False),   # D5
        (3, 0.5, 0.50, 76, 0.72, None, False),   # E5
        (3, 1.0, 0.50, 79, 0.76, None, False),   # G5
        (3, 1.5, 0.85, 78, 0.78, None, False),   # F#5
        (3, 2.35, 0.55, 76, 0.71, None, False),  # E5
        (3, 2.9, 0.85, 73, 0.74, None, False),   # C#5 (rest after)
        # Second phrase of A (Bars 4-7)
        (4, 0.5, 0.65, 69, 0.70, None, False),   # A4
        (4, 1.15, 0.65, 74, 0.74, None, False),  # D5
        (4, 1.8, 0.45, 76, 0.75, None, False),   # E5
        (4, 2.25, 0.85, 78, 0.80, None, False),  # F#5
        (4, 3.1, 0.45, 81, 0.78, None, False),   # A5
        (4, 3.55, 0.45, 83, 0.80, None, False),  # B5
        (5, 0.0, 1.15, 86, 0.84, 83, False),     # D6 peak!
        (5, 1.15, 0.50, 83, 0.76, None, False),  # B5
        (5, 1.65, 0.50, 81, 0.74, None, False),  # A5
        (5, 2.15, 1.10, 78, 0.75, None, False),  # F#5 -> breathing rest
        (6, 0.5, 0.45, 76, 0.71, None, False),   # E5
        (6, 0.95, 0.45, 78, 0.74, None, False),  # F#5
        (6, 1.4, 0.75, 81, 0.78, None, False),   # A5
        (6, 2.15, 0.45, 78, 0.73, None, False),  # F#5
        (6, 2.6, 0.45, 76, 0.70, None, False),   # E5
        (6, 3.05, 0.55, 74, 0.72, None, False),  # D5
        (6, 3.6, 0.40, 71, 0.66, None, False),   # B4
        (7, 0.0, 1.55, 74, 0.76, None, False),   # D5 cadence + rest
        (7, 3.0, 0.50, 76, 0.68, None, False),   # pickup E5
        (7, 3.5, 0.50, 78, 0.72, None, False),   # pickup F#5

        # --- Section A' (Bars 8-15): Varied Motif + Gm6 Nostalgic Curve ---
        (8, 0.0, 0.75, 81, 0.80, None, False),   # A5
        (8, 0.75, 0.50, 83, 0.82, None, False),  # B5
        (8, 1.25, 0.85, 86, 0.85, 83, False),    # D6
        (8, 2.1, 0.50, 83, 0.77, None, False),   # B5
        (8, 2.6, 0.65, 81, 0.76, None, False),   # A5
        (8, 3.25, 0.75, 78, 0.74, None, False),  # F#5
        (9, 0.0, 0.85, 79, 0.76, None, False),   # G5
        (9, 0.85, 0.55, 78, 0.74, None, False),  # F#5
        (9, 1.4, 0.60, 76, 0.72, None, False),   # E5
        (9, 2.0, 0.90, 74, 0.75, None, False),   # D5
        (9, 2.9, 0.85, 73, 0.73, None, False),   # C#5
        (10, 0.5, 0.55, 74, 0.72, None, False),  # D5
        (10, 1.05, 0.55, 78, 0.76, None, False), # F#5
        (10, 1.6, 0.85, 81, 0.80, None, False),  # A5
        (10, 2.45, 0.55, 78, 0.75, None, False), # F#5
        (10, 3.0, 0.50, 76, 0.71, None, False),  # E5
        (10, 3.5, 0.50, 74, 0.70, None, False),  # D5
        (11, 0.0, 0.95, 71, 0.72, None, False),  # B4
        (11, 1.0, 0.50, 74, 0.72, None, False),  # D5
        (11, 1.5, 0.50, 76, 0.75, None, False),  # E5
        (11, 2.0, 0.85, 80, 0.79, 78, False),    # G#5 (Lydian color!)
        (11, 2.85, 0.55, 78, 0.75, None, False), # F#5
        (11, 3.4, 0.60, 76, 0.72, None, False),  # E5
        (12, 0.0, 0.85, 83, 0.81, None, False),  # B5
        (12, 0.85, 0.55, 81, 0.77, None, False), # A5
        (12, 1.4, 0.60, 78, 0.75, None, False),  # F#5
        (12, 2.0, 0.80, 74, 0.73, None, False),  # D5
        (12, 2.8, 0.55, 76, 0.74, None, False),  # E5
        (12, 3.35, 0.65, 78, 0.76, None, False), # F#5
        (13, 0.0, 1.05, 82, 0.83, 81, False),    # Bb5 over Gm6!
        (13, 1.05, 0.60, 81, 0.78, None, False), # A5
        (13, 1.65, 0.60, 79, 0.75, None, False), # G5
        (13, 2.25, 0.85, 78, 0.75, None, False), # F#5
        (13, 3.1, 0.75, 76, 0.71, None, False),  # E5
        (14, 0.5, 0.50, 74, 0.71, None, False),  # D5
        (14, 1.0, 0.50, 76, 0.73, None, False),  # E5
        (14, 1.5, 0.75, 78, 0.77, None, False),  # F#5
        (14, 2.25, 0.75, 81, 0.79, None, False), # A5
        (14, 3.0, 0.50, 79, 0.74, None, False),  # G5
        (14, 3.5, 0.50, 78, 0.73, None, False),  # F#5
        (15, 0.0, 0.75, 76, 0.73, None, False),  # E5
        (15, 0.75, 0.55, 74, 0.70, None, False), # D5
        (15, 1.3, 0.65, 71, 0.68, None, False),  # B4
        (15, 1.95, 1.15, 69, 0.70, None, False), # A4 -> rest into Bridge B

        # --- Section B (Bars 20-23): Nylon Warm Answer after Oriental Lead ---
        (20, 0.5, 0.55, 74, 0.73, None, False),  # D5
        (20, 1.05, 0.55, 76, 0.75, None, False), # E5
        (20, 1.6, 0.85, 78, 0.79, None, False),  # F#5
        (20, 2.45, 0.55, 81, 0.78, None, False), # A5
        (20, 3.0, 0.55, 83, 0.80, None, False),  # B5
        (20, 3.55, 0.45, 81, 0.75, None, False), # A5
        (21, 0.0, 0.95, 80, 0.79, 78, False),    # G#5
        (21, 0.95, 0.60, 78, 0.75, None, False), # F#5
        (21, 1.55, 0.65, 76, 0.73, None, False), # E5
        (21, 2.2, 0.85, 74, 0.72, None, False),  # D5
        (21, 3.05, 0.80, 71, 0.69, None, False), # B4
        (22, 0.5, 0.60, 74, 0.73, None, False),  # D5
        (22, 1.1, 0.60, 76, 0.75, None, False),  # E5
        (22, 1.7, 0.85, 78, 0.78, None, False),  # F#5
        (22, 2.55, 1.10, 81, 0.80, None, False), # A5
        (23, 0.0, 1.25, 79, 0.76, None, False),  # G5 -> rest for Oriental cascade

        # --- Section A'' (Bars 24-31): Theme Return + Harmonic Sparkles ---
        (24, 0.5, 0.75, 78, 0.78, None, False),  # F#5
        (24, 1.25, 0.75, 81, 0.82, None, False), # A5
        (24, 2.0, 0.50, 83, 0.84, None, False),  # B5
        (24, 2.5, 0.50, 81, 0.77, None, False),  # A5
        (24, 3.0, 0.65, 78, 0.75, None, False),  # F#5
        (24, 3.65, 0.35, 76, 0.70, None, False), # E5
        (25, 0.0, 1.35, 74, 0.80, 76, False),    # D5
        (25, 2.0, 0.50, 71, 0.70, None, False),  # B4
        (25, 2.5, 0.50, 74, 0.74, None, False),  # D5
        (25, 3.0, 0.60, 78, 0.78, None, False),  # F#5
        (25, 3.6, 0.40, 76, 0.72, None, False),  # E5
        (26, 0.0, 0.85, 79, 0.80, None, False),  # G5
        (26, 0.85, 0.55, 78, 0.75, None, False), # F#5
        (26, 1.4, 0.55, 76, 0.73, None, False),  # E5
        (26, 2.0, 0.85, 74, 0.76, None, False),  # D5
        (26, 2.85, 0.45, 71, 0.68, None, False), # B4
        (26, 3.3, 0.70, 74, 0.73, None, False),  # D5
        (27, 0.5, 0.50, 76, 0.73, None, False),  # E5
        (27, 1.0, 0.50, 79, 0.77, None, False),  # G5
        (27, 1.5, 0.85, 78, 0.79, None, False),  # F#5
        (27, 2.35, 0.55, 76, 0.72, None, False), # E5
        (27, 2.9, 0.85, 73, 0.75, None, False),  # C#5
        (28, 0.5, 0.60, 69, 0.71, None, False),  # A4
        (28, 1.1, 0.60, 74, 0.75, None, False),  # D5
        (28, 1.7, 0.50, 76, 0.76, None, False),  # E5
        (28, 2.2, 0.85, 78, 0.80, None, False),  # F#5
        (28, 3.05, 0.45, 80, 0.77, None, False), # G#5/Ab5 over Fm7
        (28, 3.5, 0.50, 83, 0.80, None, False),  # B5
        (29, 0.0, 1.05, 86, 0.84, 83, False),    # D6
        (29, 1.05, 0.55, 83, 0.77, None, False), # B5
        (29, 1.6, 0.55, 81, 0.75, None, False),  # A5
        (29, 2.15, 0.85, 79, 0.76, None, False), # G5
        (29, 3.0, 0.85, 78, 0.74, None, False),  # F#5
        (30, 0.5, 0.55, 78, 0.75, None, False),  # F#5
        (30, 1.05, 0.55, 76, 0.73, None, False), # E5
        (30, 1.6, 0.85, 74, 0.76, None, False),  # D5
        (30, 2.45, 0.55, 71, 0.70, None, False), # B4
        (30, 3.0, 0.85, 74, 0.74, None, False),  # D5
        (31, 0.5, 0.55, 76, 0.73, None, False),  # E5
        (31, 1.05, 0.55, 78, 0.76, None, False), # F#5
        (31, 1.6, 1.25, 81, 0.78, None, True),   # A5 natural harmonic bell before Bar 0!
    ]

    for bar, bt, dur, m, vel, s_from, harm in nylon_notes:
        sig = synth_nylon(m, dur, vel=vel + RNG.uniform(-0.025, 0.025), slide_from=s_from, harmonic=harm)
        add_pan(nylon_bus, sig, b2s(bar, bt, 12.0), pan=-0.18)

    # Oriental Plucked String (Guzheng/Pipa): Bridge B lead (16-19) + playful harmonic ornaments
    oriental_notes = [
        # Subtle teahouse ornaments in A & A'
        (1, 1.5, 0.85, 81, 0.52, 0.0, True),     # A5 harmonic ping
        (3, 3.5, 0.65, 85, 0.50, 0.0, True),     # C#6 harmonic
        (5, 3.0, 0.45, 78, 0.56, 45.0, False),   # F#5 pitch-bent accent
        (5, 3.5, 0.55, 81, 0.60, 0.0, False),    # A5
        (7, 2.0, 0.50, 81, 0.55, 0.0, True),     # A5 harmonic
        (7, 2.5, 0.55, 78, 0.52, 0.0, True),     # F#5 harmonic
        (9, 3.5, 0.55, 85, 0.54, 0.0, True),     # C#6 harmonic
        (13, 3.5, 0.55, 82, 0.58, -40.0, False), # Bb5 expressive release
        (15, 2.75, 0.40, 81, 0.58, 0.0, False),  # A5 pickup
        (15, 3.15, 0.40, 83, 0.62, 0.0, False),  # B5
        (15, 3.55, 0.45, 86, 0.65, 0.0, False),  # D6 into Bridge B!
        # Section B (Bars 16-19): Oriental string takes the spotlight!
        (16, 0.0, 1.25, 78, 0.78, 65.0, False),  # F#5 with upward Guzheng bend!
        (16, 1.5, 0.65, 81, 0.74, 0.0, False),   # A5
        (16, 2.25, 0.75, 83, 0.78, 0.0, False),  # B5
        (16, 3.0, 1.00, 86, 0.80, 0.0, False),   # D6
        (17, 0.25, 0.85, 85, 0.76, -35.0, False),# C#6 Lydian shimmer
        (17, 1.15, 0.65, 83, 0.73, 0.0, False),  # B5
        (17, 1.85, 0.75, 81, 0.72, 0.0, False),  # A5
        (17, 2.65, 1.10, 78, 0.74, 0.0, True),   # F#5 harmonic ring
        (18, 0.5, 0.55, 76, 0.70, 0.0, False),   # E5
        (18, 1.05, 0.55, 79, 0.74, 0.0, False),  # G5
        (18, 1.6, 0.65, 81, 0.76, 0.0, False),   # A5
        (18, 2.25, 0.75, 83, 0.79, 50.0, False), # B5 bend
        (18, 3.0, 0.50, 81, 0.73, 0.0, False),   # A5
        (18, 3.5, 0.50, 79, 0.71, 0.0, False),   # G5
        (19, 0.0, 1.35, 78, 0.78, 0.0, True),    # F#5 bell harmonic
        (19, 1.75, 0.65, 74, 0.72, 40.0, False), # D5 bend
        (19, 2.45, 0.65, 73, 0.70, 0.0, False),  # C#5
        (19, 3.15, 0.85, 71, 0.72, 0.0, False),  # B4
        # Bridge turnaround pentatonic cascade (Bar 23)
        (23, 1.75, 0.35, 86, 0.66, 0.0, False),  # D6
        (23, 2.1, 0.35, 83, 0.68, 0.0, False),   # B5
        (23, 2.45, 0.35, 81, 0.70, 0.0, False),  # A5
        (23, 2.8, 0.35, 78, 0.72, 0.0, False),   # F#5
        (23, 3.15, 0.40, 76, 0.70, 0.0, False),  # E5
        (23, 3.55, 0.45, 74, 0.68, 0.0, False),  # D5
        # Section A'' delicate harmonic echoes
        (25, 1.5, 0.90, 83, 0.55, 0.0, True),    # B5 harmonic
        (27, 3.5, 0.70, 81, 0.54, 0.0, True),    # A5 harmonic
        (30, 3.5, 0.60, 86, 0.56, 0.0, True),    # D6 harmonic
        (31, 2.85, 0.55, 81, 0.54, 0.0, True),   # A5 harmonic
        (31, 3.45, 0.65, 78, 0.56, 0.0, True),   # F#5 harmonic leading to Bar 0
    ]

    for bar, bt, dur, m, vel, bend, harm in oriental_notes:
        sig = synth_oriental(m, dur, vel=vel + RNG.uniform(-0.025, 0.025), bend_cents=bend, harmonic=harm)
        add_pan(orient_bus, sig, b2s(bar, bt, 11.0), pan=0.26)

    # Percussion: Soft Kick, Brush Rim/Tap, Wire Brush Swishes & 16th Shaker
    for bar in range(BARS):
        is_b_sparse = 16 <= bar <= 18
        # Bossa Kick: 1, 2&, 3, 4&
        if not is_b_sparse:
            for kb, kv in [(0.0, 0.80), (1.5, 0.62), (2.0, 0.74), (3.5, 0.60)]:
                add_pan(drum_bus, synth_drum("kick", kv + RNG.uniform(-0.03, 0.03)), b2s(bar, kb, 7.0), 0.0)
        else:
            add_pan(drum_bus, synth_drum("kick", 0.58), b2s(bar, 0.0, 7.0), 0.0)

        # Sparse, subtle brush swish accents leaving open space for tabletop card SFX
        if bar % 4 in (1, 3):
            add_pan(drum_bus, synth_drum("brush_swish", 0.18 + RNG.uniform(-0.02, 0.02)), b2s(bar, 3.0, 13.0), -0.14)
        if bar in (7, 15, 23, 31):
            add_pan(drum_bus, synth_drum("brush_swish", 0.15 + RNG.uniform(-0.02, 0.02)), b2s(bar, 1.0, 13.0), -0.14)

        # Classic Bossa Cross-Stick / Brush Tap pattern (2-bar clave feel)
        if not is_b_sparse:
            if bar % 2 == 0:
                rim_hits = [(0.0, 0.68), (1.5, 0.62), (3.0, 0.72)]
            else:
                rim_hits = [(0.5, 0.60), (2.0, 0.70), (3.5, 0.62)]
            for rb, rv in rim_hits:
                kind = "brush_tap" if (bar >= 16 and bar <= 23) else "rim"
                add_pan(drum_bus, synth_drum(kind, rv + RNG.uniform(-0.03, 0.03)), b2s(bar, rb, 10.0), -0.10)

        # Transition fills at ends of 8-bar phrases (Bars 7, 15, 23, 31)
        if bar in (7, 15, 23, 31):
            for fb, fv in [(3.0, 0.58), (3.33, 0.66), (3.67, 0.76)]:
                add_pan(drum_bus, synth_drum("brush_tap", fv), b2s(bar, fb, 9.0), -0.08)

        # 16th-note Bossa Shaker (gentle, human dynamics, dropped in sparse bars 16-17)
        if bar not in (16, 17):
            sh_vels = [0.64, 0.34, 0.52, 0.38]
            for s16 in range(16):
                bt = s16 * 0.25
                sv = sh_vels[s16 % 4] * (0.82 if is_b_sparse else 1.0) + RNG.uniform(-0.04, 0.04)
                add_pan(drum_bus, synth_drum("shaker", sv), b2s(bar, bt, 11.0), 0.30)

    # Bus EQ & Stereo Processing
    def circ_filt(sig, cutoff, btype="low", order=2, pad=8192):
        nyq = 0.5 * SR
        wn = np.clip(np.asarray(cutoff, dtype=np.float64) / nyq, 1e-4, 0.999)
        sos = signal.butter(order, wn, btype=btype, output="sos")
        p = min(pad, sig.shape[-1] // 4)
        ext = np.concatenate([sig[..., -p:], sig], axis=-1)
        return signal.sosfilt(sos, ext, axis=-1)[..., p:]


    def peaking_eq(sig, f0, q, gain_db, pad=8192):
        a = 10.0 ** (gain_db / 40.0)
        w0 = 2.0 * np.pi * f0 / SR
        alpha = np.sin(w0) / (2.0 * q)
        cw = np.cos(w0)
        b0 = 1.0 + alpha * a
        b1 = -2.0 * cw
        b2 = 1.0 - alpha * a
        a0 = 1.0 + alpha / a
        a1 = -2.0 * cw
        a2 = 1.0 - alpha / a
        sos = np.array([[b0 / a0, b1 / a0, b2 / a0, 1.0, a1 / a0, a2 / a0]], dtype=np.float64)
        p = min(pad, sig.shape[-1] // 4)
        ext = np.concatenate([sig[..., -p:], sig], axis=-1)
        return signal.sosfilt(sos, ext, axis=-1)[..., p:]


    # Shape each bus with circularly continuous EQ so loop boundaries never click
    rhodes_bus = stereo_chorus(rhodes_bus, rate=0.32, depth_ms=3.4, base_ms=11.0, mix=0.42)
    rhodes_bus = circ_filt(circ_filt(rhodes_bus, 125.0, "high", 2), 5200.0, "low", 2)
    # Gentle pocket around 1.25 kHz on Rhodes so nylon & oriental leads breathe effortlessly
    rhodes_bus = peaking_eq(rhodes_bus, 1250.0, 1.1, -2.6)

    nylon_bus = circ_filt(circ_filt(nylon_bus, 110.0, "high", 2), 6800.0, "low", 2)
    orient_bus = circ_filt(circ_filt(orient_bus, 140.0, "high", 2), 7200.0, "low", 2)
    orient_bus = peaking_eq(orient_bus, 3100.0, 1.4, -2.2)

    bass_bus = circ_filt(circ_filt(bass_bus, 38.0, "high", 2), 1150.0, "low", 2)
    drum_bus = circ_filt(circ_filt(drum_bus, 45.0, "high", 2), 7800.0, "low", 2)

    # Balanced lounge mix: Rhodes & melodies breathe, bass & brushes support without masking
    dry = (
        nylon_bus * 1.00
        + orient_bus * 0.88
        + rhodes_bus * 1.06
        + bass_bus * 0.76
        + drum_bus * 0.54
    )

    # Natural teahouse room space via circular FFT reverb
    rev_send = nylon_bus * 0.90 + orient_bus * 1.00 + rhodes_bus * 0.78 + drum_bus * 0.14
    wet = circular_reverb(rev_send, wet=0.22)
    mix = dry + wet

    # Light tape saturation (preserving wide dynamics) + circular top-end smoothing
    mix = np.tanh(mix * 1.03) / np.tanh(1.03)
    mix = circ_filt(mix, 14000.0, "low", 2)

    # Smooth boundary-difference ramp (128 samples each side) preserving waveform phase
    seam_n = 128
    delta = mix[:, 0] - (2.0 * mix[:, -1] - mix[:, -2])
    taper = 0.5 * (1.0 + np.cos(np.pi * np.arange(seam_n, dtype=np.float64) / seam_n))
    mix[:, -seam_n:] += 0.5 * delta[:, None] * taper[::-1][None, :]
    mix[:, :seam_n] -= 0.5 * delta[:, None] * taper[None, :]

    # Calibrate integrated loudness to ~ -17.0 LUFS (ITU-R BS.1770 K-weighted) with natural dynamics
    b_shelf = np.array([1.53512485958697, -2.69169618940638, 1.19839281085285], dtype=np.float64)
    a_shelf = np.array([1.0, -1.69065929318241, 0.73248077421585], dtype=np.float64)
    b_rlb = np.array([1.0, -2.0, 1.0], dtype=np.float64)
    a_rlb = np.array([1.0, -1.99004745483398, 0.99007225036621], dtype=np.float64)
    kw = signal.lfilter(b_rlb, a_rlb, signal.lfilter(b_shelf, a_shelf, mix, axis=-1), axis=-1)

    blk = int(0.40 * SR)
    hop = int(0.10 * SR)
    n_blk = (kw.shape[1] - blk) // hop + 1
    idx_blk = np.arange(blk)[None, :] + (np.arange(n_blk) * hop)[:, None]
    blk_pow = np.mean(kw[0][idx_blk] ** 2 + kw[1][idx_blk] ** 2, axis=1)
    blk_lufs = -0.691 + 10.0 * np.log10(np.maximum(blk_pow, 1e-12))
    g1 = blk_pow[blk_lufs > -70.0]
    if len(g1) > 0:
        rel_thresh = -0.691 + 10.0 * np.log10(np.mean(g1)) - 10.0
        g2 = blk_pow[blk_lufs > rel_thresh]
        cur_lufs = -0.691 + 10.0 * np.log10(np.mean(g2) if len(g2) > 0 else np.mean(g1))
    else:
        cur_lufs = -17.0

    mix *= 10.0 ** ((-17.0 - cur_lufs) / 20.0)

    # Gentle transparent peak guard at -1.5 dBFS (no brickwall squashing)
    ceil = 10.0 ** (-1.5 / 20.0)
    knee = 0.72
    abs_m = np.abs(mix)
    over = abs_m > knee
    if np.any(over):
        excess = (abs_m[over] - knee) / (ceil - knee)
        shaped = knee + (ceil - knee) * np.tanh(excess)
        mix[over] = np.sign(mix[over]) * shaped

    # Write 44100 Hz Stereo 16-bit PCM WAV
    os.makedirs("qa", exist_ok=True)
    pcm = np.clip(np.round(mix.T * 32767.0), -32768, 32767).astype(np.int16)
    with wave.open("qa/jade.wav", "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm.tobytes())


if __name__ == "__main__":
    build_song()
