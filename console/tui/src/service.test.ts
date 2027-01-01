// Discovery of the shared service (card 21.23f): each refusal of a record, and the health probe.
// A temp HOME and an injected fetch: no network and no server.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FetchLike } from "console-client-core";
import { discoverService, UNTRUSTED_TEXT } from "./service";

let home: string;
let folder: string;
let calls: { url: string; init: RequestInit }[];
const GOOD = JSON.stringify({ ok: true, investigator: true });

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "cerberus-svc-"));
  folder = join(home, ".cerberus");
  mkdirSync(folder);
  chmodSync(folder, 0o700);
  calls = [];
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

function answer(body = GOOD, status = 200): FetchLike {
  return async (url, init) => {
    calls.push({ url, init });
    return new Response(body, { status });
  };
}

function write(name: string, text: string, mode = 0o600): void {
  writeFileSync(join(folder, name), text);
  chmodSync(join(folder, name), mode);
}
const record = (port = 4242, pid = process.pid) => write("service.port", `${port} ${pid}\n`);
const discover = (fetch = answer(), timeoutMs?: number) => discoverService({ home, fetch, timeoutMs });
const FOUND = { url: "http://127.0.0.1:4242" };
const NOTICE = { notice: UNTRUSTED_TEXT };

test("a good record and a good health answer give the URL, with no token in the request", async () => {
  record();
  write("console.token", "a".repeat(64));
  expect(await discover()).toEqual(FOUND);
  expect(calls.map((c) => c.url)).toEqual(["http://127.0.0.1:4242/api/health"]);
  const init = calls[0].init;
  expect(init.headers).toBeUndefined();
  expect(init.redirect).toBe("error");
  expect(init.method).toBe("GET");
  expect(init.signal).toBeDefined();
  expect((init as RequestInit & { proxy?: unknown }).proxy).toBe(false);
});

test("an HTTP proxy in the environment never gets the health request", async () => {
  let proxied = 0;
  const proxy = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      proxied++;
      return new Response(GOOD);
    },
  });
  // A port with no listener: a server takes one and stops.
  const gone = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("") });
  const dead = gone.port!;
  gone.stop(true);
  try {
    record(dead);
    const code = `import { discoverService } from ${JSON.stringify(join(import.meta.dir, "service.ts"))};
      const found = await discoverService({ home: ${JSON.stringify(home)}, fetch });
      process.stdout.write(JSON.stringify(found));`;
    const address = `http://127.0.0.1:${proxy.port}`;
    const child = Bun.spawn([process.execPath, "-e", code], {
      env: { HTTP_PROXY: address, http_proxy: address, ALL_PROXY: address },
      stdout: "pipe",
    });
    expect(await new Response(child.stdout).text()).toBe("{}");
    expect(await child.exited).toBe(0);
    expect(proxied).toBe(0);
  } finally {
    proxy.stop(true);
  }
});

test("no folder and no port record give nothing, with no notice and no request", async () => {
  expect(await discover()).toEqual({});
  rmSync(folder, { recursive: true });
  expect(await discover()).toEqual({});
  expect(calls).toEqual([]);
});

test("with no port record, a folder open to others or a linked folder gives no notice", async () => {
  chmodSync(folder, 0o755);
  expect(await discover()).toEqual({});
  rmSync(folder, { recursive: true });
  const real = join(home, "real");
  mkdirSync(real, { mode: 0o700 });
  symlinkSync(real, folder);
  expect(await discover()).toEqual({});
  expect(calls).toEqual([]);
});

test("the disabled flag: absent or false is enabled, true or other text is not", async () => {
  record();
  write("service.disabled", "false\n");
  expect(await discover()).toEqual(FOUND);
  for (const text of ["true\n", "false", "False\n", "", "no\n", "false\n\n", "x".repeat(100), "\xff\xfe"]) {
    write("service.disabled", text);
    expect((await discover()).url).toBeUndefined();
  }
});

test("a flag that is a link, a FIFO, a folder, a hard link or open to others is not trusted", async () => {
  record();
  const flag = join(folder, "service.disabled");
  const shapes: (() => void)[] = [
    () => write("service.disabled", "false\n", 0o644),
    () => {
      write("target", "false\n");
      symlinkSync(join(folder, "target"), flag);
    },
    () => {
      write("other", "false\n");
      linkSync(join(folder, "other"), flag);
    },
    () => expect(Bun.spawnSync(["mkfifo", flag]).exitCode).toBe(0),
    () => mkdirSync(flag, { mode: 0o700 }),
  ];
  for (const make of shapes) {
    make();
    expect(await discover()).toEqual(NOTICE);
    rmSync(flag, { recursive: true, force: true });
  }
  expect(calls).toEqual([]);
});

test("each port file that is not a private regular file is refused with the notice", async () => {
  const path = join(folder, "service.port");
  const text = `4242 ${process.pid}\n`;
  const shapes: (() => void)[] = [
    () => write("service.port", text, 0o644),
    () => write("service.port", text, 0o620),
    () => {
      write("target", text);
      symlinkSync(join(folder, "target"), path);
    },
    () => {
      write("other", text);
      linkSync(join(folder, "other"), path);
    },
    () => expect(Bun.spawnSync(["mkfifo", path]).exitCode).toBe(0),
    () => mkdirSync(path, { mode: 0o700 }),
  ];
  for (const make of shapes) {
    make();
    expect(await discover()).toEqual(NOTICE);
    rmSync(path, { recursive: true, force: true });
  }
  expect(calls).toEqual([]);
});

test("a folder open to others, a linked folder or a file in its place is not trusted", async () => {
  record();
  chmodSync(folder, 0o750);
  expect(await discover()).toEqual(NOTICE);
  chmodSync(folder, 0o700);
  rmSync(folder, { recursive: true });
  const real = join(home, "real");
  mkdirSync(real, { mode: 0o700 });
  symlinkSync(real, folder);
  record(); // through the link: a record exists, in a folder that is not trusted
  expect(await discover()).toEqual(NOTICE);
  rmSync(folder);
  writeFileSync(folder, "");
  expect(await discover()).toEqual(NOTICE);
  expect(calls).toEqual([]);
});

test("a record or a folder of another user is not trusted (stubbed user id)", async () => {
  record();
  const real = process.getuid!;
  process.getuid = () => real() + 1;
  try {
    expect(await discover()).toEqual(NOTICE);
  } finally {
    process.getuid = real;
  }
  expect(calls).toEqual([]);
});

test("a port record with bad content is ignored: the format, the size and the port range", async () => {
  const pid = process.pid;
  const bad = [
    "",
    `4242 ${pid}`,
    `4242 ${pid}\n\n`,
    ` 4242 ${pid}\n`,
    `4242  ${pid}\n`,
    `04242 ${pid}\n`,
    `0 ${pid}\n`,
    `4242 0\n`,
    `4242 -1\n`,
    `65536 ${pid}\n`,
    `4242 99999999999\n`,
    `4242 9999999999\n`,
    `4242 ${pid}\n`.padEnd(33, "x"),
    `4242\x00${pid}\n`,
    `\xff\xfe\n`,
  ];
  for (const text of bad) {
    write("service.port", text);
    expect(await discover()).toEqual({});
  }
  expect(calls).toEqual([]);
  record(65535);
  expect(await discover()).toEqual({ url: "http://127.0.0.1:65535" });
});

test("a dead pid is stale: no request and no notice", async () => {
  const proc = Bun.spawn(["true"]);
  await proc.exited;
  record(4242, proc.pid);
  expect(await discover()).toEqual({});
  expect(calls).toEqual([]);
});

test("a redirect, a 500, a huge body, a wrong answer or no answer gives nothing", async () => {
  record();
  const failing: FetchLike[] = [
    // redirect: "error" makes a real fetch reject on a redirect; a followed one would not be 200 here.
    answer("", 302),
    async () => {
      throw new TypeError("unexpected redirect");
    },
    answer(GOOD, 500),
    answer(GOOD.padEnd(4097, " ")),
    answer("not json"),
    answer("null"),
    answer(JSON.stringify({ ok: true })),
    answer(JSON.stringify({ ok: true, investigator: false })),
    answer(JSON.stringify({ ok: "true", investigator: true })),
  ];
  for (const fetch of failing) expect(await discover(fetch)).toEqual({});
  expect(await discover(answer(GOOD.padEnd(4096, " ")))).toEqual(FOUND);
});

test("a health request that never answers ends at the timeout", async () => {
  record();
  const hang: FetchLike = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal!.addEventListener("abort", () => reject(new DOMException("timed out", "TimeoutError")));
    });
  expect(await discover(hang, 20)).toEqual({});
});
