# Plan: mask a bare 12-digit run in the sanitisers (ADR 0024 Amendment 1)

Date: 2026-12-30. Status: Accepted and built 2026-12-31 (the owner's "I accept Amendment 1" on 2026-12-31).
Record: [ADR 0024, Amendment 1](../adr/0024-demo-console.md#amendment-1-2026-12-30-rule-4-masks-a-bare-12-digit-run).
Finding: F-9 from the Phase A test phase of [ADR 0050](../adr/0050-console-product-shell.md).

## Rule

Exactly 12 ASCII digits with no digit on either side become `<ACCOUNT_ID>` in the client sanitiser and in the Python sanitiser. The ARN rule (12 or more digits inside `arn:aws`) does not change. Regex: `(?<!\d)\d{12}(?!\d)`, the same as `agents/cerberus_core/masking.py`. The ARN rule runs first; neither sanitiser does this order yet.

Open owner choice O1 (ADR 0024 Amendment 1, "Summary for the PR"): also mask the dashed 4-4-4 form. Not decided. Build option (a), bare digits only, until the owner chooses (b).

Scope and limits: ADR 0024 Amendment 1, "Scope of the guarantee".

## Slices

| Slice | Files | Hours |
|---|---|---|
| S1 Python sanitiser | `console/cerberus_console/sanitize.py`; `console/tests/test_sanitize.py`; `console/tests/fixtures/sanitize_parity.json` | 1 (U) |
| S2 Client sanitiser | `console/client-core/src/sanitize.ts`; `console/client-core/src/sanitize.test.ts` | 1 (U) |
| S3 TUI and web tests | `console/tui/src/app.test.tsx` (lines 511 to 514 pin the old paste); `console/tui/src/hostile.test.tsx` if it pins the old text | 1 (U) |
| S4 Rust oracle | none (the rule already exists in `rust/cerberus-core/src/mask.rs`) | 0 |
| S5 Threat model | `docs/security/console-threat-model.md` (row 47 and the sanitiser rows) | 0.5 (U) |

(U) means unverified: an estimate, not a figure from a source.

- S1 and S2: the shared fixture case `digits_outside_arn` changes to `run <ACCOUNT_ID> is not an ARN` in both suites.
- S3: a required web test through `clean()` (`console/web/src/composer.tsx`, `console/web/src/bound.ts`), and a check of byte counts on the runs, replay and security screens.

## Checks

- Test list: ADR 0024 Amendment 1, "Tests needed" (16 cases).
- `make verify`, and `make verify-full` if the threat model changes.
- `make rust-oracle-test` stays green (no change expected).
- `make threat-model-check` after S5.
- Sonnet security review before the PR (open items R1 to R3 in the amendment).
