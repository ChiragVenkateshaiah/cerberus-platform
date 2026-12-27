"""Put the repo's `agents` and `console` packages on the path before the tests import them.

`ops_common` does the same when a script loads. This file makes the test modules work whatever
order their imports end up in (ruff sorts the import lines).
"""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
for _path in (ROOT / "agents", ROOT / "console"):
    if str(_path) not in sys.path:
        sys.path.insert(0, str(_path))
