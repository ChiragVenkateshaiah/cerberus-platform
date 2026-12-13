import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "@/App";
import hostile from "@/test/hostile.json";
import { DETAIL, fakeFetch, RUNS, runsBody, WINDOWS } from "@/test/windows";
import type { Rec } from "@/lib/replay";

const SCALE = RUNS.filter((r) => r.family === "scale");
const LAUNCH = RUNS.filter((r) => r.family === "launch");
const ONE = "exercise-20261007T145442Z";

function setup(opts: { runs?: Rec[]; detail?: Record<string, unknown>; fetch?: typeof fetch } = {}) {
  const stub = vi.fn(opts.fetch ?? fakeFetch(WINDOWS, opts.runs ?? RUNS, opts.detail ?? DETAIL));
  vi.stubGlobal("fetch", stub);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
  return stub;
}

const calls = (stub: ReturnType<typeof vi.fn>) => stub.mock.calls.map((c) => String(c[0]));

beforeEach(() => {
  window.location.hash = "#/runs";
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("navigation", () => {
  it("shows Replay and Runs, marks the current one and switches by the hash", async () => {
    setup();
    const nav = screen.getByRole("navigation", { name: "Console sections" });
    expect(within(nav).getByRole("button", { name: "Runs" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("button", { name: "Replay" })).not.toHaveAttribute("aria-current");
    expect(await screen.findByRole("heading", { name: "Run explorer" })).toBeInTheDocument();
    fireEvent.click(within(nav).getByRole("button", { name: "Replay" }));
    expect(window.location.hash).toBe("#/replay");
    expect(await screen.findByRole("button", { name: "Replay a real outage" })).toBeInTheDocument();
    fireEvent.click(within(nav).getByRole("button", { name: "Runs" }));
    expect(window.location.hash).toBe("#/runs");
  });
});

describe("tabs and list", () => {
  it("has three tabs with their counts and lists the scale runs first", async () => {
    setup();
    expect(await screen.findByRole("tab", { name: `Scale runs (${SCALE.length})` })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: `Launch Day (${LAUNCH.length})` })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: `E1 windows (${WINDOWS.length})` })).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Scale runs list" });
    expect(within(list).getAllByRole("button")).toHaveLength(SCALE.length);
  });

  it("switches to Launch Day and E1 windows (Radix tabs activate on a mouse down)", async () => {
    setup();
    const launch = await screen.findByRole("tab", { name: /^Launch Day/ });
    fireEvent.mouseDown(launch, { button: 0, ctrlKey: false });
    const list = await screen.findByRole("list", { name: "Launch Day list" });
    expect(within(list).getAllByRole("button")).toHaveLength(LAUNCH.length);
    expect(screen.getByText(/no end time, run time or cost/)).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole("tab", { name: /^E1 windows/ }), { button: 0, ctrlKey: false });
    const e1 = await screen.findByRole("list", { name: "E1 windows list" });
    expect(within(e1).getAllByRole("button")).toHaveLength(WINDOWS.length);
  });
});

describe("facts panel", () => {
  it("shows the empty state, then the facts with source and estimate labels", async () => {
    const stub = setup();
    expect(await screen.findByText("Select a run in the list to see its facts.")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${ONE}`) }));
    expect(window.location.hash).toBe(`#/runs/${ONE}`);
    const facts = await screen.findByTestId("facts");
    expect(await within(facts).findByText("Checks")).toBeInTheDocument();
    expect(within(facts).getByRole("heading", { name: ONE })).toHaveFocus();
    expect(within(facts).getByText("recorded run of synthetic data")).toBeInTheDocument();
    expect(within(facts).getByText("Succeeded")).toBeInTheDocument();
    const cost = within(facts).getByText("Cost").parentElement;
    expect(cost).toHaveTextContent(/\$0\.0868 \(estimated\)/);
    expect(cost).toHaveTextContent("Source: run detail");
    expect(within(facts).getByText("Kind").parentElement).toHaveTextContent("Source: run list");
    expect(facts).toHaveTextContent("Source: observability/scale/runs/exercise-20261007T145442Z.json");
    expect(facts).toHaveTextContent("Cost figures are an estimate, not a bill.");
    expect(facts).toHaveTextContent("InvokeIngestion");
    expect(calls(stub)).toContain(`/api/runs/${ONE}`);
  });

  it("lets a long id wrap only after a hyphen and keeps its text and name", async () => {
    setup();
    const button = await screen.findByRole("button", { name: new RegExp(`^${ONE}`) });
    fireEvent.click(button);
    const facts = await screen.findByTestId("facts");
    const heading = within(facts).getByRole("heading", { name: ONE });
    for (const el of [button.querySelector("span.font-mono")!, heading]) {
      expect(el.textContent).toBe(ONE);
      const breaks = [...el.querySelectorAll("wbr")];
      expect(breaks).toHaveLength(ONE.split("-").length - 1);
      for (const w of breaks) {
        expect(w.previousSibling?.textContent).toBe("-");
        expect(w).toHaveAttribute("aria-hidden", "true");
      }
    }
  });

  it("shows no source path when generated_from does not list it", async () => {
    const base = fakeFetch(WINDOWS, RUNS, DETAIL);
    const unlisted = (input: RequestInfo | URL) =>
      String(input) === "/api/runs"
        ? Promise.resolve({
            ok: true,
            status: 200,
            json: () =>
              Promise.resolve({
                ...runsBody(WINDOWS, RUNS),
                generated_from: [{ path: "observability/scale/runs/other.json", sha: "a".repeat(40) }],
              }),
          } as Response)
        : base(input);
    setup({ fetch: unlisted as typeof fetch });
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${ONE}`) }));
    const facts = await screen.findByTestId("facts");
    expect(await within(facts).findByText("Checks")).toBeInTheDocument();
    expect(facts).toHaveTextContent("Recorded run of synthetic data. Illustrative values / synthetic.");
    expect(facts).not.toHaveTextContent("observability/scale/runs/");
    expect(facts).not.toHaveTextContent("Source file");
  });

  it("opens the facts of an id in the hash and moves the tab to its group", async () => {
    window.location.hash = "#/runs/w03";
    setup();
    const facts = await screen.findByTestId("facts");
    expect(within(facts).getByRole("heading", { name: "w03" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /^E1 windows/ })).toHaveAttribute("aria-selected", "true");
    expect(await within(facts).findByText("Truth")).toBeInTheDocument();
    expect(facts).toHaveTextContent("Source: agents/triage/frozen/records/w03.json");
    fireEvent.click(within(facts).getByRole("button", { name: "Open replay" }));
    expect(window.location.hash).toBe("#/replay/w03");
  });

  it("an id that is not in the loaded list asks the server for nothing", async () => {
    window.location.hash = "#/runs/not-a-real-run";
    const stub = setup();
    expect(await screen.findByText("That run is not in the loaded list.")).toBeInTheDocument();
    expect(calls(stub)).toEqual(["/api/runs"]);
  });

  it("a hash id that fails the id rule is not a runs route and asks for nothing", async () => {
    window.location.hash = "#/runs/a%2Fb";
    const stub = setup();
    expect(await screen.findByRole("button", { name: "Replay a real outage" })).toBeInTheDocument();
    expect(calls(stub)).toEqual(["/api/runs"]);
  });

  it("shows a fixed error when the detail does not load", async () => {
    const base = fakeFetch();
    setup({
      fetch: ((input: RequestInfo | URL) =>
        String(input).startsWith("/api/runs/") ? base("/api/nope") : base(input)) as typeof fetch,
    });
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${ONE}`) }));
    expect(await screen.findByText("The facts of this run did not load.")).toBeInTheDocument();
  });
});

describe("empty and error states", () => {
  it("says so when a group has no runs", async () => {
    setup({ runs: SCALE });
    fireEvent.mouseDown(await screen.findByRole("tab", { name: /^Launch Day \(0\)/ }), { button: 0, ctrlKey: false });
    expect(await screen.findByText("No runs in this group.")).toBeInTheDocument();
  });

  it("shows one fixed message when /api/runs fails", async () => {
    setup({ fetch: (() => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) })) as unknown as typeof fetch });
    expect(await screen.findByRole("alert")).toHaveTextContent("The recorded data did not load.");
  });
});

describe("the scale chart", () => {
  it("has a text alternative, bars and a data table with every scale run", async () => {
    setup();
    const chart = await screen.findByTestId("scale-chart");
    const img = within(chart).getByRole("img");
    expect(img).toHaveAttribute("aria-label", expect.stringContaining("Bar chart of run time"));
    expect(img.querySelectorAll("svg")).toHaveLength(SCALE.length);
    const table = within(chart).getByRole("table", { hidden: true });
    expect(within(table).getAllByRole("row", { hidden: true })).toHaveLength(SCALE.length + 1);
    expect(chart).toHaveTextContent("(estimated)");
    expect(chart).toHaveTextContent("(synthetic)");
  });
});

describe("hostile data is text", () => {
  const strings = hostile as string[];
  const MAX = 200;

  it.each(strings.map((s, i) => [i, s] as const))("string %i renders as text only", async (_i, bad) => {
    const run: Rec = {
      ...SCALE[0],
      id: "x-run",
      kind: bad,
      status: bad,
      steps: [{ state: bad, seconds: 1 }],
    };
    const detail = {
      "x-run": {
        facts: [{ label: bad, value: bad, unit: bad }],
        checks: [{ name: bad, status: bad }],
      },
    };
    setup({ runs: [run], detail });
    fireEvent.click(await screen.findByRole("button", { name: /^x-run/ }));
    const facts = await screen.findByTestId("facts");
    await within(facts).findByText("Checks");
    const root = document.body;
    expect(root.querySelectorAll("script, img, iframe, a, object, embed")).toHaveLength(0);
    expect(document.querySelectorAll("[onerror], [onclick], [href], [src]")).toHaveLength(0);
    if (bad.trim() !== "" && bad.length < MAX && !bad.includes("\x00")) {
      const text = (facts.textContent ?? "").replace(/\s+/g, " ");
      expect(text).toContain(bad.trim().replace(/\s+/g, " "));
    }
  });

  it("drops a run whose id fails the id rule", async () => {
    const bad = { ...SCALE[0], id: "<img src=x onerror=alert(1)>" };
    setup({ runs: [bad, { ...SCALE[1] }] });
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^exercise|^rehearsal|^demo/ })).toHaveLength(1));
    expect(document.querySelectorAll("img")).toHaveLength(0);
  });
});
