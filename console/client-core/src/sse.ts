// A server-sent events parser (the WHATWG rules) that takes bytes or text in any split.
// Two limits stop a hostile or broken server from filling memory: one line and one event may
// hold at most MAX_BYTES. An over-long event is dropped whole and reported as "oversize".

export const MAX_BYTES = 64 * 1024;

export type SseItem =
  | { kind: "frame"; id: string | null; event: string; data: string }
  | { kind: "oversize" }
  | { kind: "encoding" };

const encoder = new TextEncoder();

function bytesOf(text: string): number {
  return encoder.encode(text).byteLength;
}

export class SseParser {
  private decoder = new TextDecoder("utf-8", { fatal: true });
  private line = "";
  private lineBytes = 0;
  private discarding = false; // a line is too long: drop it up to its end
  private skipLf = false; // the last line ended with CR, so a LF in the next chunk is part of it
  private eventName = "";
  private id: string | null = null;
  private data: string[] = [];
  private dataBytes = 0;
  private hasData = false;
  private poisoned = false; // this event is too large: drop it at its end

  /** Feed one chunk. Returns the items it completed, in order. */
  push(chunk: Uint8Array | string): SseItem[] {
    const out: SseItem[] = [];
    let text: string;
    if (typeof chunk === "string") {
      text = chunk;
    } else {
      try {
        text = this.decoder.decode(chunk, { stream: true });
      } catch {
        this.reset();
        return [{ kind: "encoding" }];
      }
    }
    let i = 0;
    while (i < text.length) {
      const ch = text[i];
      if (this.skipLf) {
        this.skipLf = false;
        if (ch === "\n") {
          i++;
          continue;
        }
      }
      if (ch === "\r" || ch === "\n") {
        this.skipLf = ch === "\r";
        i++;
        this.endLine(out);
        continue;
      }
      let j = i;
      while (j < text.length && text[j] !== "\r" && text[j] !== "\n") j++;
      this.addText(text.slice(i, j));
      i = j;
    }
    return out;
  }

  /** The stream ended. An event with no blank line after it is dropped (WHATWG). */
  end(): SseItem[] {
    this.reset();
    return [];
  }

  private reset(): void {
    this.line = "";
    this.lineBytes = 0;
    this.discarding = false;
    this.skipLf = false;
    this.clearEvent();
  }

  private clearEvent(): void {
    this.eventName = "";
    this.id = null;
    this.data = [];
    this.dataBytes = 0;
    this.hasData = false;
    this.poisoned = false;
  }

  private addText(part: string): void {
    if (this.discarding) return;
    this.lineBytes += bytesOf(part);
    if (this.lineBytes > MAX_BYTES) {
      this.discarding = true;
      this.line = "";
      this.lineBytes = 0;
      this.poisoned = true;
      this.data = [];
      return;
    }
    this.line += part;
  }

  private endLine(out: SseItem[]): void {
    const line = this.line;
    const wasDiscarding = this.discarding;
    this.line = "";
    this.lineBytes = 0;
    this.discarding = false;
    if (wasDiscarding) return;
    if (line === "") {
      this.dispatch(out);
      return;
    }
    if (line.startsWith(":")) return; // a comment
    const colon = line.indexOf(":");
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") {
      this.eventName = value;
    } else if (field === "data") {
      this.appendData(value);
    } else if (field === "id") {
      if (!value.includes("\0")) this.id = value;
    }
    // retry and unknown fields are ignored
  }

  private appendData(value: string): void {
    if (this.poisoned) return;
    this.dataBytes += bytesOf(value) + 1;
    if (this.dataBytes > MAX_BYTES) {
      this.poisoned = true;
      this.data = [];
      return;
    }
    this.data.push(value);
    this.hasData = true;
  }

  private dispatch(out: SseItem[]): void {
    if (this.poisoned) {
      out.push({ kind: "oversize" });
    } else if (this.hasData) {
      out.push({
        kind: "frame",
        id: this.id,
        event: this.eventName || "message",
        data: this.data.join("\n"),
      });
    }
    this.clearEvent();
  }
}
