"""Checks of demo/scenes.json against the real code. Run: python3 demo/test_scenes.py (stdlib only).

A scene that names a slash command, a leader letter or a key that the code does not have fails here.
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path

from common import ROOT, SceneError, load_scenes, validate, wrap_say

COMMANDS_TS = ROOT / "console" / "client-core" / "src" / "commands.ts"
KEYMAP_TS = ROOT / "console" / "client-core" / "src" / "keymap.ts"
LEADER_KEY = re.compile(r"^Ctrl\+L then (?P<letter>[a-z])$")
# Keys that the scenes may press. Each one comes from the console/tui or console/web README.
TUI_KEYS = {"Enter", "Escape", "Tab", "C-k", "C-l", "M-Enter", "Up", "Down"}
WEB_KEYS = {
    "Enter",
    "Escape",
    "Tab",
    "ArrowDown",
    "ArrowUp",
    "Control+K",
    "Control+L",
    "Shift+Enter",
    "Alt+Enter",
    "Alt+T",
    "Alt+W",
    "Alt+N",
    "Alt+P",
}
WEB_KEYS |= {f"Alt+{n}" for n in range(1, 9)}


def command_names() -> set[str]:
    return set(re.findall(r'name: "([a-z]+)"', COMMANDS_TS.read_text(encoding="utf-8")))


def leader_letters() -> set[str]:
    text = KEYMAP_TS.read_text(encoding="utf-8")
    block = text[text.index("export const LEADER_KEYS") :]
    block = block[: block.index("};")]
    return set(re.findall(r'"([a-z])"', block))


class SceneFileTests(unittest.TestCase):
    def setUp(self) -> None:
        self.data = load_scenes()

    def test_schema_loads(self) -> None:
        self.assertGreater(len(self.data["scenes"]), 0)

    def test_slash_commands_exist(self) -> None:
        names = command_names()
        for scene in self.data["scenes"]:
            for step in scene["steps"]:
                command = step.get("command") or ""
                if command.startswith("/"):
                    name = command[1:].split()[0]
                    self.assertIn(name, names, f"{scene['id']}: /{name} is not in commands.ts")

    def test_leader_keys_exist(self) -> None:
        letters = leader_letters()
        for scene in self.data["scenes"]:
            for step in scene["steps"]:
                command = step.get("command") or ""
                match = LEADER_KEY.match(command)
                if match:
                    self.assertIn(
                        match.group("letter"),
                        letters,
                        f"{scene['id']}: leader {match.group('letter')} is not in keymap.ts",
                    )

    def test_pressed_keys_exist(self) -> None:
        for scene in self.data["scenes"]:
            allowed = TUI_KEYS if scene["client"] == "terminal" else WEB_KEYS
            for step in scene["steps"]:
                action = step["action"]
                if action["type"] == "press":
                    for key in [action["key"], *action.get("then", [])]:
                        self.assertTrue(
                            key in WEB_KEYS or (len(key) == 1 and key.islower()),
                            f"{scene['id']}: key {key} is not a web key",
                        )
                if action["type"] == "keys":
                    for key in action.get("then", []):
                        letter = (
                            len(key) == 1 and key.islower()
                        )  # a leader letter, as in Ctrl+L then s
                        self.assertTrue(
                            key in allowed or letter,
                            f"{scene['id']}: key {key} is not a terminal key",
                        )

    def test_no_long_numbers_in_text(self) -> None:
        text = Path(ROOT / "demo" / "scenes.json").read_text(encoding="utf-8")
        self.assertIsNone(re.search(r"\d{12}", text), "scenes.json holds a 12-digit number")

    def test_subtitle_wrap_fits(self) -> None:
        for scene in self.data["scenes"]:
            for step in scene["steps"]:
                for line in wrap_say(step["say"]):
                    self.assertLessEqual(len(line), 42)

    def test_masks_open_and_close(self) -> None:
        for scene in self.data["scenes"]:
            open_masks = 0
            for step in scene["steps"]:
                mode = step["action"].get("mask")
                if mode == "start":
                    open_masks += 1
                elif mode == "end":
                    open_masks -= 1
                self.assertIn(open_masks, (0, 1), f"{scene['id']}: a mask is opened twice")
            self.assertEqual(open_masks, 0, f"{scene['id']}: a mask is not closed")

    def test_typed_session_ids_are_masked(self) -> None:
        for scene in self.data["scenes"]:
            for step in scene["steps"]:
                text = step["action"].get("text", "")
                if "{session:" in text:
                    self.assertEqual(
                        step["action"].get("mask"),
                        "start",
                        f"{scene['id']}: a typed session id must be hidden on the video",
                    )

    def test_bad_scene_is_refused(self) -> None:
        bad = {
            "scenes": [
                {
                    "id": "x",
                    "client": "web",
                    "title": "t",
                    "steps": [{"say": "s", "command": None, "action": {"type": "none"}, "hold": 1}],
                }
            ]
        }
        with self.assertRaises(SceneError):
            validate(bad)


if __name__ == "__main__":
    unittest.main()
