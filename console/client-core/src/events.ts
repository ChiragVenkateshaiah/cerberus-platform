import { SCHEMAS, type StreamEvent } from "./api-schema.gen";
import { violation } from "./validate";
import type { SseItem } from "./sse";

export type Decoded =
  | { kind: "event"; event: StreamEvent }
  | { kind: "malformed"; reason: string };

/** The event names the OpenAPI file lists (the members of StreamEvent). */
export const EVENT_TYPES: readonly string[] = (() => {
  const union = SCHEMAS.StreamEvent;
  if (union.t !== "union") throw new Error("StreamEvent is not a union");
  return union.members.map((m) => {
    if (m.t !== "ref") throw new Error("StreamEvent member is not a reference");
    const shape = SCHEMAS[m.name];
    if (shape.t !== "object" || shape.props.type?.t !== "const") {
      throw new Error("a stream event has no type constant");
    }
    return String(shape.props.type.v);
  });
})();

/**
 * Check one SSE frame against the generated shape. The frame name must equal the body's type,
 * and the frame id must equal its seq. A frame that fails any check is reported, not applied.
 */
export function decodeFrame(item: Extract<SseItem, { kind: "frame" }>): Decoded {
  if (!EVENT_TYPES.includes(item.event)) return { kind: "malformed", reason: "unknown event name" };
  let body: unknown;
  try {
    body = JSON.parse(item.data);
  } catch {
    return { kind: "malformed", reason: "data is not JSON" };
  }
  const bad = violation(SCHEMAS.StreamEvent, body);
  if (bad !== null) return { kind: "malformed", reason: bad };
  const event = body as StreamEvent;
  if (event.type !== item.event) return { kind: "malformed", reason: "event name differs from type" };
  if (item.id !== String(event.seq)) return { kind: "malformed", reason: "id differs from seq" };
  return { kind: "event", event };
}
