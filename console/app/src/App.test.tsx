import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "./App";
import hostile from "@/test/hostile.json";
import { fakeFetch, win, WINDOWS } from "@/test/windows";
import { STEP_MS, type Win } from "@/lib/replay";

function setup(windows: Win[] = WINDOWS, reduced = false) {
  vi.stubGlobal("fetch", vi.fn(fakeFetch(windows)));
  vi.stubGlobal(
    "matchMedia",
    (query: string) =>
      ({
        matches: reduced && query.includes("prefers-reduced-motion"),
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList,
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
}

const thread = () => screen.getByTestId("thread");
const kinds = () => [...thread().children].map((n) => n.getAttribute("data-kind"));
const live = () => screen.getByTestId("live");

async function openWindow(id: string) {
  const lib = await screen.findByRole("region", { name: /Incident library/ }).catch(() => null);
  void lib;
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${id}`) }));
  await screen.findByRole("heading", { name: `Replay of window ${id}` });
}

beforeEach(() => {
  window.location.hash = "";
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("shell", () => {
  it("shows the product name, the data badge and the hero button", async () => {
    setup();
    expect(screen.getByRole("heading", { level: 1, name: "Cerberus Console" })).toBeInTheDocument();
    expect(screen.getByTestId("data-badge")).toHaveTextContent("Synthetic data, recorded");
    const hero = await screen.findByRole("button", { name: "Replay a real outage" });
    await waitFor(() => expect(hero).toBeEnabled());
  });

  it("lists the 8 frozen windows with a synthetic label and an outcome each", async () => {
    setup();
    expect(await screen.findByRole("heading", { name: "Incident library (synthetic)" })).toBeVisible();
    for (const w of WINDOWS) {
      expect(await screen.findByRole("button", { name: new RegExp(`^${String(w.id)}`) })).toBeInTheDocument();
    }
    expect(screen.getAllByText(/\(fictional\)|synthetic/i).length).toBeGreaterThan(0);
    expect(screen.getByText("Stopped")).toBeInTheDocument();
  });

  it("the hero button opens the first window", async () => {
    setup();
    const hero = await screen.findByRole("button", { name: "Replay a real outage" });
    await waitFor(() => expect(hero).toBeEnabled());
    fireEvent.click(hero);
    expect(await screen.findByRole("heading", { name: "Replay of window w01" })).toBeInTheDocument();
    expect(window.location.hash).toBe("#/replay/w01");
  });

  it("an unknown id in the hash shows the hero and asks the server for nothing", async () => {
    window.location.hash = "#/replay/zz9";
    setup();
    await screen.findByRole("button", { name: "Replay a real outage" });
    const calls = vi.mocked(fetch).mock.calls.map((c) => String(c[0]));
    expect(calls).toEqual(["/api/runs"]);
  });

  it("shows one fixed notice when the data does not load", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>,
    );
    expect((await screen.findAllByText("The recorded data did not load.")).length).toBeGreaterThan(0);
  });
});

describe("player", () => {
  it("starts with the question; Step adds a tool card; the last item is the answer", async () => {
    setup();
    await openWindow("w01");
    expect(kinds()).toEqual(["question"]);
    fireEvent.click(screen.getByRole("button", { name: "Step" }));
    fireEvent.click(screen.getByRole("button", { name: "Step" }));
    fireEvent.click(screen.getByRole("button", { name: "Step" }));
    expect(kinds()).toEqual(["question", "tool", "tool", "answer"]);
    expect(screen.getByRole("button", { name: "Step" })).toBeDisabled();
    expect(live()).toHaveTextContent("Answer: a finding on issuer p07.");
  });

  it("Play reveals an item at once, then one per timer tick; Pause stops it", async () => {
    vi.useFakeTimers();
    setup();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    fireEvent.click(screen.getByRole("button", { name: "Replay a real outage" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(kinds()).toEqual(["question", "tool"]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STEP_MS);
    });
    expect(kinds()).toEqual(["question", "tool", "tool"]);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(live()).toHaveTextContent("Paused.");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STEP_MS * 3);
    });
    expect(kinds()).toEqual(["question", "tool", "tool"]);
  });

  it("Show all shows everything; Restart goes back to the question and clears the evidence", async () => {
    setup();
    await openWindow("w03");
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(kinds()).toEqual(["question", "tool", "tool", "answer"]);
    expect(live()).toHaveTextContent("All 4 items shown.");
    fireEvent.click(screen.getByRole("button", { name: /Show evidence t1 for number 1/ }));
    expect(screen.getByTestId("evidence")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));
    expect(kinds()).toEqual(["question"]);
    expect(screen.queryByTestId("evidence")).toBeNull();
    expect(live()).toHaveTextContent("Replay restarted.");
  });

  it("moves the focus to a control that stays enabled when the focused one turns disabled", async () => {
    setup();
    await openWindow("w04"); // question, tool, stopped
    const step = screen.getByRole("button", { name: "Step" });
    step.focus();
    fireEvent.click(step);
    fireEvent.click(step);
    expect(step).toBeDisabled();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Restart" }));
  });

  it("a tool card is a button with aria-expanded and aria-controls", async () => {
    setup();
    await openWindow("w01");
    fireEvent.click(screen.getByRole("button", { name: "Step" }));
    const head = screen.getByRole("button", { name: /t1 window_overview/ });
    expect(head).toHaveAttribute("aria-expanded", "false");
    const bodyId = head.getAttribute("aria-controls") ?? "";
    expect(document.getElementById(bodyId)).toHaveAttribute("hidden");
    fireEvent.click(head);
    expect(head).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(bodyId)).not.toHaveAttribute("hidden");
  });

  it("a stopped window shows the notice and no answer or chips", async () => {
    setup();
    await openWindow("w04");
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(kinds()).toEqual(["question", "tool", "stopped"]);
    const stopped = screen.getByRole("group", { name: "Stopped window" });
    expect(stopped).toHaveTextContent("stopped before an answer");
    expect(stopped).toHaveTextContent("input cap");
    expect(screen.queryAllByRole("button", { name: /Show evidence/ })).toHaveLength(0);
  });
});

describe("citations and evidence", () => {
  it("chips are toggle buttons that mark the cited row and column; labels use the position", async () => {
    setup();
    await openWindow("w03");
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    const a = screen.getByRole("button", { name: "Show evidence t1 for number 1" });
    const b = screen.getByRole("button", { name: "Show evidence t2 for number 2" });
    expect([a.textContent, b.textContent]).toEqual(["t1", "t2"]);
    expect(a).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(a);
    expect(a).toHaveAttribute("aria-pressed", "true");
    const table = within(screen.getByTestId("evidence")).getByRole("table");
    const cols = within(table).getAllByRole("columnheader");
    expect(cols.map((c) => c.textContent)).toEqual(["issuer", "reject_rate", "volume"]);
    expect(cols.map((c) => c.getAttribute("scope"))).toEqual(["col", "col", "col"]);
    expect(cols.filter((c) => c.dataset.hit).map((c) => c.textContent)).toEqual(["reject_rate"]);
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(8);
    expect(rows.map((r) => r.dataset.sel === "true")).toEqual([false, false, true, false, false, false, false, false]);
    expect(rows[2].children[0].tagName).toBe("TH");
    expect(rows[2].children[0]).toHaveAttribute("scope", "row");
    expect([...table.querySelectorAll("td[data-hit]")].map((c) => c.textContent)).toEqual(["0.083"]);
    fireEvent.click(b);
    expect(a).toHaveAttribute("aria-pressed", "false");
    expect(b).toHaveAttribute("aria-pressed", "true");
    expect([...screen.getByTestId("evidence").querySelectorAll("td[data-hit]")].map((c) => c.textContent)).toEqual(["0.09"]);
  });

  it("w07: the invented peak is unsupported and has no chip", async () => {
    setup();
    await openWindow("w07");
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole("button", { name: "Step" }));
    expect(screen.getAllByRole("button", { name: /Show evidence/ })).toHaveLength(1);
    const marks = [...document.querySelectorAll("[data-unsupported]")].map((n) => n.textContent);
    expect(marks).toEqual(["unsupported, no tool evidence"]);
    expect(live()).toHaveTextContent("Answer: a finding on issuer p05. 1 number unsupported.");
  });

  it("w08: issuer p99 is unsupported because no tool named it; its number still resolves", async () => {
    setup();
    await openWindow("w08");
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(thread()).toHaveTextContent("p99 (unsupported, no tool evidence)");
    expect(screen.getAllByRole("button", { name: /Show evidence/ })).toHaveLength(1);
    expect(document.querySelectorAll("[data-unsupported]")).toHaveLength(0);
  });

  it("Show rows in evidence opens the table with nothing marked", async () => {
    setup();
    await openWindow("w01");
    fireEvent.click(screen.getByRole("button", { name: "Step" }));
    fireEvent.click(screen.getByRole("button", { name: /t1 window_overview/ }));
    fireEvent.click(screen.getByRole("button", { name: "Show rows in evidence" }));
    const ev = screen.getByTestId("evidence");
    expect(ev).toHaveTextContent("t1 window_overview");
    expect(ev.querySelectorAll("[data-hit]")).toHaveLength(0);
  });
});

describe("reduced motion", () => {
  it("shows every item at once, disables Play and starts no timer", async () => {
    const spy = vi.spyOn(window, "setTimeout");
    setup(WINDOWS, true);
    await openWindow("w01");
    expect(kinds()).toEqual(["question", "tool", "tool", "answer"]);
    expect(screen.getByRole("button", { name: "Play" })).toBeDisabled();
    expect(screen.getByText(/Reduced motion is on/)).toBeInTheDocument();
    expect(live()).toHaveTextContent("All 4 items shown.");
    expect(spy.mock.calls.filter((c) => c[1] === STEP_MS)).toHaveLength(0);
    spy.mockRestore();
  });
});

describe("accessibility structure", () => {
  it("has exactly one aria-live region", async () => {
    setup();
    await openWindow("w01");
    expect(document.querySelectorAll("[aria-live], [role=status], [role=alert]")).toHaveLength(1);
  });
});

describe("hostile data is text", () => {
  const strings = hostile as string[];

  it.each(strings.map((s, i) => [i, s] as const))("string %i renders as text only", async (_i, bad) => {
    const w = win("w03");
    w.id = "w03";
    w.steps = [
      {
        n: 1,
        tool: bad,
        args_summary: bad,
        result_summary: { row_count: 1, rows: [{ issuer: bad, reject_rate: 0.083, [bad]: bad }] },
      },
    ];
    w.answer = {
      finding: true,
      issuer: bad,
      type: bad,
      start: bad,
      note: bad,
      numbers: [{ label: bad, value: 0.083, cite: "t1:rows.0.reject_rate" }],
    };
    setup([w]);
    await openWindow("w03");
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    fireEvent.click(screen.getByRole("button", { name: /Show evidence t1/ }));
    const root = document.getElementById("root") ?? document.body;
    expect(root.querySelectorAll("script, img, iframe, a, svg, object, embed").length).toBe(0);
    expect(document.querySelectorAll("[onerror], [onclick], [href], [src]")).toHaveLength(0);
    const text = root.textContent ?? "";
    if (bad.trim() !== "" && bad.length < 200 && !bad.includes("\x00")) {
      expect(text.replace(/\s+/g, " ")).toContain(bad.trim().replace(/\s+/g, " "));
    }
  });

  it("drops a library id that fails the id rule", async () => {
    const bad = { ...win("w01"), id: "<img src=x onerror=alert(1)>" };
    setup([bad, win("w02")]);
    expect(await screen.findByRole("button", { name: /^w02/ })).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: /img/ })).toHaveLength(0);
    expect(document.querySelectorAll("img")).toHaveLength(0);
  });
});
