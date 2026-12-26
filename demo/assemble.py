"""Step 4 of the demo pipeline: build the video, the subtitle files and the mixed narration.

Usage (from the repo root): .venv-demo/bin/python demo/assemble.py [--only s02,t03]

Inputs: demo/scenes.json, demo/out/audio (from tts.py) and demo/out/work (from the two drivers).
Outputs in demo/out: cerberus-console-demo.mp4 (H.264, AAC, 1280x720, 30 fps), subtitles.srt and
subtitles.vtt. Subtitles are burned in with the ffmpeg `subtitles` filter (libass), so they do not
depend on the player.
The layout: the picture in the top 576 pixels, the subtitle bar in the bottom 144 pixels.
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import wave
from pathlib import Path

from common import (
    AUDIO,
    OUT,
    SUB_LINE_CHARS,
    TITLE_CARD_S,
    WORK,
    SceneError,
    command_line,
    load_scenes,
    selected,
    wrap_say,
)
from masking import leaks
from PIL import Image, ImageDraw, ImageFont
from term_render import FONT_CANDIDATES, _find

BANNER_TEXT = "SCRIPTED FAKE MODEL"  # on every scene: the model is a fake
BANNER_FONT_CANDIDATES = ("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",)
BANNER_PX = 20  # the text size (owner brief: 20 px)
BANNER_RIGHT = 1256  # the text is anchored at the right, at this x (the frame is 1280 wide)
BANNER_TOP = 590  # in the subtitle bar (576 to 720), at the right: the picture is never covered
BANNER_H = 34
BANNER_PAD = 12  # the black box has this much space on each side of the text
BANNER_YELLOW = "0xFFD000"
MASK_FILL = "0x1d2735"  # a visible slate area where the composer is hidden (not the page colour)
PAGE_H = 720  # the web recording is 1280x720 (the page size)

FPS = 30
W, H = 1280, 720
PICTURE_H = 576
BAR_H = H - PICTURE_H
BAR_BG = (16, 20, 26)
BG = "0x0b0f14"
MOVIE = OUT / "cerberus-console-demo.mp4"
SRT = OUT / "subtitles.srt"
VTT = OUT / "subtitles.vtt"
MANIFEST = (
    OUT / "build-manifest.json"
)  # what was built, with the timings (read by the quality checks)


def ffmpeg(*args: str) -> None:
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args], check=True)


def timestamp(seconds: float, sep: str) -> str:
    ms = int(round(seconds * 1000))
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d}{sep}{ms:03d}"


def ass_safe(text: str) -> str:
    """Text for an ASS event: braces and backslashes would be read as tags, so they are replaced."""
    return text.replace("{", "(").replace("}", ")").replace("\\", "/")


def narration_seconds(manifest: dict, scene_id: str, index: int) -> float:
    return float(manifest[f"{scene_id}-{index:02d}"]["seconds"])


def cues_for(scene: dict, windows: list[dict], manifest: dict, offset: float) -> list[dict]:
    """One cue per step. The times start at offset seconds (the scene start on the video)."""
    cues = []
    for index, (step, window) in enumerate(zip(scene["steps"], windows, strict=True)):
        audio = narration_seconds(manifest, scene["id"], index)
        if (
            audio > window["end"] - window["start"] + 1e-6
        ):  # the card's rule: narration not longer than its window
            raise SceneError(
                f"{scene['id']} step {index}: narration {audio} s does not fit the window"
            )
        cues.append(
            {
                "start": offset + window["start"],
                "end": offset + window["end"],
                "command": command_line(step),
                "practice": bool(step.get("practice")),
                "lines": wrap_say(step["say"]),
                "audio": audio,
            }
        )
    return cues


def write_subtitles(cues: list[dict]) -> None:
    """The SRT and VTT files: one cue per step, the command card, then the explanation."""
    srt_lines: list[str] = []
    vtt_lines = ["WEBVTT", ""]
    for n, cue in enumerate(cues, 1):
        text = [cue["command"], *cue["lines"]]
        for line in text:
            if len(line) > SUB_LINE_CHARS:
                raise SceneError(f"subtitle line too long: {line!r}")
        srt_lines += [
            str(n),
            f"{timestamp(cue['start'], ',')} --> {timestamp(cue['end'], ',')}",
            *text,
            "",
        ]
        vtt_lines += [f"{timestamp(cue['start'], '.')} --> {timestamp(cue['end'], '.')}", *text, ""]
    SRT.write_text("\n".join(srt_lines), encoding="utf-8")
    VTT.write_text("\n".join(vtt_lines), encoding="utf-8")


ASS_STYLE_DEFAULT = (
    "Style: Default,DejaVu Sans,24,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,"
    "0,0,0,0,100,100,0,0,1,0,0,7,24,24,0,1"
)
ASS_STYLE_BANNER = (  # yellow text; the box and its border are drawn by banner_filter
    "Style: Banner,DejaVu Sans,20,&H0000FFFF,&H000000FF,&H00000000,&H00000000,"
    "1,0,0,0,100,100,0,0,1,0,0,9,0,0,0,1"
)


ASS_STYLE_FORMAT = (
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, "
    "BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, "
    "BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding"
)


def ass_file(scene: dict, cues: list[dict], local_cues: list[dict], path: Path) -> None:
    """The burned-in subtitles of one scene, on the scene clock (starts at 0)."""
    head = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {W}
PlayResY: {H}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
{ASS_STYLE_FORMAT}
{ASS_STYLE_DEFAULT}
{ASS_STYLE_BANNER}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    events = []
    end_of_scene = local_cues[-1]["end"] if local_cues else 0.0
    # The banner shows on every scene (the model is a fake in every scene).
    events.append(
        f"Dialogue: 1,{timestamp(0, '.')[:-1]},{timestamp(end_of_scene, '.')[:-1]},"
        "Banner,,0,0,0,,"
        f"{{\\pos({BANNER_RIGHT},{BANNER_TOP + 4})}}{BANNER_TEXT}"
    )
    for cue in local_cues:
        colour = "&H89D37B&" if cue["practice"] else "&H66D1FF&"
        command = ass_safe(cue["command"])
        lines = "\\N".join(ass_safe(line) for line in cue["lines"])
        text = (
            f"{{\\pos(24,{PICTURE_H + 10})\\an7}}"
            f"{{\\fnDejaVu Sans Mono\\fs22\\b1\\1c{colour}}}{command}"
            f"\\N{{\\fnDejaVu Sans\\fs24\\b0\\1c&HFFFFFF&}}{lines}"
        )
        events.append(
            f"Dialogue: 0,{timestamp(cue['start'], '.')[:-1]},{timestamp(cue['end'], '.')[:-1]},"
            f"Default,,0,0,0,,{text}"
        )
    path.write_text(head + "\n".join(events) + "\n", encoding="utf-8")


def make_bar(path: Path) -> None:
    """The subtitle bar: a plain dark band with a thin top line. The text is drawn by libass."""
    image = Image.new("RGB", (W, BAR_H), BAR_BG)
    ImageDraw.Draw(image).line([(0, 0), (W, 0)], fill=(70, 80, 92), width=2)
    image.save(path)


def make_title(path: Path, number: int, title: str) -> None:
    image = Image.new("RGB", (W, H), BG_RGB)
    draw = ImageDraw.Draw(image)
    big = ImageFont.truetype(_find(FONT_CANDIDATES), 44)
    small = ImageFont.truetype(_find(FONT_CANDIDATES), 24)
    draw.text((80, 250), f"Scene {number}", font=small, fill=(255, 209, 102))
    draw.text((80, 290), title, font=big, fill=(240, 240, 240))
    draw.text(
        (80, 380),
        "Practice video: the model is a scripted fake. Nothing is sent to AWS.",
        font=small,
        fill=(170, 180, 190),
    )
    image.save(path)


BG_RGB = (11, 15, 20)


def banner_filter() -> str:
    """The black box with a yellow border behind the banner text, at the top right of the picture.
    The text itself is drawn by libass (ASS_STYLE_BANNER), on top of this box."""
    font = ImageFont.truetype(_find(BANNER_FONT_CANDIDATES), BANNER_PX)
    text_w = int(round(font.getlength(BANNER_TEXT)))
    left = BANNER_RIGHT - text_w - BANNER_PAD
    box = f"x={left}:y={BANNER_TOP}:w={text_w + 2 * BANNER_PAD}:h={BANNER_H}"
    return f"drawbox={box}:color=black@1:t=fill,drawbox={box}:color={BANNER_YELLOW}:t=2"


def mask_filters(masks: list[dict]) -> str:
    """drawbox filters that cover the composer while a mask is open (a leading comma each).
    The web picture is 1024 wide at x 128 and 576 tall, so the page y (of 720) is scaled by 0.8."""
    parts = []
    for mask in masks:
        if mask.get("end") is None:
            raise SceneError("a mask has no end: the web driver did not close it")
        top = int(round(mask["top"] * PICTURE_H / PAGE_H))
        parts.append(
            f",drawbox=x=128:y={top}:w=1024:h={PICTURE_H - top}:color={MASK_FILL}:t=fill"
            f":enable='between(t,{mask['start']:.3f},{mask['end']:.3f})'"
        )
    return "".join(parts)


def scan_dumps() -> None:
    """Stop the build when a text dump still holds a hex run of 24 or more, or a 12-digit number."""
    for path in [*WORK.rglob("pane-text.txt"), *WORK.rglob("pagetext-*.txt")]:
        found = leaks(path.read_text(encoding="utf-8", errors="replace"))
        if found:
            raise SceneError(f"{path.name} holds {len(found)} id or number run(s): the build stops")


def scene_clip(scene: dict, entry: dict, bar: Path, work: Path) -> Path:
    """Build one scene clip (picture, bar, subtitles), as long as its last step window."""
    end = entry["steps"][-1]["end"]
    clip = work / f"clip-{scene['id']}.mp4"
    ass = work / f"subs-{scene['id']}.ass"
    if entry["client"] == "web":
        source = ["-ss", f"{entry['clipOffset']:.3f}", "-i", entry["video"]]
        picture = (
            f"[0:v]fps={FPS},scale=1024:{PICTURE_H}:flags=lanczos,"
            f"pad={W}:{H}:128:0:color={BG}{mask_filters(entry.get('masks', []))}[base]"
        )
    else:
        concat = work / f"frames-{scene['id']}.txt"
        frames = [(max(0.0, t), name) for t, name in entry["frames"] if t < end]
        lines = []
        for i, (t, name) in enumerate(frames):
            nxt = frames[i + 1][0] if i + 1 < len(frames) else end
            lines.append(f"file '{entry['dir'] / name}'")
            lines.append(f"duration {max(nxt - t, 0.001):.4f}")
        lines.append(f"file '{entry['dir'] / frames[-1][1]}'")
        concat.write_text("\n".join(lines) + "\n", encoding="utf-8")
        source = ["-f", "concat", "-safe", "0", "-i", str(concat)]
        picture = f"[0:v]fps={FPS},pad={W}:{H}:0:0:color={BG}[base]"
    ffmpeg(
        *source,
        "-i",
        str(bar),
        "-filter_complex",
        f"{picture};[base][1:v]overlay=0:{PICTURE_H}[ov];[ov]{banner_filter()},subtitles={ass.as_posix()}[v]",
        "-map",
        "[v]",
        "-t",
        f"{end:.3f}",
        "-r",
        str(FPS),
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "22",
        "-pix_fmt",
        "yuv420p",
        "-an",
        str(clip),
    )
    return clip


def title_clip(number: int, scene: dict, work: Path) -> Path:
    png = work / f"title-{number:02d}.png"
    make_title(png, number, scene["title"])
    clip = work / f"title-{number:02d}.mp4"
    ffmpeg(
        "-loop",
        "1",
        "-framerate",
        str(FPS),
        "-i",
        str(png),
        "-t",
        f"{TITLE_CARD_S}",
        "-vf",
        f"fps={FPS},format=yuv420p",
        "-r",
        str(FPS),
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "22",
        "-pix_fmt",
        "yuv420p",
        "-an",
        str(clip),
    )
    return clip


def mix_audio(placements: list[tuple[float, Path]], total: float, out: Path) -> None:
    """One mono track: each narration WAV starts at its time; the rest is silence."""
    rate = None
    channels = None
    sampwidth = None
    for _, path in placements:
        with wave.open(str(path), "rb") as wav:
            key = (wav.getframerate(), wav.getnchannels(), wav.getsampwidth())
        rate, channels, sampwidth = rate or key[0], channels or key[1], sampwidth or key[2]
        if key != (rate, channels, sampwidth):
            raise SceneError(f"{path.name} has another format than the first narration")
    frames = int(round(total * rate))
    buffer = bytearray(frames * channels * sampwidth)
    for start, path in placements:
        with wave.open(str(path), "rb") as wav:
            data = wav.readframes(wav.getnframes())
        offset = int(round(start * rate)) * channels * sampwidth
        end = min(len(buffer), offset + len(data))
        buffer[offset:end] = data[: end - offset]
    with wave.open(str(out), "wb") as wav:
        wav.setnchannels(channels)
        wav.setsampwidth(sampwidth)
        wav.setframerate(rate)
        wav.writeframes(bytes(buffer))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--only", help="comma list of scene ids that have a timeline; default all of them"
    )
    parser.add_argument("--out", type=Path, default=MOVIE, help="the video file")
    args = parser.parse_args()
    if shutil.which("ffmpeg") is None or shutil.which("ffprobe") is None:
        raise SystemExit("ffmpeg and ffprobe are needed")
    manifest = json.loads((AUDIO / "manifest.json").read_text(encoding="utf-8"))
    timelines: dict[str, dict] = {}
    web_path = WORK / "web" / "web-timeline.json"
    if web_path.exists():
        for entry in json.loads(web_path.read_text(encoding="utf-8")):
            entry["client"] = "web"
            entry["dir"] = WORK / "web"
            timelines[entry["id"]] = entry
    term_path = WORK / "terminal" / "terminal-timeline.json"
    if term_path.exists():
        for entry in json.loads(term_path.read_text(encoding="utf-8")):
            entry["client"] = "terminal"
            entry["dir"] = WORK / "terminal" / entry["id"] / "frames"
            timelines[entry["id"]] = entry
    scenes = [s for s in selected(load_scenes(), args.only) if s["id"] in timelines]
    if not scenes:
        raise SystemExit("no scene has a timeline: run drive_web.py and drive_terminal.py first")
    scan_dumps()
    build = WORK / "assemble"
    build.mkdir(parents=True, exist_ok=True)
    bar = build / "bar.png"
    make_bar(bar)

    clips: list[Path] = []
    placements: list[tuple[float, Path]] = []
    all_cues: list[dict] = []
    clock = 0.0
    report = []
    for number, scene in enumerate(scenes, 1):
        entry = timelines[scene["id"]]
        if len(entry["steps"]) != len(scene["steps"]):
            raise SceneError(
                f"{scene['id']}: the timeline has {len(entry['steps'])} steps, "
                f"the scene has {len(scene['steps'])}"
            )
        clips.append(title_clip(number, scene, build))
        clock += TITLE_CARD_S
        windows = entry["steps"]
        cues = cues_for(scene, windows, manifest, 0.0)
        ass_file(scene, cues, cues, build / f"subs-{scene['id']}.ass")
        clips.append(scene_clip(scene, entry, bar, build))
        for index, window in enumerate(windows):
            placements.append(
                (clock + window["start"], AUDIO / manifest[f"{scene['id']}-{index:02d}"]["file"])
            )
        global_cues = cues_for(scene, windows, manifest, clock)
        all_cues.extend(global_cues)
        report.append(
            {
                "scene": scene["id"],
                "start": round(clock, 3),
                "seconds": round(windows[-1]["end"], 3),
            }
        )
        clock += windows[-1]["end"]
    write_subtitles(all_cues)

    listing = build / "clips.txt"
    listing.write_text("".join(f"file '{c}'\n" for c in clips), encoding="utf-8")
    video = build / "video.mp4"
    ffmpeg("-f", "concat", "-safe", "0", "-i", str(listing), "-c", "copy", str(video))
    audio = build / "narration.wav"
    mix_audio(placements, clock, audio)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg(
        "-i",
        str(video),
        "-i",
        str(audio),
        "-map",
        "0:v",
        "-map",
        "1:a",
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-t",
        f"{clock:.3f}",
        "-movflags",
        "+faststart",
        str(args.out),
    )
    MANIFEST.write_text(
        json.dumps({"total_seconds": round(clock, 3), "scenes": report}, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"video: {args.out} ({clock:.1f} s)")
    print(f"subtitles: {SRT}, {VTT}")


if __name__ == "__main__":
    main()
