"""`python -m triage.freeze`: the prompt freeze of the triage eval (plan 18.8 PR C, ADR 0032 D9).

FROZEN.json (agents/triage/FROZEN.json) records the hashes of everything that decides a score:
the prompt, the tools, the loop, the scorer, the run parameters and the model rows. The sealed
run (any run id that does not start with `e1-dev-`) refuses to start unless the file is in state
`frozen` and a fresh recompute equals it. Stdlib only here: no subprocess, no boto3, no git.

TRUST LIMIT: the local gate trusts the `state` field and does not look at the git tag. A hand-set
`frozen` opens the gate only on a complete, consistent file (hashes equal a fresh recompute, no
placeholder, profile and region equal to the entry of the chosen row). The real lock is the CI
tag check
(orchestration/check_freeze_tag.sh): it compares FROZEN.json with the `e1-prompt-freeze` tag, and
it starts to bind only after that tag exists.

    PYTHONPATH=agents:console:transform/rtr python -m triage.freeze --check    # exit 0 / 1 / 2
    ... --regen     # draft only: rewrite the hashes from the files (keeps the models list)
    ... --freeze    # after a clean check: state `frozen`, then prints the tag commands

Exit code: 0 ok, 1 drift (the file differs from a fresh recompute), 2 a malformed or missing file
or a refused action (fail closed). The commands never write to git.

HASH PROCEDURE (every hash is the text `sha256:` and a lowercase sha256 hex digest)
- canon(obj) = json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True,
  allow_nan=False), encoded as UTF-8.
- a file hash is the sha256 of the raw bytes of the file.
- prompt  = sha256(canon({system: SYSTEM_PROMPT, user_sample: build_user_prompt({id: "w000",
  from: "2026-01-01T00:00Z", to: "2026-01-01T06:00Z"}), open_tag, close_tag,
  max_output_per_call})).
- tools   = sha256(canon({specs: rtr_tools.SPECS, files: {rtr_tools.py, tool_sql.py}})).
- loop    = sha256(canon of the file hashes of triage_loop.py and agent_eval/bedrock.py).
- scorer  = sha256(canon of the file hashes of triage_score.py, triage_answer.py,
  transform/rtr/calibrate.py and transform/rtr/baselines.py).
- params  = sha256(canon({temperature: 0, attempts: 1, max_calls, max_in_tokens, max_out_tokens,
  result_chars, max_tools_per_turn, chars_per_token, pad_min, tolerance_min, bar_correct,
  bar_incidents, bar_clean, bar_false_findings, repeat_count})), read from the module constants.
- models  = sha256(canon(the `models` list, in file order)).
- freeze_hash = sha256(canon({schema, prompt, tools, loop, scorer, params, models})).
The `files` map (path -> file hash) is for diagnosis only; the hashes above decide. A second
model row changes only `hashes.models` and `freeze_hash`. `window_pad_min` (60 minutes, the
disclosed and fixed window padding) is a top-level copy of the pad_min constant.

Only the row names `primary` and `secondary` are allowed. A model row holds: row, profile_id,
model_id, source_region, routed_regions, price_in, price_out, premium, max_usd.
While a field still holds its placeholder (text "UNSET", an empty routed_regions list, a null
number) `--freeze` refuses (in any row) and the sealed gate refuses.

THE SECONDARY ROW (ADR 0032 amendment 2026-12-07, a second model row, Amazon Ergo). The owner adds
it BY HAND to the `models` list of a draft FROZEN.json, as a second element after `primary`, then
runs `make triage-freeze-regen`. No command adds it. Fields of the row `secondary`:
- row: the text `secondary`.
- profile_id: starts with `us.`; a `global.` id is refused.
- model_id: the foundation-model id read from the profile's model ARNs (never derived).
- source_region: `ca-central-1` or `us-east-1`.
- routed_regions: a list; each entry matches ^(us|ca)-[a-z]+-[0-9]$; any other Region is refused.
- price_in, price_out: USD per million tokens, from the Bedrock price list.
- premium: the Bedrock premium as a fraction (0.1 is 10%).
- max_usd: the run cap of the row, above 0 and at most 1.00.
`check`, `regen` and `freeze` all enforce these rules, so a bad row stops the file from loading
(exit 2). A file with only the row `primary` hashes exactly as before: the hashes cover the list as
it is, so a second row changes only hashes.models and freeze_hash. If the profile is unknown at
the freeze, leave the row out: a row is never added after the freeze.
"""

import argparse
import hashlib
import json
import math
import os
import re
import sys
from pathlib import Path

from . import rtr_tools, triage_loop, triage_prompt, triage_score, triage_windows

ROOT = Path(__file__).resolve().parents[2]
FROZEN_REL = "agents/triage/FROZEN.json"
TAG = "e1-prompt-freeze"
SCHEMA = 1
DRAFT, FROZEN = "draft", "frozen"
PLACEHOLDER = "UNSET"
USER_SAMPLE_WINDOW = {"id": "w000", "from": "2026-01-01T00:00Z", "to": "2026-01-01T06:00Z"}
DEV_PREFIX = "e1-dev-"

# The files each component hashes (relative to the repo root).
TOOL_FILES = ("agents/triage/rtr_tools.py", "agents/triage/tool_sql.py")
LOOP_FILES = ("agents/triage/triage_loop.py", "agents/agent_eval/bedrock.py")
SCORER_FILES = (
    "agents/triage/triage_score.py",
    "agents/triage/triage_answer.py",
    "transform/rtr/calibrate.py",
    "transform/rtr/baselines.py",
)
COMPONENTS = ("prompt", "tools", "loop", "scorer", "params", "models")
HASH_KEYS = (*COMPONENTS, "freeze_hash")
TOP_KEYS = {"schema", "state", "window_pad_min", "files", "hashes", "models"}
MODEL_STR_KEYS = ("row", "profile_id", "model_id", "source_region")
MODEL_NUM_KEYS = ("price_in", "price_out", "premium", "max_usd")
MODEL_KEYS = {*MODEL_STR_KEYS, "routed_regions", *MODEL_NUM_KEYS}

# The secondary row (ADR 0032 amendment 2026-12-07): the rules the file must keep.
PRIMARY, SECONDARY = "primary", "secondary"
SECONDARY_SOURCE_REGIONS = ("ca-central-1", "us-east-1")
ROUTED_REGION_RE = re.compile(r"^(us|ca)-[a-z]+-[0-9]$")
SECONDARY_MAX_USD = 1.00


class FreezeError(ValueError):
    """FROZEN.json is missing or malformed, or an action is refused. The text is fixed."""


def canon(obj):
    """The canonical JSON bytes of `obj` (see the module docstring)."""
    return json.dumps(
        obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False
    ).encode("utf-8")


def sha(data):
    """`sha256:` and the lowercase hex digest. The prefix keeps the account-number scan quiet
    (a long digit run in a digest is not an account number) and names the algorithm."""
    return "sha256:" + hashlib.sha256(data).hexdigest()


def _file_hash(root, rel):
    try:
        return sha((Path(root) / rel).read_bytes())
    except OSError:
        raise FreezeError(f"cannot read a hashed file: {rel}") from None


def _file_hashes(root, rels):
    return {rel: _file_hash(root, rel) for rel in rels}


def placeholder_model(row=PRIMARY):
    """A model row with every field unset. `--freeze` refuses it."""
    return {
        "row": row,
        "profile_id": PLACEHOLDER,
        "model_id": PLACEHOLDER,
        "source_region": PLACEHOLDER,
        "routed_regions": [],
        "price_in": None,
        "price_out": None,
        "premium": None,
        "max_usd": None,
    }


def is_placeholder(model):
    """True when any field of a model row still holds its placeholder."""
    if any(model.get(k) in (PLACEHOLDER, "", None) for k in MODEL_STR_KEYS):
        return True
    if not model.get("routed_regions"):
        return True
    return any(model.get(k) is None for k in MODEL_NUM_KEYS)


def _num(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def check_secondary(model):
    """FreezeError unless the row `secondary` keeps the amendment rules. A field that still holds
    its placeholder is skipped here: `--freeze` and the sealed gate refuse a placeholder."""
    pid = model["profile_id"]
    if pid != PLACEHOLDER and not (isinstance(pid, str) and pid.startswith("us.")):
        raise FreezeError("the secondary profile id must start with us. (global. is refused)")
    if model["source_region"] not in (PLACEHOLDER, *SECONDARY_SOURCE_REGIONS):
        raise FreezeError("the secondary source region must be ca-central-1 or us-east-1")
    for region in model["routed_regions"]:
        if not isinstance(region, str) or not ROUTED_REGION_RE.fullmatch(region):
            raise FreezeError("a secondary routed region is not a us-* or ca-* region")
    for key in MODEL_NUM_KEYS:
        if model[key] is not None and not _num(model[key]):
            raise FreezeError(f"the secondary {key} must be a number")
    cap = model["max_usd"]
    if cap is not None and not 0 < cap <= SECONDARY_MAX_USD:
        raise FreezeError(
            f"the secondary max_usd must be above 0 and at most {SECONDARY_MAX_USD:.2f}"
        )


def check_models(models):
    """The models list, or FreezeError when it is not a non-empty list of well-formed rows."""
    if not isinstance(models, list) or not models:
        raise FreezeError("models must be a non-empty list")
    rows = set()
    for model in models:
        if not isinstance(model, dict) or set(model) != MODEL_KEYS:
            raise FreezeError("a model row has the wrong keys")
        if not isinstance(model["routed_regions"], list):
            raise FreezeError("routed_regions must be a list")
        if model["row"] not in (PRIMARY, SECONDARY):
            raise FreezeError("a model row name must be primary or secondary")
        if model["row"] in rows:
            raise FreezeError("a model row name is repeated")
        rows.add(model["row"])
        for key in MODEL_NUM_KEYS:
            value = model[key]
            if value is not None and not (_num(value) and math.isfinite(value) and value >= 0):
                raise FreezeError(
                    f"the {model['row']} row {key} must be null or a finite number of 0 or more"
                )
        if model["row"] == SECONDARY:
            check_secondary(model)
    return models


def params():
    """The run parameters, read from the module constants (never copies)."""
    return {
        "temperature": 0,
        "attempts": 1,
        "max_calls": triage_loop.MAX_CALLS,
        "max_in_tokens": triage_loop.MAX_IN_TOKENS,
        "max_out_tokens": triage_loop.MAX_OUT_TOKENS,
        "result_chars": triage_loop.RESULT_CHARS,
        "max_tools_per_turn": triage_loop.MAX_TOOLS_PER_TURN,
        "chars_per_token": triage_loop.CHARS_PER_TOKEN,
        "pad_min": triage_score.PAD_MIN,
        "tolerance_min": triage_score.TOLERANCE_MIN,
        "bar_correct": triage_score.BAR_CORRECT,
        "bar_incidents": triage_score.BAR_INCIDENTS,
        "bar_clean": triage_score.BAR_CLEAN,
        "bar_false_findings": triage_score.BAR_FALSE_FINDINGS,
        "repeat_count": triage_windows.REPEAT_COUNT,
    }


def compute(root=ROOT, models=None, state=DRAFT):
    """The full document for the files under `root`. `models` is the declared list (an input)."""
    if models is None:
        models = load(root)["models"]
    check_models(models)
    tool_files = _file_hashes(root, TOOL_FILES)
    loop_files = _file_hashes(root, LOOP_FILES)
    scorer_files = _file_hashes(root, SCORER_FILES)
    hashes = {
        "prompt": sha(
            canon(
                {
                    "system": triage_prompt.SYSTEM_PROMPT,
                    "user_sample": triage_prompt.build_user_prompt(USER_SAMPLE_WINDOW),
                    "open_tag": triage_prompt.OPEN_TAG,
                    "close_tag": triage_prompt.CLOSE_TAG,
                    "max_output_per_call": triage_prompt.MAX_OUTPUT_PER_CALL,
                }
            )
        ),
        "tools": sha(canon({"specs": rtr_tools.SPECS, "files": tool_files})),
        "loop": sha(canon(loop_files)),
        "scorer": sha(canon(scorer_files)),
        "params": sha(canon(params())),
        "models": sha(canon(models)),
    }
    top = {k: hashes[k] for k in COMPONENTS}
    hashes["freeze_hash"] = sha(canon({"schema": SCHEMA, **top}))
    return {
        "schema": SCHEMA,
        "state": state,
        "window_pad_min": triage_score.PAD_MIN,
        "files": {**tool_files, **loop_files, **scorer_files},
        "hashes": hashes,
        "models": models,
    }


def path_of(root=ROOT):
    return Path(root) / FROZEN_REL


def dumps(doc):
    return json.dumps(doc, sort_keys=True, indent=2, ensure_ascii=True, allow_nan=False) + "\n"


def load(root=ROOT):
    """The parsed FROZEN.json. FreezeError when it is missing or its shape is wrong."""
    try:
        doc = json.loads(path_of(root).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise FreezeError("FROZEN.json is missing or is not valid JSON") from None
    if not isinstance(doc, dict) or set(doc) != TOP_KEYS:
        raise FreezeError("FROZEN.json has the wrong keys")
    if doc["schema"] != SCHEMA or doc["state"] not in (DRAFT, FROZEN):
        raise FreezeError("FROZEN.json has an unknown schema or state")
    if not isinstance(doc["hashes"], dict) or not isinstance(doc["files"], dict):
        raise FreezeError("FROZEN.json hashes or files are malformed")
    check_models(doc["models"])
    return doc


def drift(doc, root=ROOT):
    """The names that differ between `doc` and a fresh compute (empty list: no drift)."""
    fresh = compute(root, models=doc["models"], state=doc["state"])
    out = [k for k in HASH_KEYS if doc["hashes"].get(k) != fresh["hashes"][k]]
    for key in ("files", "window_pad_min"):
        if doc[key] != fresh[key]:
            out.append(key)
    if set(doc["hashes"]) != set(fresh["hashes"]):
        out.append("hash_keys")
    if doc["state"] == FROZEN and any(is_placeholder(m) for m in doc["models"]):
        out.append("placeholder")
    return out


def check(root=ROOT):
    """(state, drift names). FreezeError when the file is malformed."""
    doc = load(root)
    return doc["state"], drift(doc, root)


def write(doc, root=ROOT):
    path = path_of(root)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(dumps(doc), encoding="utf-8")
    os.replace(tmp, path)


def regen(root=ROOT):
    """Rewrite the hashes from the files (draft only). Keeps the models list; a missing file
    starts with one placeholder row named `primary`."""
    try:
        doc = load(root)
    except FreezeError:
        if path_of(root).exists():
            raise
        doc = {"state": DRAFT, "models": [placeholder_model()]}
    if doc["state"] != DRAFT:
        raise FreezeError("the file is frozen: --regen is refused")
    write(compute(root, models=doc["models"], state=DRAFT), root)


def freeze(root=ROOT):
    """Set state `frozen` after a clean check with no placeholder. Returns the new document."""
    doc = load(root)
    if doc["state"] != DRAFT:
        raise FreezeError("the file is already frozen")
    if any(is_placeholder(m) for m in doc["models"]):
        raise FreezeError("a model field is still a placeholder: --freeze is refused")
    if drift(doc, root):
        raise FreezeError("the file differs from the files: run --regen first")
    doc = {**doc, "state": FROZEN}
    write(doc, root)
    return doc


def row_entry(doc, row=PRIMARY):
    """The model dict of `row`. FreezeError when the row is not listed."""
    model = next((m for m in doc["models"] if m["row"] == row), None)
    if model is None:
        raise FreezeError("this model row is not listed in FROZEN.json")
    return model


def check_profile(doc, profile_id, region, row=PRIMARY):
    """FreezeError unless `row` is listed and `profile_id` and `region` are that row's entry."""
    model = row_entry(doc, row)
    if is_placeholder(model):
        raise FreezeError("this model row is not set")
    if profile_id != model["profile_id"] or region != model["source_region"]:
        raise FreezeError("the profile id or region is not the frozen one")


def status_text(root=ROOT):
    """One line for a dry run: no values, only the state and the drifted names."""
    try:
        state, names = check(root)
    except FreezeError as exc:
        return f"freeze: {exc}"
    return f"freeze: state {state}, " + (f"DRIFT in {', '.join(names)}" if names else "no drift")


def main(argv=None, root=ROOT):
    parser = argparse.ArgumentParser(prog="python -m triage.freeze", description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", action="store_true", help="compare the file with a recompute")
    group.add_argument("--regen", action="store_true", help="draft only: rewrite the hashes")
    group.add_argument("--freeze", action="store_true", help="set state frozen after a check")
    args = parser.parse_args(argv)
    try:
        if args.regen:
            regen(root)
            print("triage freeze: FROZEN.json regenerated (state draft)")
            return 0
        if args.freeze:
            freeze(root)
            print("triage freeze: state is now frozen. Commit FROZEN.json, then run:")
            print(f"  git tag {TAG}")
            print(f"  git push origin {TAG}")
            return 0
        state, names = check(root)
    except FreezeError as exc:
        print(f"triage freeze: {exc}", file=sys.stderr)
        return 2
    if names:
        print(f"triage freeze: DRIFT in {', '.join(names)} (state {state})", file=sys.stderr)
        return 1
    print(f"triage freeze: ok (state {state}, no drift)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
