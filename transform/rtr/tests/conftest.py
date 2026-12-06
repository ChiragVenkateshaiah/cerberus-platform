import os
import sys
from pathlib import Path

# generate_rtr.py is one file next to the tests' parent, not a package.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
# 18.7: the fraud API sources (rules.py, handler.py, build_snapshot.py, fraud_eval.py).
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "fraud_api"))

# The handler fails closed without a snapshot; the unit tests inject one instead.
os.environ["SCORING_API_TEST_NO_LOAD"] = "1"
