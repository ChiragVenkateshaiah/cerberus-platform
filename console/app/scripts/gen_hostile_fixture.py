"""Write console/app/src/test/hostile.json from console/tests/hostile.py DATA_STRINGS.

Run from the repository root:  python3 console/app/scripts/gen_hostile_fixture.py
`--check` fails if the committed fixture differs (a drift guard).
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "console" / "tests"))
import hostile  # noqa: E402

OUT = ROOT / "console" / "app" / "src" / "test" / "hostile.json"
# ensure_ascii writes lone surrogates as \udXXX escapes, which JSON.parse reads back.
text = json.dumps(hostile.DATA_STRINGS, ensure_ascii=True, indent=1) + "\n"
if "--check" in sys.argv:
    sys.exit(0 if OUT.read_text() == text else "hostile.json is stale: rerun the generator")
OUT.write_text(text)
print(f"wrote {OUT} ({len(hostile.DATA_STRINGS)} strings)")
