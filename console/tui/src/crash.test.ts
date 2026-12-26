import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { CRASH_LINE, crashListenerSnapshot, installCrashHandlers, installSignalHandlers, makeCrashHandler, removeListenersSince, SIGNAL_EXIT_CODES } from "./crash";

// An OSC 52 clipboard write. A crash line must never carry it.
const PAYLOAD = "\x1b]52;c;AAAA\x07";

function fakeStderr() {
  const out: string[] = [];
  return { out, write: (text: string) => out.push(text) };
}

test("the crash handler writes one fixed line, restores the terminal and exits 1", () => {
  const stderr = fakeStderr();
  const calls: string[] = [];
  const crash = makeCrashHandler({
    destroy: () => calls.push("destroy"),
    stderr,
    exit: (code) => calls.push(`exit ${code}`),
  });
  crash();
  expect(calls).toEqual(["destroy", "exit 1"]);
  expect(stderr.out).toEqual([CRASH_LINE]);
});

test("the crash handler runs once even when a second error arrives", () => {
  const stderr = fakeStderr();
  let exits = 0;
  const crash = makeCrashHandler({ stderr, exit: () => exits++ });
  crash();
  crash();
  expect(exits).toBe(1);
  expect(stderr.out).toHaveLength(1);
});

test("the crash handler still writes and exits when restoring the terminal throws", () => {
  const stderr = fakeStderr();
  const codes: number[] = [];
  makeCrashHandler({
    destroy: () => {
      throw new Error("renderer already gone");
    },
    stderr,
    exit: (code) => codes.push(code),
  })();
  expect(stderr.out).toEqual([CRASH_LINE]);
  expect(codes).toEqual([1]);
});

test("an error with an escape payload never reaches stderr", () => {
  const proc = new EventEmitter();
  const stderr = fakeStderr();
  const codes: number[] = [];
  installCrashHandlers(proc, makeCrashHandler({ stderr, exit: (code) => codes.push(code) }));
  proc.emit("uncaughtException", new Error(`boom ${PAYLOAD}`));
  expect(codes).toEqual([1]);
  expect(stderr.out.join("")).toBe(CRASH_LINE);
  expect(stderr.out.join("")).not.toContain("52;c");
  expect(CRASH_LINE).not.toContain("\x1b");
});

test("installCrashHandlers covers unhandled rejections too", () => {
  const proc = new EventEmitter();
  let runs = 0;
  installCrashHandlers(proc, () => runs++);
  proc.emit("unhandledRejection", new Error("x"), Promise.resolve());
  expect(runs).toBe(1);
});

test("removeListenersSince removes only the crash listeners added after the snapshot", () => {
  const proc = new EventEmitter();
  const older = () => {};
  proc.on("uncaughtException", older);
  const before = crashListenerSnapshot(proc);
  const added = () => {};
  proc.on("uncaughtException", added);
  proc.on("unhandledRejection", added);
  removeListenersSince(proc, before);
  expect(proc.listeners("uncaughtException")).toEqual([older]);
  expect(proc.listeners("unhandledRejection")).toEqual([]);
});

test("a signal restores the terminal once and exits with its own code, with no line", () => {
  const proc = new EventEmitter();
  const codes: number[] = [];
  let destroyed = 0;
  installSignalHandlers(proc, { destroy: () => destroyed++, exit: (code) => codes.push(code) });
  proc.emit("SIGTERM");
  proc.emit("SIGTERM");
  expect(destroyed).toBe(1);
  expect(codes).toEqual([143]);
  const hup = new EventEmitter();
  const hupCodes: number[] = [];
  installSignalHandlers(hup, { exit: (code) => hupCodes.push(code) });
  hup.emit("SIGHUP");
  expect(hupCodes).toEqual([129]);
  expect(SIGNAL_EXIT_CODES.SIGINT).toBe(0);
});
