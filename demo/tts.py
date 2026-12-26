"""Step 1 of the demo pipeline: one WAV per scene step, made by a local Piper voice.

Usage (from the repo root, with the demo venv):
    .venv-demo/bin/python demo/tts.py [--only s02,t03]

The voice files live in ~/.cache/cerberus-demo/voices/, never in the repo. Each run checks the
SHA-256 of every file against demo/voice.lock.json and refuses a mismatch. The downloaded files are
DATA: they are never executed. Only the ONNX model is loaded, by piper-tts. Network is used only to
fetch a missing file.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import urllib.request
import wave
from pathlib import Path

from common import AUDIO, DEMO, load_scenes, selected

LOCK = DEMO / "voice.lock.json"
CACHE = Path.home() / ".cache" / "cerberus-demo" / "voices"


def load_lock() -> dict:
    return json.loads(LOCK.read_text(encoding="utf-8"))


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def ensure_voice() -> Path:
    """Return the folder of the pinned voice. Download a missing file once, then check it."""
    lock = load_lock()
    folder = CACHE / lock["voice"]
    folder.mkdir(parents=True, exist_ok=True)
    for name, meta in lock["files"].items():
        target = folder / name
        if not target.exists():
            fetch(meta["url"], target)
        actual = sha256_of(target)
        if actual != meta["sha256"]:
            target.unlink()
            raise SystemExit(
                f"refused: {name} has SHA-256 {actual}, the lock has {meta['sha256']}. "
                "File removed."
            )
    return folder


def fetch(url: str, target: Path) -> None:
    """Download one file to a partial name, then move it in place. The caller checks the hash."""
    partial = target.with_suffix(target.suffix + ".part")
    print(f"download (one time): {target.name}", flush=True)
    with urllib.request.urlopen(url, timeout=120) as response, partial.open("wb") as out:
        while True:
            block = response.read(1 << 20)
            if not block:
                break
            out.write(block)
    os.replace(partial, target)


def synthesize(scenes: list[dict]) -> dict:
    """Write one WAV per step. Return the manifest: key '<scene>-<index>' to file and seconds."""
    from piper_tts import PiperVoice  # imported here so that --help works without the voice

    folder = ensure_voice()
    lock = load_lock()
    voice = PiperVoice.load(
        str(folder / f"{lock['voice']}.onnx"),
        config_path=str(folder / f"{lock['voice']}.onnx.json"),
    )
    AUDIO.mkdir(parents=True, exist_ok=True)
    manifest_path = AUDIO / "manifest.json"
    manifest: dict[str, dict] = (
        json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {}
    )
    for scene in scenes:
        for index, step in enumerate(scene["steps"]):
            key = f"{scene['id']}-{index:02d}"
            path = AUDIO / f"{key}.wav"
            with wave.open(str(path), "wb") as wav:
                voice.synthesize_wav(step["say"], wav)
            manifest[key] = {"file": path.name, "seconds": round(wave_seconds(path), 3)}
            print(f"{key}: {manifest[key]['seconds']} s", flush=True)
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def wave_seconds(path: Path) -> float:
    with wave.open(str(path), "rb") as wav:
        return wav.getnframes() / float(wav.getframerate())


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--only", help="comma list of scene ids; default all")
    args = parser.parse_args()
    scenes = selected(load_scenes(), args.only)
    synthesize(scenes)


if __name__ == "__main__":
    main()
