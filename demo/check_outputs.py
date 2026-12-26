"""Quality checks of the demo outputs. Stdlib plus ffprobe. Run after assemble.py.

Usage: python3 demo/check_outputs.py. Checks: the video streams (ffprobe), the SRT and VTT files
(order, no overlap, line length, at most 2 lines of explanation), the VTT matches the SRT, and no
12-digit number in the text files of the demo. The token is checked by the drivers while they run:
they stop when it shows on the page or the screen.
"""

from __future__ import annotations

import json
import re
import subprocess
import sys

from common import OUT, ROOT, SUB_LINE_CHARS, SUB_LINES, WORK
from masking import leaks

MOVIE = OUT / "cerberus-console-demo.mp4"
SRT = OUT / "subtitles.srt"
VTT = OUT / "subtitles.vtt"
TIME = re.compile(r"(\d{2}):(\d{2}):(\d{2})[,.](\d{3}) --> (\d{2}):(\d{2}):(\d{2})[,.](\d{3})")


def seconds(h: str, m: str, s: str, ms: str) -> float:
    return int(h) * 3600 + int(m) * 60 + int(s) + int(ms) / 1000


def parse_srt(text: str) -> list[tuple[float, float, list[str]]]:
    cues = []
    for block in re.split(r"\n\s*\n", text.strip()):
        lines = block.splitlines()
        match = TIME.search(lines[1]) if len(lines) > 1 else None
        if not match:
            raise SystemExit(f"bad SRT cue: {block[:60]!r}")
        start = seconds(*match.groups()[:4])
        end = seconds(*match.groups()[4:])
        cues.append((start, end, lines[2:]))
    return cues


def probe() -> dict:
    result = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration,size:stream="
            "codec_name,codec_type,width,height,r_frame_rate,sample_rate,channels",
            "-of",
            "json",
            str(MOVIE),
        ],
        check=True,
        capture_output=True,
        text=True,
    )
    return json.loads(result.stdout)


def problems_for(cues: list[tuple[float, float, list[str]]]) -> list[str]:
    bad = []
    last_end = 0.0
    for n, (start, end, lines) in enumerate(cues, 1):
        if start < last_end - 1e-6:
            bad.append(f"cue {n}: starts before the previous cue ends")
        if end <= start:
            bad.append(f"cue {n}: ends before it starts")
        last_end = end
        if len(lines) < 2:
            bad.append(f"cue {n}: no explanation line")
        for line in lines:
            if len(line) > SUB_LINE_CHARS:
                bad.append(f"cue {n}: line of {len(line)} characters")
        if len(lines) - 1 > SUB_LINES:
            bad.append(f"cue {n}: explanation has more than {SUB_LINES} lines")
    return bad


def main() -> int:
    failures: list[str] = []
    info = probe()
    streams = {s["codec_type"]: s for s in info["streams"]}
    video, audio = streams.get("video", {}), streams.get("audio", {})
    if (
        video.get("codec_name"),
        video.get("width"),
        video.get("height"),
        video.get("r_frame_rate"),
    ) != ("h264", 1280, 720, "30/1"):
        failures.append(f"video stream is not H.264 1280x720 30 fps: {video}")
    if audio.get("codec_name") != "aac":
        failures.append(f"audio stream is not AAC: {audio}")
    print(
        f"ffprobe: duration {float(info['format']['duration']):.2f} s, "
        f"size {int(info['format']['size'])} bytes"
    )
    print(
        f"video: {video.get('codec_name')} {video.get('width')}x{video.get('height')} "
        f"{video.get('r_frame_rate')}; audio: {audio.get('codec_name')} "
        f"{audio.get('sample_rate')} Hz {audio.get('channels')} ch"
    )

    srt = parse_srt(SRT.read_text(encoding="utf-8"))
    failures += problems_for(srt)
    vtt_text = VTT.read_text(encoding="utf-8")
    if not vtt_text.startswith("WEBVTT"):
        failures.append("VTT has no WEBVTT header")
    vtt_times = re.findall(r"(\d{2}:\d{2}:\d{2})\.\d{3} --> (\d{2}:\d{2}:\d{2})\.\d{3}", vtt_text)
    srt_times = re.findall(
        r"(\d{2}:\d{2}:\d{2}),\d{3} --> (\d{2}:\d{2}:\d{2}),\d{3}", SRT.read_text(encoding="utf-8")
    )
    if vtt_times != srt_times:
        failures.append("VTT and SRT cue times differ")
    print(
        f"subtitles: {len(srt)} cues, monotonic, no overlap"
        if not failures
        else f"subtitles: {len(srt)} cues, problems below"
    )

    scanned = [
        SRT,
        VTT,
        ROOT / "demo" / "scenes.json",
        *sorted(WORK.rglob("pagetext-*.txt")),
        *sorted(WORK.rglob("pane-text.txt")),
    ]
    for path in scanned:
        if path.exists() and leaks(path.read_text(encoding="utf-8", errors="replace")):
            failures.append(f"id or 12-digit number in {path.name}")
    print(f"id and number scan: {len(scanned)} text files, none allowed (masking.py rule)")

    for line in failures:
        print(f"FAIL: {line}")
    if not failures:
        print("quality checks: all passed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
