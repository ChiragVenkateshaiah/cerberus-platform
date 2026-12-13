import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "@/App";
import { BANNED_WORDS } from "@/lib/security";
import type { Rec } from "@/lib/replay";
import { body, BAD, CLOSED, HOSTILE, ID_A, MARKUP, OPEN_UNKNOWN, SNAPSHOT, withFindings } from "@/test/security";

function setup(doc: unknown = body(), status = 200) {
  const stub = vi.fn((...args: [RequestInfo | URL]) =>
    Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve(doc), url: String(args[0]) } as Response),
  );
  vi.stubGlobal("fetch", stub);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
  return stub;
}

const main = () => screen.getByRole("main");
const text = () => main().textContent ?? "";

beforeEach(() => {
  window.location.hash = "#/security";
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("navigation and load", () => {
  it("has a third nav item, marks it, and asks /api/security once", async () => {
    const stub = setup();
    const nav = screen.getByRole("navigation", { name: "Console sections" });
    expect(within(nav).getAllByRole("button").map((b: HTMLElement) => b.textContent)).toEqual(["Replay", "Runs", "Security"]);
    expect(within(nav).getByRole("button", { name: "Security" })).toHaveAttribute("aria-current", "page");
    expect(await screen.findByRole("heading", { name: "Security checks" })).toBeInTheDocument();
    expect(stub.mock.calls.map((c) => String(c[0]))).toEqual(["/api/security"]);
    fireEvent.click(within(nav).getByRole("button", { name: "Replay" }));
    expect(window.location.hash).toBe("#/replay");
    fireEvent.click(within(nav).getByRole("button", { name: "Security" }));
    expect(window.location.hash).toBe("#/security");
    expect(document.title).toBe("Security checks - Cerberus Console");
  });
  it("shows the fixed failure text for a bad body or a failed request", async () => {
    setup({ ok: true, security: { schema_version: 1 } });
    expect(await screen.findByRole("alert")).toHaveTextContent("The recorded data did not load.");
  });
  it("shows the fixed failure text on a 500", async () => {
    setup({ ok: false }, 500);
    expect(await screen.findByRole("alert")).toHaveTextContent("The recorded data did not load.");
  });
});

describe("the committed snapshot", () => {
  it("shows date, short sha, the caveat, the zero headline and the not-run tools", async () => {
    setup();
    await screen.findByTestId("snapshot");
    const gen = SNAPSHOT.generated_at as string;
    expect(screen.getByTestId("snap-date")).toHaveTextContent(`${gen.slice(0, 10)} ${gen.slice(11, 16)} UTC`);
    expect(text()).toContain((SNAPSHOT.commit_sha as string).slice(0, 7));
    expect(text()).not.toContain(SNAPSHOT.commit_sha as string);
    expect(text()).toContain("These checks ran on that commit and date. They are checks, not a guarantee.");
    expect(screen.getByTestId("headline-count")).toHaveTextContent("0");
    expect(screen.getByTestId("headline")).toHaveTextContent("open at high, critical or unknown severity");
    expect(text()).toContain("the tool reported 0");
    const rows = within(screen.getByTestId("tools")).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(4);
    expect(within(rows[0]).getByText("not run")).toBeInTheDocument(); // codeql
    expect(within(rows[1]).getByText("2.10.1")).toBeInTheDocument();
    expect(within(rows[1]).getByText("yes")).toBeInTheDocument();
    expect(within(rows[3]).getByText("not run")).toBeInTheDocument(); // playwright-csp
  });
  it("shows the empty state for findings and the labelled summary with cited ids", async () => {
    setup();
    expect(await screen.findByText("No findings are recorded in this snapshot.")).toBeInTheDocument();
    expect(screen.queryByTestId("findings")).toBeNull();
    expect(screen.getByRole("heading", { name: "Summary written by a script from the rows below (no model)" })).toBeInTheDocument();
    const items = within(screen.getByTestId("summary")).getAllByRole("listitem");
    expect(items).toHaveLength(7);
    for (const li of items) expect(li.textContent).toMatch(/Cites:|cites no finding/);
    expect(items[0]).toHaveTextContent("not run for this snapshot");
  });
  it("never says clean, secure, passed, safe, production or agent", async () => {
    setup();
    await screen.findByTestId("snapshot");
    expect(text()).not.toMatch(BANNED_WORDS);
    expect(document.title).not.toMatch(BANNED_WORDS);
  });
});

describe("findings", () => {
  it("counts an open finding at unknown severity as high in the headline", async () => {
    setup(body(OPEN_UNKNOWN));
    await screen.findByTestId("findings");
    expect(screen.getByTestId("headline-count")).toHaveTextContent("1");
    expect(screen.getByTestId("n-open-unknown")).toHaveTextContent("1");
    expect(within(screen.getByTestId("summary")).getAllByRole("listitem")[1]).toHaveTextContent("the tool reported 1 finding.");
    expect(text()).toContain("Cites:");
    expect(text()).toContain(ID_A.slice(0, 8));
  });
  it("shows tool, rule id, severity and counts only for an open finding, though the data carries more", async () => {
    setup(body(OPEN_UNKNOWN));
    const list = await screen.findByTestId("findings");
    const li = within(list).getAllByRole("listitem")[0];
    expect(li).toHaveTextContent("Unknown (counted as high)");
    expect(li).toHaveTextContent("Open");
    expect(li).toHaveTextContent("GHSA-test");
    for (const leak of ["leaky-package", "GHSA-cccc-ffff-gggg", "console/secret_file.py", "secret_file", "77", "Package", "Advisory", "Path"]) {
      expect(text(), leak).not.toContain(leak);
    }
  });
  it("shows package, advisory, path, line and the PR number as text for fixed and accepted findings", async () => {
    setup(body(CLOSED));
    const list = await screen.findByTestId("findings");
    const [fixed, accepted] = within(list).getAllByRole("listitem");
    for (const want of ["somepkg", "GHSA-cccc-ffff-gggg", "console/cerberus_app/data.py:42", "#321"]) {
      expect(fixed).toHaveTextContent(want);
    }
    expect(accepted).toHaveTextContent("otherpkg");
    expect(accepted).toHaveTextContent("Accepted because used in development only.");
    expect(main().querySelectorAll("a, img, script, iframe, [href], [src]")).toHaveLength(0);
    expect(screen.getByTestId("headline-count")).toHaveTextContent("0");
  });
  it("renders a finding with an unknown tool or severity as fixed fallback text", async () => {
    const odd = withFindings([]);
    odd.findings = [{ id: ID_A, tool: "x", rule_id: "r", severity: "weird", state: "weird", location: null }];
    setup(body(odd));
    const list = await screen.findByTestId("findings");
    expect(list).toHaveTextContent("A severity the app does not know");
    expect(list).toHaveTextContent("A state the app does not know");
    expect(list).toHaveTextContent("A tool the app does not know");
    expect(list).not.toHaveTextContent("weird");
  });
});

describe("hostile snapshot content", () => {
  it("renders as text only: no hostile string, no markup, no link, no handler", async () => {
    setup(body(HOSTILE as unknown as Rec));
    await screen.findByTestId("snapshot");
    const t = text();
    for (const m of MARKUP) expect(t).not.toContain(m);
    expect(t).not.toContain(BAD.slice(0, 20));
    expect(t).not.toMatch(BANNED_WORDS);
    expect(main().querySelectorAll("script, img, iframe, a, [href], [src], [onerror], [onclick]")).toHaveLength(0);
    for (const el of main().querySelectorAll("*")) {
      for (const a of el.getAttributeNames()) expect(a.startsWith("on"), a).toBe(false);
    }
    expect(screen.getByTestId("snap-date")).toHaveTextContent("not shown");
  });
});

describe("empty and not-run extremes", () => {
  it("renders a snapshot with no tools and no summary without a crash", async () => {
    setup(body({ ...SNAPSHOT, tools: [], summary: [] }));
    await screen.findByTestId("snapshot");
    expect(within(screen.getByTestId("tools")).getAllByRole("row")).toHaveLength(1);
    expect(within(screen.getByTestId("summary")).queryAllByRole("listitem")).toHaveLength(0);
  });
  it("shows 'not run' for every tool that did not run", async () => {
    const tools = (SNAPSHOT.tools as Rec[]).map((t) => ({ ...t, ran: false, exit_code: null }));
    setup(body({ ...SNAPSHOT, tools }));
    await screen.findByTestId("tools");
    expect(within(screen.getByTestId("tools")).getAllByText("not run")).toHaveLength(4);
  });
});
