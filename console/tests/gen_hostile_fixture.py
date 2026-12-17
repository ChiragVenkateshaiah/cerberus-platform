"""Write console/web/src/test/hostile.json from console/tests/hostile.py DATA_STRINGS.

Run from the repository root:  python3 console/tests/gen_hostile_fixture.py
`--check` fails if the committed fixture differs (a drift guard).
"""

import json
import sys
from pathlib import Path

import hostile

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "console" / "web" / "src" / "test" / "hostile.json"


def render() -> str:
    # ensure_ascii writes lone surrogates as \udXXX escapes, which JSON.parse reads back.
    return json.dumps(hostile.DATA_STRINGS, ensure_ascii=True, indent=1) + "\n"


def is_fresh(path: Path = OUT) -> bool:
    return path.read_text(encoding="utf-8") == render()


if __name__ == "__main__":
    if "--check" in sys.argv:
        if not is_fresh(OUT):
            sys.exit(f"hostile.json is stale: rerun the generator ({OUT})")
        sys.exit(0)
    OUT.write_text(render(), encoding="utf-8")
    print(f"wrote {OUT} ({len(hostile.DATA_STRINGS)} strings)")
