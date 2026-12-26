"""Render one tmux pane capture (with ANSI colour codes) to a PNG, with Pillow.

The capture comes from `tmux capture-pane -p -e`. Only colour and style codes (SGR, the m codes)
are read. Other escape codes are removed. The font is a monospace TTF (DejaVu Sans Mono).
"""

from __future__ import annotations

import re
from pathlib import Path

from masking import mask_capture_line
from PIL import Image, ImageDraw, ImageFont

FONT_CANDIDATES = (
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    "/usr/share/fonts/dejavu/DejaVuSansMono.ttf",
)
FONT_BOLD_CANDIDATES = (
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf",
    "/usr/share/fonts/dejavu/DejaVuSansMono-Bold.ttf",
)
FONT_SIZE = 14
# The masking rule (hex runs of 24 or more, 12 digits) is in masking.py, run on every line.
LINE_H = 17  # pixels per row (32 rows fit in 560 pixels)
PAD_X = 12
PAD_Y = 6
DEFAULT_FG = (212, 212, 212)
DEFAULT_BG = (11, 15, 20)
SGR = re.compile(r"\x1b\[([0-9;]*)m")
OTHER_ESC = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07|\x1b[()][A-Za-z0-9]")
PALETTE16 = [
    (0, 0, 0),
    (205, 49, 49),
    (13, 188, 121),
    (229, 229, 16),
    (36, 114, 200),
    (188, 63, 188),
    (17, 168, 205),
    (229, 229, 229),
    (102, 102, 102),
    (241, 76, 76),
    (35, 209, 139),
    (245, 245, 67),
    (59, 142, 234),
    (214, 112, 214),
    (41, 184, 219),
    (255, 255, 255),
]


def _find(candidates: tuple[str, ...]) -> str:
    for path in candidates:
        if Path(path).exists():
            return path
    raise SystemExit(
        "no monospace TTF found (looked for DejaVu Sans Mono); the terminal video cannot be drawn"
    )


def fonts() -> tuple[ImageFont.FreeTypeFont, ImageFont.FreeTypeFont]:
    return (
        ImageFont.truetype(_find(FONT_CANDIDATES), FONT_SIZE),
        ImageFont.truetype(_find(FONT_BOLD_CANDIDATES), FONT_SIZE),
    )


def colour_256(n: int) -> tuple[int, int, int]:
    if n < 16:
        return PALETTE16[n]
    if n < 232:
        n -= 16
        steps = (0, 95, 135, 175, 215, 255)
        return (steps[n // 36], steps[(n // 6) % 6], steps[n % 6])
    level = 8 + (n - 232) * 10
    return (level, level, level)


def _apply(params: list[int], style: dict) -> None:
    """Update the style for one SGR sequence. The codes are read in order, as a terminal does."""
    i = 0
    if not params:
        params = [0]
    while i < len(params):
        p = params[i]
        if p == 0:
            style.update(fg=None, bg=None, bold=False, inverse=False, underline=False)
        elif p == 1:
            style["bold"] = True
        elif p == 22:
            style["bold"] = False
        elif p == 4:
            style["underline"] = True
        elif p == 24:
            style["underline"] = False
        elif p == 7:
            style["inverse"] = True
        elif p == 27:
            style["inverse"] = False
        elif 30 <= p <= 37:
            style["fg"] = PALETTE16[p - 30]
        elif 90 <= p <= 97:
            style["fg"] = PALETTE16[p - 90 + 8]
        elif p == 39:
            style["fg"] = None
        elif 40 <= p <= 47:
            style["bg"] = PALETTE16[p - 40]
        elif 100 <= p <= 107:
            style["bg"] = PALETTE16[p - 100 + 8]
        elif p == 49:
            style["bg"] = None
        elif p in (38, 48):
            key = "fg" if p == 38 else "bg"
            if i + 1 < len(params) and params[i + 1] == 5 and i + 2 < len(params):
                style[key] = colour_256(params[i + 2])
                i += 2
            elif i + 4 < len(params) and params[i + 1] == 2:
                style[key] = (params[i + 2], params[i + 3], params[i + 4])
                i += 4
        i += 1


def parse_line(line: str) -> list[tuple[str, dict]]:
    """Split one captured line into runs of text with the same style."""
    runs: list[tuple[str, dict]] = []
    style = {"fg": None, "bg": None, "bold": False, "inverse": False, "underline": False}
    pos = 0
    line = OTHER_ESC.sub("", line)
    for match in SGR.finditer(line):
        text = line[pos : match.start()]
        if text:
            runs.append((text, dict(style)))
        _apply(
            [int(x) if x else 0 for x in match.group(1).split(";")] if match.group(1) else [0],
            style,
        )
        pos = match.end()
    tail = line[pos:]
    if tail:
        runs.append((tail, dict(style)))
    return runs


def render(capture: str, out: Path, cols: int, rows: int, width: int, height: int) -> None:
    """Draw the capture on a width x height canvas. The text is cols by rows cells, top left.
    Every line is masked first (masking.py): a hex run of 24 or more characters and a 12-digit
    number are drawn as a token, so no id or account number reaches the video."""
    regular, bold = fonts()
    advance = regular.getlength("M")
    image = Image.new("RGB", (width, height), DEFAULT_BG)
    draw = ImageDraw.Draw(image)
    lines = [mask_capture_line(line) for line in capture.split("\n")[:rows]]
    for row, line in enumerate(lines):
        x = PAD_X
        y = PAD_Y + row * LINE_H
        for text, style in parse_line(line):
            text = text.replace("\t", "    ")
            fg = style["fg"] or DEFAULT_FG
            bg = style["bg"] or DEFAULT_BG
            if style["inverse"]:
                fg, bg = bg, fg
            width_px = advance * len(text)
            if bg != DEFAULT_BG:
                draw.rectangle([x, y, x + width_px, y + LINE_H], fill=bg)
            font = bold if style["bold"] else regular
            draw.text((x, y), text, font=font, fill=fg)
            if style["underline"]:
                draw.line([x, y + LINE_H - 2, x + width_px, y + LINE_H - 2], fill=fg)
            x += width_px
    image.save(out, format="PNG", optimize=False)
