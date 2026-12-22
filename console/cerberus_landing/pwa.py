"""The PWA files of Cerberus Console (plan 19.3; ADR 0035 Decision 4). No AWS, no network.

- manifest(): the web app manifest. start_url and scope stay inside /console/.
- service_worker(): static/sw.js with the build id and the list of static files filled in.
- offline_page(): console/offline.html, the short notice the worker shows if the shell is gone.

The service worker may only cache the names it is given here. cache_names() refuses any name
that could carry user state (an API, token, Cognito, auth or config path) or leaves the folder.
"""

import json
import re
from html import escape as e
from pathlib import Path
from string import Template

PKG = Path(__file__).resolve().parent
ICON_DIR = PKG / "static" / "icons"
SW_TEMPLATE = PKG / "static" / "sw.js"

NAME = "Cerberus Console"
SHORT_NAME = "Cerberus"
DESCRIPTION = "A public, read-only demo console. Synthetic data, no model call."
THEME = "#0d1218"  # the dark theme background, for the splash and the title bar
# (file, sizes, purpose); `any` and `maskable` are separate files on purpose.
ICONS = (
    ("icon-192.png", "192x192", "any"),
    ("icon-512.png", "512x512", "any"),
    ("icon-maskable-512.png", "512x512", "maskable"),
)
OFFLINE_TITLE = "Cerberus Console is offline"
OFFLINE_TEXT = (
    "The console could not load, and no saved copy is on this device. "
    "Connect to the internet and open the page again."
)

# A flat name in the console folder: letters, digits, dot, dash, underscore.
_FLAT = re.compile(r"[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*")
# Paths that can carry user state. The worker has the same lock (static/sw.js, NEVER).
_NEVER = re.compile(
    r"(^|/)(api|auth|oauth2?|login|logout|token|cognito|session|config\.json)(/|\.|$)", re.I
)


class PwaError(ValueError):
    pass


def cache_names(names: list[str]) -> list[str]:
    """The files the worker may cache, checked. Raises PwaError for anything else."""
    seen: set[str] = set()
    for name in names:
        if not _FLAT.fullmatch(name) or name in (".", ".."):
            raise PwaError(f"not a flat file name in console/: {name!r}")
        if _NEVER.search(name):
            raise PwaError(f"a name that could carry user state: {name!r}")
        if name in seen:
            raise PwaError(f"duplicate name: {name!r}")
        seen.add(name)
    return list(names)


def manifest(icon_names: dict[str, str]) -> bytes:
    """The manifest as bytes. icon_names maps a source icon file to its hashed name."""
    data = {
        "name": NAME,
        "short_name": SHORT_NAME,
        "description": DESCRIPTION,
        "id": "/console/",
        "start_url": "index.html",
        "scope": "./",
        "display": "standalone",
        "orientation": "any",
        "background_color": THEME,
        "theme_color": THEME,
        "lang": "en",
        "icons": [
            {"src": icon_names[name], "sizes": sizes, "type": "image/png", "purpose": purpose}
            for name, sizes, purpose in ICONS
        ],
    }
    return (json.dumps(data, indent=2, ensure_ascii=True) + "\n").encode("utf-8")


def service_worker(build_id: str, names: list[str]) -> bytes:
    """static/sw.js with the build id and the checked file list filled in."""
    if not re.fullmatch(r"[0-9a-f]{64}", build_id):
        raise PwaError("the build id is not 64 hex characters")
    text = SW_TEMPLATE.read_text(encoding="utf-8")
    if text.count('"__BUILD_ID__"') != 1 or text.count('"__ASSETS__"') != 1:
        raise PwaError("sw.js must hold each placeholder exactly once")
    text = text.replace("__BUILD_ID__", build_id[:16])
    text = text.replace("__ASSETS__", ",".join(cache_names(names)))
    return text.encode("utf-8")


OFFLINE = Template("""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>$title</title>
<meta name="robots" content="noindex">
<meta name="cerberus-build" content="$build_id">
<link rel="icon" href="$favicon" type="image/svg+xml">
<link rel="stylesheet" href="$css">
</head>
<body>
<main class="main" id="main">
<p class="banner" role="status"><strong>$title.</strong> $text</p>
<p><a href="index.html">Try again</a></p>
</main>
</body>
</html>
""")


def offline_page(css: str, favicon: str, build_id: str) -> str:
    return OFFLINE.substitute(
        title=e(OFFLINE_TITLE),
        text=e(OFFLINE_TEXT),
        css=e(css),
        favicon=e(favicon),
        build_id=e(build_id),
    )
