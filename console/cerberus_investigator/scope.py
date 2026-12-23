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
