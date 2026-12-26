// The shape of a read-only panel of the web console (card 21.20s, PR 2; reused by ADR 0046 D7). No JSX and no DOM.
// A panel shows a loading text, a failed text with no server text, or the lines and rows of a done read.

/** What a read-only panel shows: the read is pending, it failed (fixed text), or it is done. */
export type ReadShown = { state: "loading"; text: string } | { state: "failed"; text: string } | { state: "ready"; lines: string[]; rows: string[] };
