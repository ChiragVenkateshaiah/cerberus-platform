// Tester lane T4: a preload for hunts only. It writes the stack of an uncaught error or rejection to the file in CRASH_LOG, so a crash
// that the client reports with one fixed line can be traced. The client's own crash handler still runs.
import { appendFileSync } from "node:fs";
const file = process.env.CRASH_LOG;
if (file !== undefined && file !== "") {
  const log = (kind: string) => (e: unknown) => appendFileSync(file, `${kind}: ${e instanceof Error ? e.stack : String(e)}\n`);
  process.on("uncaughtException", log("uncaughtException"));
  process.on("unhandledRejection", log("unhandledRejection"));
}
