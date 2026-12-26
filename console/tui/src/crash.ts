// Crash handling for the terminal client. The text of an error can hold terminal escape codes
// (OSC 52 writes the clipboard), so a crash writes one fixed line and never the error itself.
import type { EventEmitter } from "node:events";

/** The one line written on a crash. It never names the error. */
export const CRASH_LINE = "The terminal client stopped after an unexpected error.\n";

/** The process events that OpenTUI hooks with its own console-writing handler. */
export const CRASH_EVENTS = ["uncaughtException", "unhandledRejection"] as const;

type Listener = (...args: unknown[]) => void;
type Emitter = Pick<EventEmitter, "on" | "removeListener" | "listeners">;

export interface CrashDeps {
  /** Restores the terminal. Optional, because a crash can come before the renderer exists. */
  destroy?: () => void;
  stderr: { write(text: string): unknown };
  exit: (code: number) => void;
}

/** The listeners on the crash events now. Take this before OpenTUI starts, then pass it to removeListenersSince. */
export function crashListenerSnapshot(proc: Emitter): Set<Listener> {
  const seen = new Set<Listener>();
  for (const event of CRASH_EVENTS) {
    for (const listener of proc.listeners(event) as Listener[]) seen.add(listener);
  }
  return seen;
}

/** Remove each crash-event listener that was added after `before`. Older listeners are kept. */
export function removeListenersSince(proc: Emitter, before: Set<Listener>): void {
  for (const event of CRASH_EVENTS) {
    for (const listener of proc.listeners(event) as Listener[]) {
      if (!before.has(listener)) proc.removeListener(event, listener);
    }
  }
}

/** Build the handler. It runs once: it restores the terminal, writes CRASH_LINE, and exits 1. */
export function makeCrashHandler(deps: CrashDeps): () => void {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    try {
      deps.destroy?.();
    } catch {
      // The terminal may already be gone. The line and the exit still follow.
    }
    deps.stderr.write(CRASH_LINE);
    deps.exit(1);
  };
}

/** Register the handler for both crash events. The handler ignores the error it receives. */
export function installCrashHandlers(proc: Emitter, handler: () => void): void {
  for (const event of CRASH_EVENTS) proc.on(event, () => handler());
}

/**
 * The exit code of each signal that ends the client. SIGINT keeps status 0, the same as the Ctrl+C quit.
 * The others use 128 plus the signal number, the usual shell status.
 */
export const SIGNAL_EXIT_CODES: Readonly<Record<string, number>> = { SIGINT: 0, SIGHUP: 129, SIGQUIT: 131, SIGTERM: 143 };

/**
 * Register the handler for the signals in SIGNAL_EXIT_CODES. It does not wait for the render loop: it restores the
 * terminal at once, then exits with the code of the signal. It writes no line: a signal is not an error.
 */
export function installSignalHandlers(proc: Emitter, deps: Omit<CrashDeps, "stderr">): void {
  let done = false;
  for (const [signal, code] of Object.entries(SIGNAL_EXIT_CODES)) {
    proc.on(signal, () => {
      if (done) return;
      done = true;
      try {
        deps.destroy?.();
      } catch {
        // The terminal may already be gone. The exit still follows.
      }
      deps.exit(code);
    });
  }
}
