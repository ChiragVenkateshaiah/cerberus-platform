"""Step 2 of the demo pipeline: drive the web console and record one video per web scene.

Usage (from the repo root): .venv-demo/bin/python demo/drive_web.py [--only s02]

It starts the REAL investigator server on the FAKE model (never --bedrock, never --live) on a free
loopback port, with a throwaway HOME, runs demo/web_driver.mjs (Playwright from console/web),
then stops the server
it started. Each step lasts max(hold, narration + 0.4 s). Output: demo/out/work/web-timeline.json.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from common import AUDIO, GAP_S, ROOT, WORK, load_scenes, selected

CONSOLE = ROOT / "console"
WEB = CONSOLE / "web"
APP_PYTHON = ROOT / ".venv-app" / "bin" / "python"


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def wait_health(port: int, proc: subprocess.Popen, seconds: float = 60) -> None:
    deadline = time.monotonic() + seconds
    url = f"http://127.0.0.1:{port}/api/health"
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            raise SystemExit("the server stopped before it was ready")
        try:
            with urllib.request.urlopen(url, timeout=2) as response:
                body = json.loads(response.read().decode("utf-8"))
                if body.get("mode") == "recorded" and body.get("investigator") is True:
                    return
        except OSError:
            pass
        time.sleep(0.5)
    raise SystemExit("the server did not answer /api/health in time")


def start_server(home: Path, port: int) -> subprocess.Popen:
    env = {
        "PATH": os.environ.get("PATH", ""),
        "HOME": str(home),
        "CERBERUS_AI_HOME": str(home / "ai"),
        "PYTHONPATH": "../agents",
        "LANG": "C.UTF-8",
    }
    return subprocess.Popen(
        [
            str(APP_PYTHON),
            "-m",
            "cerberus_app",
            "--investigator",
            "--decisions",
            "--port",
            str(port),
        ],
        cwd=CONSOLE,
        env=env,
        start_new_session=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def stop_server(proc: subprocess.Popen) -> None:
    """Stop the server this run started, by its process group id."""
    if proc.poll() is None:
        os.killpg(proc.pid, signal.SIGTERM)
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGKILL)
            proc.wait(timeout=10)


def find_chromium() -> Path:
    """The Chromium that the repo's Playwright already has in the cache."""
    cache = Path.home() / ".cache" / "ms-playwright"
    for pattern in (
        "chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell",
        "chromium-*/chrome-linux64/chrome",
    ):
        found = sorted(cache.glob(pattern))
        if found:
            return found[-1]
    raise SystemExit(
        "no Chromium in ~/.cache/ms-playwright: run the repo's playwright install first"
    )


def build_plan(scenes: list[dict], manifest: dict, port: int, home: Path, out: Path) -> dict:
    plan_scenes = []
    for scene in scenes:
        steps = []
        for index, step in enumerate(scene["steps"]):
            audio = manifest[f"{scene['id']}-{index:02d}"]["seconds"]
            steps.append(
                {
                    "action": step["action"],
                    "minSeconds": round(max(float(step["hold"]), audio + GAP_S), 3),
                }
            )
        plan_scenes.append(
            {"id": scene["id"], "preconnect": scene.get("preconnect", True), "steps": steps}
        )
    return {
        "webDir": str(WEB),
        "chromePath": str(find_chromium()),
        "port": port,
        "tokenFile": str(home / ".cerberus" / "console.token"),
        "outDir": str(out),
        "scenes": plan_scenes,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--only", help="comma list of web scene ids; default all web scenes")
    args = parser.parse_args()
    if not APP_PYTHON.exists():
        raise SystemExit("missing .venv-app: run make app-server-test first")
    manifest = json.loads((AUDIO / "manifest.json").read_text(encoding="utf-8"))
    scenes = [s for s in selected(load_scenes(), args.only) if s["client"] == "web"]
    if not scenes:
        raise SystemExit("no web scenes selected")
    out = WORK / "web"
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    home = Path(tempfile.mkdtemp(prefix="cerberus-demo-home-"))
    port = free_port()
    proc = start_server(home, port)
    try:
        wait_health(port, proc)
        plan_path = out / "plan.json"
        plan_path.write_text(
            json.dumps(build_plan(scenes, manifest, port, home, out), indent=2), encoding="utf-8"
        )
        node = shutil.which("node")
        if node is None:
            raise SystemExit("node is needed for the Playwright driver")
        subprocess.run(
            [node, str(Path(__file__).with_name("web_driver.mjs")), str(plan_path)], check=True
        )
    finally:
        stop_server(proc)
        shutil.rmtree(home, ignore_errors=True)
    print(f"web timeline: {out / 'web-timeline.json'}")
    print("server stopped; throwaway HOME removed")
    sys.stdout.flush()


if __name__ == "__main__":
    main()
