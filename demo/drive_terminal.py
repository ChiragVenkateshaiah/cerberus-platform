"""Step 3 of the demo pipeline: drive the terminal client in tmux, render its screen to PNG frames.

Usage (from the repo root): .venv-demo/bin/python demo/drive_terminal.py [--only t03]

It starts the REAL investigator server on the FAKE model (never --bedrock, never --live) with a
throwaway HOME, then starts the real terminal client (console/tui, run with Bun) in a tmux
session of
its own socket. Keys are sent with `tmux send-keys`. The screen is captured with
`tmux capture-pane -p -e` about 10 times a second. A frame is rendered to PNG only when the screen
changed. Output: demo/out/work/terminal-timeline.json.
Each step lasts max(hold, narration + 0.4 s), or longer when its action takes longer.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shlex
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

from common import AUDIO, GAP_S, ROOT, WORK, load_scenes, selected
from drive_web import free_port, start_server, stop_server, wait_health
from masking import leaks, mask_plain
from term_render import render

TUI = ROOT / "console" / "tui"
CLIENT_CORE = ROOT / "console" / "client-core"
COLS = 120
ROWS = 32
AREA_H = 576  # the picture height; the subtitle bar takes the 144 pixels below it
CAPTURE_S = 0.1  # 10 frames a second (owner brief)
SGR = re.compile(r"\x1b\[[0-9;]*m")


class Pane:
    """One tmux session on its own socket, so that the demo never touches the user's tmux server."""

    def __init__(self, socket: str, session: str) -> None:
        self.socket = socket
        self.session = session

    def tmux(self, *args: str) -> str:
        result = subprocess.run(
            ["tmux", "-L", self.socket, *args], check=True, capture_output=True, text=True
        )
        return result.stdout

    def start(self, command: str) -> None:
        self.tmux(
            "new-session", "-d", "-s", self.session, "-x", str(COLS), "-y", str(ROWS), command
        )

    def capture(self) -> str:
        """The screen with colour codes, one line per row."""
        return self.tmux("capture-pane", "-p", "-e", "-t", self.session)

    def send_text(self, text: str) -> None:
        self.tmux("send-keys", "-t", self.session, "-l", text)

    def send_key(self, key: str) -> None:
        self.tmux("send-keys", "-t", self.session, key)

    def paste(self, text: str) -> None:
        """Paste a block with bracketed paste (-p): the client gets the line breaks in one paste."""
        self.tmux("set-buffer", "-b", "demo-paste", "--", text)
        self.tmux("paste-buffer", "-p", "-d", "-b", "demo-paste", "-t", self.session)

    def kill(self) -> None:
        subprocess.run(["tmux", "-L", self.socket, "kill-server"], capture_output=True, text=True)


class Recorder:
    """Keeps the capture loop and the frame list of one scene."""

    def __init__(self, pane: Pane, frames_dir: Path) -> None:
        self.pane = pane
        self.frames_dir = frames_dir
        self.frames: list[tuple[float, str]] = []
        self.last = None
        self.t0 = time.monotonic()
        self.next_at = self.t0

    def now(self) -> float:
        return time.monotonic() - self.t0

    def tick(self, until: float) -> None:
        """Capture the screen every CAPTURE_S seconds until the scene clock reaches until."""
        while self.now() < until:
            screen = self.pane.capture()
            if screen != self.last:
                path = self.frames_dir / f"f{len(self.frames):06d}.png"
                render(screen, path, COLS, ROWS, 1280, AREA_H)
                self.frames.append((round(self.now(), 3), path.name))
                self.last = screen
            self.next_at += CAPTURE_S
            time.sleep(max(0.0, self.next_at - time.monotonic()))

    def plain(self) -> str:
        return SGR.sub("", self.pane.capture())

    def wait_text(self, text: str, timeout: float = 30) -> None:
        deadline = self.now() + timeout
        while text not in self.plain():
            if self.now() > deadline:
                raise SystemExit(f"terminal: the text {text!r} did not show within {timeout} s")
            self.tick(self.now() + CAPTURE_S)


def newest_export(home: Path) -> str:
    """The file name (never the path) of the newest export of this throwaway HOME."""
    files = sorted(
        (home / ".cerberus" / "exports").glob("cerberus-export-*.txt"),
        key=lambda f: f.stat().st_mtime,
    )
    if not files:
        raise SystemExit(
            "terminal: no export file in the throwaway HOME (the /export step did not run)"
        )
    return files[-1].name


def run_action(rec: Recorder, action: dict, home: Path) -> None:
    kind = action["type"]
    if kind == "none":
        return
    if kind == "keys":
        text = action["text"]
        if "{export_name}" in text:
            text = text.replace("{export_name}", newest_export(home))
        for ch in text:
            rec.pane.send_text(ch)
            rec.tick(rec.now() + 0.06)  # typing pace, so the viewer can follow
        for key in action.get("then", []):
            rec.pane.send_key(key)
            rec.tick(rec.now() + 0.2)
        if "wait_text" in action:  # for a leader hint, which goes idle after two seconds
            rec.wait_text(action["wait_text"])
        return
    if kind == "wait_text":
        rec.wait_text(action["text"])
        return
    if kind == "paste":
        rec.pane.paste(action["text"])
        rec.tick(rec.now() + 0.3)
        return
    raise SystemExit(f"terminal: unknown action {kind!r}")


def write_run_wrapper(home: Path) -> Path:
    """A `cerberus-run` command in the throwaway HOME, for the real headless client."""
    bun = shutil.which("bun") or str(Path.home() / ".bun" / "bin" / "bun")
    folder = home / "bin"
    folder.mkdir(parents=True, exist_ok=True)
    wrapper = folder / "cerberus-run"
    client = CLIENT_CORE / "bin" / "cerberus-run.ts"
    wrapper.write_text(
        "#!/bin/sh\n"
        f'exec {shlex.quote(bun)} --conditions=browser {shlex.quote(str(client))} "$@"\n',
        encoding="utf-8",
    )
    wrapper.chmod(0o755)
    return folder


def run_scene(scene: dict, manifest: dict, home: Path, port: int, out: Path) -> dict:
    token_file = home / ".cerberus" / "console.token"
    frames_dir = out / scene["id"] / "frames"
    frames_dir.mkdir(parents=True, exist_ok=True)
    socket = f"cerberus-demo-{os.getpid()}-{scene['id']}"
    pane = Pane(socket, "tui")
    bun = shutil.which("bun") or str(Path.home() / ".bun" / "bin" / "bun")
    shell = bool(scene.get("shell"))  # a shell scene types the headless command, not the TUI
    path_parts = [str(write_run_wrapper(home))] if shell else []
    path_parts += [str(Path(bun).parent), os.environ.get("PATH", "")]
    env = {
        "HOME": str(home),
        "CERBERUS_AI_HOME": str(home / "ai"),
        "CERBERUS_INV_URL": f"http://127.0.0.1:{port}",
        "CERBERUS_INV_TOKEN_FILE": str(token_file),
        "PATH": ":".join(path_parts),
        "LANG": "C.UTF-8",
        "TERM": "xterm-256color",
    }
    if shell:
        env["PS1"] = "$ "
    assignments = " ".join(f"{k}={shlex.quote(v)}" for k, v in env.items())
    if shell:
        command = f"cd {shlex.quote(str(CLIENT_CORE))} && exec env {assignments} sh -i"
        ready = "$"  # tmux trims the trailing space of the prompt in a capture
    else:
        command = (
            f"cd {shlex.quote(str(TUI))} && exec env {assignments} "
            f"{shlex.quote(bun)} --conditions=browser src/main.tsx"
        )
        ready = "FAKE MODEL"
    pane.start(f"sh -c {shlex.quote(command)}")
    try:
        deadline = time.monotonic() + 60
        while ready not in SGR.sub(
            "", pane.capture()
        ):  # off camera: the clip starts with the first step
            if time.monotonic() > deadline:
                raise SystemExit(f"the terminal did not show {ready!r} within 60 s")
            time.sleep(0.2)
        time.sleep(1.5)  # the banner shows before the keys are read: keys sent at once were lost
        rec = Recorder(pane, frames_dir)
        steps = []
        for index, step in enumerate(scene["steps"]):
            audio = manifest[f"{scene['id']}-{index:02d}"]["seconds"]
            minimum = max(float(step["hold"]), audio + GAP_S)
            start = rec.now()
            run_action(rec, step["action"], home)
            rec.tick(max(rec.now(), start + minimum))
            steps.append({"start": round(start, 3), "end": round(rec.now(), 3)})
        text = rec.plain()
        # The dump is masked like the frames. The count shows how much the rule hid (0 is fine).
        print(f"scene {scene['id']}: {len(leaks(text))} hex or 12-digit run(s) masked in the dump")
        (out / scene["id"] / "pane-text.txt").write_text(mask_plain(text), encoding="utf-8")
        token = token_file.read_text(encoding="utf-8").strip()
        if token and token in text:
            raise SystemExit(f"scene {scene['id']}: the token shows on the screen. Stop.")
        return {
            "id": scene["id"],
            "steps": steps,
            "frames": rec.frames,
            "duration": round(rec.now(), 3),
        }
    except BaseException:
        # The screen at the failure, for the cause. It holds no token (never typed on screen).
        (out / scene["id"] / "fail-pane.txt").write_text(
            mask_plain(SGR.sub("", pane.capture())), encoding="utf-8"
        )
        raise
    finally:
        pane.kill()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--only", help="comma list of terminal scene ids; default all terminal scenes"
    )
    args = parser.parse_args()
    manifest = json.loads((AUDIO / "manifest.json").read_text(encoding="utf-8"))
    scenes = [s for s in selected(load_scenes(), args.only) if s["client"] == "terminal"]
    if not scenes:
        raise SystemExit("no terminal scenes selected")
    if shutil.which("tmux") is None:
        raise SystemExit("tmux is needed for the terminal driver")
    out = WORK / "terminal"
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    results = []
    for scene in scenes:
        home = Path(tempfile.mkdtemp(prefix="cerberus-demo-home-"))
        port = free_port()
        proc = start_server(home, port)
        try:
            wait_health(port, proc)
            results.append(run_scene(scene, manifest, home, port, out))
            print(
                f"terminal scene {scene['id']}: {results[-1]['duration']} s, "
                f"{len(results[-1]['frames'])} frames"
            )
        finally:
            stop_server(proc)
            shutil.rmtree(home, ignore_errors=True)
    (out / "terminal-timeline.json").write_text(
        json.dumps(results, indent=2) + "\n", encoding="utf-8"
    )
    print(f"terminal timeline: {out / 'terminal-timeline.json'}")


if __name__ == "__main__":
    main()
