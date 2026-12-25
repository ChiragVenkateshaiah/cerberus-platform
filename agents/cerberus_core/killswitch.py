"""The kill switch (ADR 0039 D6). Stdlib only.

`off()` is read on every call and never cached. It is on when the environment variable
CERBERUS_AI_OFF is set to a non-empty value, or when the file `<ai_home>/.ai-off` exists.
The value "0" (or any other non-empty value) also means ON.
The file check uses lstat: a symlink of any kind (a dangling one or a loop too), a folder, or
anything else that exists counts as on. Only a true "not found" is off. Any other error also
turns it on (fail closed).
"""

import os
from pathlib import Path

KILL_ENV = "CERBERUS_AI_OFF"
HOME_ENV = "CERBERUS_AI_HOME"  # a directory; tests set it. Default: ~/.cerberus
KILL_NAME = ".ai-off"


def default_home(env=None):
    """The ai home: CERBERUS_AI_HOME when set and non-empty, else ~/.cerberus."""
    env = os.environ if env is None else env
    override = env.get(HOME_ENV)
    return Path(override) if override else Path.home() / ".cerberus"


def off(env=None, ai_home=None) -> bool:
    """True when the kill switch is on. Reads the environment and the file now."""
    env = os.environ if env is None else env
    if env.get(KILL_ENV):
        return True
    try:
        home = Path(ai_home) if ai_home is not None else default_home(env)
        os.lstat(home / KILL_NAME)  # lstat: a dangling symlink exists, so it is on
    except FileNotFoundError:
        return False
    except (OSError, RuntimeError, KeyError, TypeError, ValueError):
        return True  # unreadable, odd or unknown path: fail closed
    return True
