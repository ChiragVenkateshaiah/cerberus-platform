// The health probe of the local server (console/cerberus_app/server.py): GET /api/health, same origin, no token.
// Only the boolean `investigator` is read. It decides whether the Investigator nav shows. Any failure, from the
// request or from the body, is one fixed text, and the shell then hides the Investigator (fail closed). The body
// is never shown.
import { isObject } from "./lib/replay";
import { getJson, settings, type RecordedOptions } from "./recorded-api";

export const HEALTH_URL = "/api/health";
export const HEALTH_FAILED = "The server status did not load. The Investigator stays hidden.";

export type Health = { investigator: boolean };

/** The one failure of this module. Its text is fixed; the cause is never copied in. */
export class HealthError extends Error {
  constructor() {
    super(HEALTH_FAILED);
    this.name = "HealthError";
  }
}

/** Accepts only an ok body with a real boolean `investigator`. Any other value is a failure. */
export function parseHealth(body: unknown): Health {
  if (!isObject(body) || body.ok !== true || typeof body.investigator !== "boolean") {
    throw new Error("shape");
  }
  return { investigator: body.investigator };
}

/** Fetches the health once. Any failure, of the request or of the body, rejects with the fixed text. */
export async function loadHealth(opts: RecordedOptions = {}): Promise<Health> {
  try {
    return parseHealth(await getJson(HEALTH_URL, settings(opts)));
  } catch {
    throw new HealthError();
  }
}

/** True only when the server answers with a good body that says the investigator is mounted. */
export async function investigatorEnabled(opts: RecordedOptions = {}): Promise<boolean> {
  try {
    return (await loadHealth(opts)).investigator;
  } catch {
    return false;
  }
}
