import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ScrollArea } from "@/components/ui/scroll-area";
import { cspNonce } from "@/lib/nonce";

function meta(content: string | null) {
  document.head.querySelectorAll('meta[name="csp-nonce"]').forEach((n) => n.remove());
  if (content === null) return;
  const m = document.createElement("meta");
  m.name = "csp-nonce";
  m.content = content;
  document.head.append(m);
}

afterEach(() => {
  cleanup();
  meta(null);
});

describe("cspNonce", () => {
  it("is undefined without the meta tag and for the unreplaced placeholder", () => {
    meta(null);
    expect(cspNonce()).toBeUndefined();
    meta("__CSP_NONCE__");
    expect(cspNonce()).toBeUndefined();
  });

  it("returns the per-response nonce the server wrote", () => {
    meta("abc123_-XYZ");
    expect(cspNonce()).toBe("abc123_-XYZ");
  });
});

describe("ScrollArea (Radix) injects an inline style element", () => {
  it("puts the nonce on it", () => {
    const { container } = render(<ScrollArea nonce="n0nce">x</ScrollArea>);
    const style = container.querySelector("style");
    expect(style).not.toBeNull();
    // Browsers hide the nonce attribute after parsing; React sets the property.
    expect(style?.nonce || style?.getAttribute("nonce")).toBe("n0nce");
  });
});
