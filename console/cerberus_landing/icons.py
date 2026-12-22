"""The console's PNG icons (plan 19.3, ADR 0035 Decision 4). Standard library only.

The three circles of static/favicon.svg, drawn on the console's dark background. Nothing is
fetched. The files in static/icons/ are what the build ships; `python -m cerberus_landing.icons
--write` regenerates them and the tests compare a fresh render with the committed files.
A "maskable" icon keeps the circles inside the central 80% circle that a launcher may crop to.
"""

import struct
import sys
import zlib
from pathlib import Path

ICONS = Path(__file__).resolve().parent / "static" / "icons"
BACKGROUND = (13, 18, 24)  # --bg of the dark theme in console.css
# (centre x, centre y, radius, colour) in the 32 x 32 box of favicon.svg.
CIRCLES = (
    (8.0, 19.0, 6.0, (42, 120, 214)),
    (16.0, 12.0, 6.0, (27, 175, 122)),
    (24.0, 19.0, 6.0, (235, 104, 52)),
)
CENTRE = (16.0, 15.5)  # the middle of the circles' bounding box
HALF_DIAGONAL = 16.9  # farthest point of the circles from CENTRE, in box units
# name -> (size, share, maskable). Not maskable: the drawing is `share` of the width.
# Maskable: the farthest point is `share` of the size from the middle (0.4 is the safe zone).
SPECS = {
    "icon-192.png": (192, 0.78, False),
    "icon-512.png": (512, 0.78, False),
    "icon-maskable-512.png": (512, 0.38, True),
}


def render(size: int, share: float, maskable: bool) -> bytes:
    """RGB rows, each led by filter byte 0, as PNG scanline data. No randomness."""
    if maskable:
        scale = share * size / HALF_DIAGONAL
    else:
        scale = share * size / 28.0
    ox = size / 2 - CENTRE[0] * scale
    oy = size / 2 - CENTRE[1] * scale
    shapes = [(ox + cx * scale, oy + cy * scale, r * scale, col) for cx, cy, r, col in CIRCLES]
    rows = bytearray()
    for y in range(size):
        rows.append(0)
        py = y + 0.5
        for x in range(size):
            px = x + 0.5
            rgb = BACKGROUND
            for cx, cy, r, col in shapes:
                d = ((px - cx) ** 2 + (py - cy) ** 2) ** 0.5
                cover = min(1.0, max(0.0, r - d + 0.5))
                if cover > 0.0:
                    rgb = tuple(
                        round(c * cover + b * (1 - cover)) for c, b in zip(col, rgb, strict=True)
                    )
            rows += bytes(rgb)
    return bytes(rows)


def _chunk(kind: bytes, data: bytes) -> bytes:
    body = kind + data
    return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))


def png(size: int, share: float, maskable: bool) -> bytes:
    header = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)  # 8-bit RGB, no interlace
    data = zlib.compress(render(size, share, maskable), 9)
    signature = b"\x89PNG\r\n\x1a\n"
    return signature + _chunk(b"IHDR", header) + _chunk(b"IDAT", data) + _chunk(b"IEND", b"")


def write(directory: Path = ICONS) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    for name, (size, share, maskable) in SPECS.items():
        (directory / name).write_bytes(png(size, share, maskable))


if __name__ == "__main__":
    if sys.argv[1:] != ["--write"]:
        print("usage: python -m cerberus_landing.icons --write", file=sys.stderr)
        sys.exit(2)
    write()
