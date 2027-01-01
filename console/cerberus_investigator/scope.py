"""The scope of the console (ADR 0045 D5; ADR 0043 D4): `cerberus` by default, `generic` local only.

No import from the model path. The server reads the names here; the investigator takes the value.
"""

SCOPES = ("cerberus", "generic")
DEFAULT = "cerberus"


def parse(value: str) -> str:
    """The scope name, or ValueError for any other value."""
    if value not in SCOPES:
        raise ValueError("unknown scope")
    return value


def require_generic(scope: str, function: str) -> None:
    """Refuse a gated function outside the generic scope (ADR 0043 D3; ADR 0051 D1)."""
    if scope != "generic":
        raise ValueError(f"{function} is gated by ADR 0043 D3 (needs the generic scope)")
