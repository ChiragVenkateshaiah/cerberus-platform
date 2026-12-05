import sys
from pathlib import Path

# generate_rtr.py is one file next to the tests' parent, not a package.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
