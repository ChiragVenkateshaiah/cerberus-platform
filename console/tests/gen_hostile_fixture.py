"""Write console/web/src/test/hostile.json from console/tests/hostile.py DATA_STRINGS.

Run from the repository root:  python3 console/tests/gen_hostile_fixture.py
`--check` fails if the committed fixture differs (a drift guard).
`--app-copy` also writes console/app/src/test/hostile.json, only while console/app exists
(the frozen app keeps its own copy until its removal PR; default off).
"""

import json
import sys
from pathlib import Path

import hostile

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "console" / "web" / "src" / "test" / "hostile.json"
APP_OUT = ROOT / "console" / "app" / "src" / "test" / "hostile.json"


def render() -> str:
    # ensure_ascii writes lone surrogates as \udXXX escapes, which JSON.parse reads back.
    return json.dumps(hostile.DATA_STRINGS, ensure_ascii=True, indent=1) + "\n"


def is_fresh(path: Path = OUT) -> bool:
    return path.read_text(encoding="utf-8") == render()


def targets(argv: list[str]) -> list[Path]:
    found = [OUT]
    if "--app-copy" in argv:
        if APP_OUT.parent.is_dir():
            found.append(APP_OUT)
        else:
            print(f"skipped {APP_OUT}: {APP_OUT.parent.parent.parent} is gone")
    return found


if __name__ == "__main__":
    if "--check" in sys.argv:
        stale = [path for path in targets(sys.argv) if not is_fresh(path)]
        if stale:
            sys.exit(f"hostile.json is stale: rerun the generator ({stale[0]})")
        sys.exit(0)
    for path in targets(sys.argv):
        path.write_text(render(), encoding="utf-8")
        print(f"wrote {path} ({len(hostile.DATA_STRINGS)} strings)")
