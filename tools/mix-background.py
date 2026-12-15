from pathlib import Path
import subprocess
import tempfile
import wave
import numpy as np

ROOT_DIR = Path(__file__).resolve().parent.parent
SRC_WAV = ROOT_DIR / "qa" / "audio-sources" / "coffee.wav"
OUT_MP3 = ROOT_DIR / "audio" / "coffee-house.mp3"

SAMPLE_RATE = 44100
CHANNELS = 2
LOOP_END_SEC = 149.0
CROSSFADE_SEC = 0.3
SOURCE_LUFS = -18.2
TARGET_LUFS = -20.0
GAIN_DB = TARGET_LUFS - SOURCE_LUFS


def load_stereo_wav(path: Path) -> tuple[np.ndarray, int]:
    with wave.open(str(path), "rb") as wf:
        channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        rate = wf.getframerate()
        n_frames = wf.getnframes()
        if channels != CHANNELS or sampwidth != 2 or rate != SAMPLE_RATE:
            raise ValueError(
                f"Expected 44.1kHz 16-bit stereo WAV, got {rate}Hz {sampwidth * 8}-bit {channels}ch"
            )
        raw = wf.readframes(n_frames)
    samples = np.frombuffer(raw, dtype="<i2").reshape(-1, CHANNELS)
    return samples.astype(np.float64) / 32768.0, rate


def build_loop_track(audio: np.ndarray, rate: int) -> np.ndarray:
    loop_end = int(round(LOOP_END_SEC * rate))
    fade_len = int(round(CROSSFADE_SEC * rate))
    if audio.shape[0] < loop_end + fade_len:
        raise ValueError("Source audio is shorter than loop boundary plus crossfade")

    body = audio[:loop_end].copy()
    tail_spill = audio[loop_end : loop_end + fade_len]

    theta = np.linspace(0.0, np.pi * 0.5, fade_len, dtype=np.float64)[:, None]
    fade_in = np.sin(theta) ** 2
    fade_out = np.cos(theta) ** 2
    body[:fade_len] = body[:fade_len] * fade_in + tail_spill * fade_out

    gain = 10.0 ** (GAIN_DB / 20.0)
    return np.clip(body * gain, -1.0, 1.0)


def save_wav_16bit(path: Path, audio: np.ndarray, rate: int) -> None:
    pcm = np.rint(np.clip(audio, -1.0, 1.0) * 32767.0).astype("<i2")
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(CHANNELS)
        wf.setsampwidth(2)
        wf.setframerate(rate)
        wf.writeframes(pcm.tobytes())


def encode_mp3(wav_path: Path, mp3_path: Path) -> None:
    mp3_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg",
        "-y",
        "-i",
        str(wav_path),
        "-vn",
        "-codec:a",
        "libmp3lame",
        "-b:a",
        "160k",
        "-ar",
        str(SAMPLE_RATE),
        "-ac",
        str(CHANNELS),
        "-write_xing",
        "1",
        "-id3v2_version",
        "3",
        "-metadata",
        "title=Coffee House Bump",
        "-metadata",
        "artist=OatCog",
        str(mp3_path),
    ]
    subprocess.run(cmd, check=True)


def main() -> None:
    audio, rate = load_stereo_wav(SRC_WAV)
    processed = build_loop_track(audio, rate)
    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp_wav = Path(tmp_dir) / "coffee-house-loop.wav"
        save_wav_16bit(tmp_wav, processed, rate)
        encode_mp3(tmp_wav, OUT_MP3)


if __name__ == "__main__":
    main()
