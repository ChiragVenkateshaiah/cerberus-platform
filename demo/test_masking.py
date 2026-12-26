"""Tests of the masking rule (demo/masking.py). Run: python3 demo/test_masking.py (stdlib only).

The sample screens hold a 32-hex session id, a 64-hex hash, a 12-digit number and normal words.
The id and the hash and the number must go. The words must stay.
"""

from __future__ import annotations

import unittest

from masking import HEX_TOKEN, NUMBER_TOKEN, leaks, mask_capture, mask_capture_line, mask_plain

SESSION = "3f9a1c0e7b2d4a6f8e1c5b9d0a7f2e4c"  # 32 hex characters
HASH = "9f8e7d6c5b4a39281706f5e4d3c2b1a0" * 2  # 64 hex characters
TWELVE = "123456789012"
WORDS = "tokenizer Cerberus 0.1.0-dev exercise-2026-12-20T10-00Z facade"


class MaskPlainTests(unittest.TestCase):
    def test_session_id_is_masked(self) -> None:
        text = f"session {SESSION} is open"
        self.assertNotIn(SESSION, mask_plain(text))
        self.assertIn(HEX_TOKEN, mask_plain(text))

    def test_hash_is_masked(self) -> None:
        self.assertEqual(mask_plain(HASH), HEX_TOKEN)

    def test_twelve_digits_are_masked(self) -> None:
        self.assertEqual(mask_plain(f"no {TWELVE} here"), f"no {NUMBER_TOKEN} here")

    def test_words_stay(self) -> None:
        self.assertEqual(mask_plain(WORDS), WORDS)

    def test_short_hex_and_short_numbers_stay(self) -> None:
        text = "export 8f3a1c0e and 2026 and 12345678901"  # 8 hex, 4 digits, 11 digits
        self.assertEqual(mask_plain(text), text)

    def test_no_leak_after_masking(self) -> None:
        screen = f"{SESSION}\n{HASH}\n{TWELVE}\n{WORDS}"
        self.assertEqual(leaks(mask_plain(screen)), [])
        self.assertNotEqual(leaks(screen), [])


class MaskCaptureTests(unittest.TestCase):
    def test_colour_code_inside_the_id_is_still_masked(self) -> None:
        split = SESSION[:10] + "\x1b[1m" + SESSION[10:20] + "\x1b[0m" + SESSION[20:]
        masked = mask_capture_line(f"\x1b[32mid {split}\x1b[0m end")
        self.assertIn(HEX_TOKEN, masked)
        self.assertEqual(leaks(masked), [])
        self.assertIn("\x1b[32m", masked)  # the colour code before the text stays

    def test_words_keep_their_colour_codes(self) -> None:
        line = f"\x1b[1m{WORDS}\x1b[0m"
        self.assertEqual(mask_capture_line(line), line)

    def test_capture_rows_are_limited(self) -> None:
        capture = "\n".join(["row"] * 40)
        self.assertEqual(len(mask_capture(capture, rows=32).split("\n")), 32)


if __name__ == "__main__":
    unittest.main()
