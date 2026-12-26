"""The two refusals of cerberus_core. gate.py re-exports them; ledger.py raises CallRefused."""

CALL_REASONS = frozenset(
    {
        "ai_off",
        "eval_running",
        "cap_session",
        "cap_turn",
        "cap_day",
        "cap_month",
        "ledger_error",
        "ledger_missing",
    }
)


class GateRefused(Exception):
    """The adapter may not be used: no passing allowlist row, or the gate is not met."""


class CallRefused(Exception):
    """One model call may not run. `reason` is one of CALL_REASONS (a fixed code, no text)."""

    def __init__(self, reason: str):
        if reason not in CALL_REASONS:
            raise ValueError("unknown refusal reason")
        super().__init__(reason)
        self.reason = reason
