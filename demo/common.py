"""Shared helpers for the demo pipeline: paths, the scene file, and text wrapping.

Stdlib only. The scene file demo/scenes.json is the one source of truth for the narration,
the commands,
the driver actions. Every other script reads it through load_scenes().
"""

from __future__ import annotations

import json
import textwrap
from pathlib import Path

DEMO = Path(__file__).resolve().parent
ROOT = DEMO.parent
SCENES_FILE = DEMO / "scenes.json"
OUT = DEMO / "out"
WORK = OUT / "work"
AUDIO = OUT / "audio"
GAP_S = 0.4  # silence after each narration sentence (owner brief: 0.4 s gaps)
CLIENTS = ("web", "terminal")
ACTION_TYPES = {
    "web": ("none", "open", "connect", "type", "press", "click", "wait_text"),
    "terminal": ("none", "keys", "wait_text", "paste"),
}
SUB_LINE_CHARS = 42  # max characters per subtitle line (owner brief)
SUB_LINES = 2  # max lines of explanation text per subtitle
TITLE_CARD_S = 1.5  # title card between scenes (owner brief)


class SceneError(ValueError):
    """A scene file that breaks the schema. The message names the scene and the step."""


def load_scenes(path: Path = SCENES_FILE) -> dict:
    """Read and check scenes.json. Raises SceneError on the first problem found."""
    data = json.loads(path.read_text(encoding="utf-8"))
    validate(data)
    return data


def validate(data: dict) -> None:
    """Check the shape of the scene file. Command names are checked in demo/test_scenes.py."""
    scenes = data.get("scenes")
    if not isinstance(scenes, list) or not scenes:
        raise SceneError("scenes must be a non-empty list")
    seen: set[str] = set()
    for scene in scenes:
        sid = scene.get("id", "")
        if not sid or sid in seen:
            raise SceneError(f"scene id missing or repeated: {sid!r}")
        seen.add(sid)
        if scene.get("client") not in CLIENTS:
            raise SceneError(f"{sid}: client must be web or terminal")
        if not scene.get("title"):
            raise SceneError(f"{sid}: title missing")
        steps = scene.get("steps")
        if not isinstance(steps, list) or not steps:
            raise SceneError(f"{sid}: steps must be a non-empty list")
        for i, step in enumerate(steps):
            where = f"{sid} step {i}"
            if not step.get("say"):
                raise SceneError(f"{where}: say missing")
            if "command" not in step:
                raise SceneError(f"{where}: command missing (use null for none)")
            if not isinstance(step.get("hold"), (int, float)) or step["hold"] <= 0:
                raise SceneError(f"{where}: hold must be a positive number of seconds")
            action = step.get("action") or {}
            kind = action.get("type")
            if kind not in ACTION_TYPES[scene["client"]]:
                raise SceneError(f"{where}: action type {kind!r} not allowed for {scene['client']}")
            if bool(step.get("practice")) != (i == len(steps) - 1):
                raise SceneError(
                    f"{where}: the last step of a scene must be the practice step, and only it"
                )
        if steps[-1].get("action", {}).get("type") != "none":
            raise SceneError(f"{sid}: the practice step must have action none")
        if not steps[-1].get("check"):
            raise SceneError(f"{sid}: the practice step needs a check (what the viewer should see)")


def wrap_say(text: str) -> list[str]:
    """Wrap an explanation into at most SUB_LINES lines of SUB_LINE_CHARS characters.
    Longer text is cut with an ellipsis."""
    lines = textwrap.wrap(text, width=SUB_LINE_CHARS)
    if len(lines) > SUB_LINES:
        lines = lines[:SUB_LINES]
        lines[-1] = textwrap.shorten(lines[-1] + " ...", width=SUB_LINE_CHARS, placeholder="...")
    return lines


def command_line(step: dict) -> str:
    """The text of the command card: TYPE: <command>, or WATCH when the step names no command."""
    command = step.get("command")
    if command is None:
        return "WATCH"
    if step.get("practice"):
        return f"PRACTICE: {command}"
    return f"TYPE: {command}"


def selected(data: dict, only: str | None) -> list[dict]:
    """The scenes to build. only is a comma list of scene ids, or None for all."""
    scenes = data["scenes"]
    if not only:
        return scenes
    wanted = [s.strip() for s in only.split(",") if s.strip()]
    known = {s["id"] for s in scenes}
    missing = [s for s in wanted if s not in known]
    if missing:
        raise SceneError(f"unknown scene ids: {', '.join(missing)}")
    return [s for s in scenes if s["id"] in wanted]
