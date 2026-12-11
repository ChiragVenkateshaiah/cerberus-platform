// The per-response CSP nonce. The local server replaces the literal `__CSP_NONCE__` in the
// built index.html with a fresh nonce on every response and puts the same nonce in the
// `style-src` of the CSP header. Under the Vite dev server or in tests the literal stays, and
// no nonce is used (the dev CSP is looser and no CSP applies in tests).
const PLACEHOLDER = "__CSP_NONCE__";

export function cspNonce(): string | undefined {
  if (typeof document === "undefined") return undefined;
  const value = document.querySelector('meta[name="csp-nonce"]')?.getAttribute("content");
  return value && value !== PLACEHOLDER ? value : undefined;
}
