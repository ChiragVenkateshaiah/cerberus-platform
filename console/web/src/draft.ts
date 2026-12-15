// The draft helpers of the composer (ADR 0040 D2). No JSX here, so bun test can import them.
// The limit is in UTF-8 bytes (ADR 0039 D2). maxlength counts UTF-16 units, so it is only a first guard.
const encoder = new TextEncoder();

/** The UTF-8 size of a text in bytes. */
export function byteLength(text: string): number {
  return encoder.encode(text).byteLength;
}

/** Cut a text to at most maxBytes of UTF-8. A character is never split. */
export function clampBytes(text: string, maxBytes: number): string {
  if (byteLength(text) <= maxBytes) return text;
  let out = "";
  let used = 0;
  for (const ch of text) {
    const size = byteLength(ch);
    if (used + size > maxBytes) break;
    out += ch;
    used += size;
  }
  return out;
}
