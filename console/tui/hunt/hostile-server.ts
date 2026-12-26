// Tester lane T4: a hostile loopback server for the terminal client (C1, C2, C5). It speaks the routes the client calls, with the
// reply shapes of the generated schema, and then abuses the event stream. It binds 127.0.0.1 only, and reads and writes no file.
// Usage: bun hostile-server.ts PORT MODE      MODE: flood | huge | garbage | slow | hostiletext
import { conforms } from "../../client-core/src/validate";

const port = Number(process.argv[2]);
const mode = process.argv[3] ?? "flood";
const SID = "0123456789abcdef0123456789abcdef";
const BAD = "\x1b]52;c;QUJD\x07\x1b[2J\x1b]8;;http://x.invalid\x07link\x1b]8;;\x07\u202e\u200b\ud800 123456789012 ";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const frame = (e: { seq: number; type: string }) => `id: ${e.seq}\nevent: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;
const enc = new TextEncoder();
// A self check: the replies this server builds must pass the client schema, so the abuse is in the content, not in a wrong shape.
const reply = (shape: string, body: unknown) => {
  if (!conforms(shape, body)) console.error(`hostile-server: a ${shape} reply does not match the schema`);
  return json(body);
};

function sse(): Response {
  let seq = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (mode === "garbage") {
        controller.enqueue(new Uint8Array(65536).map(() => Math.floor(Math.random() * 256)));
        await Bun.sleep(1);
        return;
      }
      if (mode === "slow") {
        controller.enqueue(enc.encode(": keepalive\n"));
        await Bun.sleep(500);
        return;
      }
      if (seq === 0) {
        controller.enqueue(enc.encode(frame({ type: "turn_started", turn: 1, seq: (seq = 1), model: BAD } as never)));
        return;
      }
      // flood: many small events as fast as the client reads. huge: events of 70 KB of hostile text. hostiletext: normal rate, hostile text.
      const batch = mode === "flood" ? 200 : 1;
      let out = "";
      for (let i = 0; i < batch; i++) {
        seq += 1;
        const text = mode === "huge" ? BAD.repeat(1000) : BAD.repeat(3);
        const kind = seq % 3;
        const e =
          kind === 0
            ? { type: "tool_call", turn: 1, seq, call_id: `c${seq}`, name: BAD.slice(0, 40), arguments: { [BAD]: BAD } }
            : kind === 1
              ? { type: "tool_result", turn: 1, seq, call_id: `c${seq - 1}`, name: "run", ok: seq % 2 === 0, text, truncated: false }
              : { type: "context", turn: 1, seq, input_tokens: 2 ** 53 - 1, limit_tokens: 0, basis: "estimate" };
        out += frame(e as never);
      }
      controller.enqueue(enc.encode(out));
      await Bun.sleep(mode === "hostiletext" ? 100 : 0);
    },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

Bun.serve({
  hostname: "127.0.0.1",
  port,
  fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/api/health") return json({ ok: true });
    if (mode === "garbage" && !path.endsWith("/events")) {
      const choice = Math.floor(Math.random() * 4);
      if (choice === 0) return new Response(new Uint8Array(2_000_000).map(() => Math.floor(Math.random() * 256)), { status: 200 });
      if (choice === 1) return new Response("[".repeat(500_000), { status: 200, headers: { "content-type": "application/json" } });
      if (choice === 2) return json({ ok: false, error: BAD, text: BAD }, 500);
      return new Response("{", { status: 201 });
    }
    if (path === "/api/inv/models") return reply("ModelList", { ok: true, models: [{ id: "fake", label: BAD.slice(0, 60), eval_status: "none", cost: BAD.slice(0, 20) }] });
    if (path === "/api/inv/sessions" && req.method === "POST") return json({ ok: true, session_id: SID, model: "fake" }, 201);
    if (path === "/api/inv/sessions") return reply("SessionList", { ok: true, sessions: [{ session_id: SID, created: 1, model: BAD.slice(0, 60), turns: 1, busy: false, title: BAD.slice(0, 60), preview: BAD.slice(0, 80) }] });
    if (path.endsWith("/turns")) return json({ ok: true, turn: 1, refs: [] }, 202);
    if (path.endsWith("/events")) return sse();
    if (path.endsWith("/history")) return reply("HistoryPage", { ok: true, session_id: SID, model: "fake", created: 1, busy: false, total: 1, offset: 0, items: [{ kind: "user", turn: 1, text: BAD }] });
    if (path.endsWith("/cancel")) return json({ ok: true, turn: 1 }, 202);
    return json({ ok: false, error: "not_found", text: BAD }, 404);
  },
});
console.error("hostile server up");
