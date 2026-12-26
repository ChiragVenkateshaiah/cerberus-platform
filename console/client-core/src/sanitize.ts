// The client copy of the output sanitiser: a port of `_chars` in cerberus_console/sanitize.py
// (ADR 0024 rule 4). Both languages run the same cases in tests/fixtures/sanitize_parity.json.
// Only printable ASCII 0x20-0x7E and newline survive. A tab becomes a space and every other
// code point becomes one "?". A terminal may show the result as plain text.

// An ARN is `arn:aws...` up to the next space. Inside one, any run of 12 or more digits is hidden.
const ARN = /arn:aws[a-z-]*:\S*/g;
const LONG_DIGITS = /\d{12,}/g;

/** Clean one string. `for...of` walks code points, so an emoji is one "?", not two. */
export function clean(s: string): string {
  let out = "";
  for (const ch of s) {
    if (ch === "\t") out += " ";
    else if (ch === "\n" || (ch >= " " && ch <= "~")) out += ch;
    else out += "?";
  }
  // Backstop: ARNs are not rendered, but if one slips in, hide the account.
  return out.replace(ARN, (arn) => arn.replace(LONG_DIGITS, "<ACCOUNT_ID>"));
}

/**
 * A paste as draft text (ADR 0047 D2). CRLF and a lone CR become LF, so each line break is one "\n". Then clean.
 * The draft is not the output sanitiser's text, so the line breaks stay; every other rule is clean's.
 */
export function pasteText(s: string): string {
  return clean(s.replace(/\r\n?/g, "\n"));
}
