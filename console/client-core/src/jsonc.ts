// A small JSONC parser for the client settings file (card 21.23c, ADR 0050 Amendment 2 D11.4). It reads JSON with
// // and /* */ comments, and trailing commas in objects and arrays. Nothing else is allowed: a BOM, single quotes,
// unquoted keys, NaN, Infinity, hex or leading zeros, a duplicate key, a "__proto__" key, a control character in a
// string, a lone surrogate, text after the value, or nesting over MAX_DEPTH. The error never holds input text.
// The server has a parser of the same rules in Python; both read the same fixture (console/jsonc-fixtures).

/** The deepest nesting of objects and arrays. Level 32 is allowed, level 33 is refused. */
export const MAX_DEPTH = 32;

/** The one error of the parser. Its message is fixed: it holds no input text. */
export class JsoncError extends Error {
  constructor() {
    super("The settings text is not valid.");
    this.name = "JsoncError";
  }
}

const NUMBER = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
const HEX4 = /^[0-9a-fA-F]{4}$/;

/** The kind of a value from its first character. */
function kindOf(first: string): SpanKind {
  if (first === "{") return "object";
  if (first === "[") return "array";
  return "scalar";
}

/** The kind of a recorded member value. */
export type SpanKind = "object" | "array" | "scalar";

/** One member of a recorded object. Offsets are UTF-16 indexes into the text (ADR 0052 D4a). */
export interface MemberSpan {
  /** The decoded key. Escapes are already decoded. */
  readonly key: string;
  /** The offset of the opening quote of the key. */
  readonly keyStart: number;
  /** The offset of the first character of the value. */
  readonly valueStart: number;
  /** The offset after the last character of the value. */
  readonly valueEnd: number;
  readonly kind: SpanKind;
}

/** The recorded facts of one object (ADR 0052 D4a). */
export interface ObjectSpan {
  readonly members: readonly MemberSpan[];
  /** The offset after the last member value, or after the opening brace when the object is empty. */
  readonly lastEnd: number;
  /** The offset of the comma after the last member value, or -1 when there is none. */
  readonly comma: number;
  /** The offset of the closing brace. */
  readonly close: number;
  /** The offset of the first character of the line of the closing brace. */
  readonly lineStart: number;
  /** True when only spaces and tabs come before the closing brace on its line. */
  readonly braceAlone: boolean;
}

/** The recorder of parseJsonc. It notes the root object, and the root "keys" object when that is an object. */
export interface SpanRecord {
  root: ObjectSpan | null;
  keys: ObjectSpan | null;
}

/** Which object is recorded: the root, the root "keys" object, or none. */
type SpanRole = "root" | "keys" | null;

/**
 * The parsed value of a JSONC text. Throws JsoncError for every text that is not allowed. With a record, it also notes
 * the spans of the root object and of its "keys" object. The value is the same with or without a record.
 */
export function parseJsonc(text: string, record?: SpanRecord): unknown {
  if (text.charCodeAt(0) === 0xfeff) throw new JsoncError();
  const reader = new Reader(text, record);
  reader.skipSpace();
  const value = reader.value(0, "root");
  reader.skipSpace();
  if (reader.pos !== text.length) throw new JsoncError();
  return value;
}

class Reader {
  pos = 0;
  private readonly text: string;
  private readonly record: SpanRecord | undefined;

  constructor(text: string, record: SpanRecord | undefined) {
    this.text = text;
    this.record = record;
  }

  /** Skips spaces, tabs, line feeds, carriage returns and comments. An unterminated comment throws. */
  skipSpace(): void {
    const text = this.text;
    for (;;) {
      const code = text.charCodeAt(this.pos);
      if (code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) {
        this.pos++;
      } else if (code === 0x2f && text.charCodeAt(this.pos + 1) === 0x2f) {
        const end = text.indexOf("\n", this.pos);
        this.pos = end === -1 ? text.length : end + 1;
      } else if (code === 0x2f && text.charCodeAt(this.pos + 1) === 0x2a) {
        const end = text.indexOf("*/", this.pos + 2);
        if (end === -1) throw new JsoncError();
        this.pos = end + 2;
      } else {
        return;
      }
    }
  }

  /** One value. `depth` is the number of containers around it. `role` names the object, for the recorder. */
  value(depth: number, role: SpanRole): unknown {
    const char = this.text.charAt(this.pos);
    if (char === "{") return this.object(depth + 1, role);
    if (char === "[") return this.array(depth + 1);
    if (char === '"') return this.string();
    if (char === "-" || (char >= "0" && char <= "9")) return this.number();
    if (this.text.startsWith("true", this.pos)) return this.literal("true", true);
    if (this.text.startsWith("false", this.pos)) return this.literal("false", false);
    if (this.text.startsWith("null", this.pos)) return this.literal("null", null);
    throw new JsoncError();
  }

  private literal(word: string, value: unknown): unknown {
    this.pos += word.length;
    return value;
  }

  private number(): number {
    NUMBER.lastIndex = this.pos;
    const match = NUMBER.exec(this.text);
    if (match === null) throw new JsoncError();
    this.pos += match[0].length;
    const number = Number(match[0]);
    if (!Number.isFinite(number)) throw new JsoncError();
    return number;
  }

  private object(level: number, role: SpanRole): Record<string, unknown> {
    if (level > MAX_DEPTH) throw new JsoncError();
    this.pos++;
    const result: Record<string, unknown> = {};
    const track = role !== null && this.record !== undefined;
    const members: MemberSpan[] = [];
    let lastEnd = this.pos;
    let comma = -1;
    this.skipSpace();
    if (this.text.charAt(this.pos) === "}") {
      this.noteObject(role, track, members, lastEnd, comma);
      this.pos++;
      return result;
    }
    for (;;) {
      this.skipSpace();
      if (this.text.charAt(this.pos) !== '"') throw new JsoncError();
      const keyStart = this.pos;
      const key = this.string();
      if (key === "__proto__" || Object.prototype.hasOwnProperty.call(result, key)) throw new JsoncError();
      this.skipSpace();
      if (this.text.charAt(this.pos) !== ":") throw new JsoncError();
      this.pos++;
      this.skipSpace();
      const valueStart = this.pos;
      const childRole: SpanRole = role === "root" && key === "keys" ? "keys" : null;
      const value = this.value(level, childRole);
      Object.defineProperty(result, key, { value, enumerable: true, writable: true, configurable: true });
      if (track) {
        members.push({ key, keyStart, valueStart, valueEnd: this.pos, kind: kindOf(this.text.charAt(valueStart)) });
      }
      lastEnd = this.pos;
      comma = -1;
      this.skipSpace();
      const next = this.text.charAt(this.pos);
      if (next === "}") {
        this.noteObject(role, track, members, lastEnd, comma);
        this.pos++;
        return result;
      }
      if (next !== ",") throw new JsoncError();
      comma = this.pos;
      this.pos++;
      this.skipSpace();
      if (this.text.charAt(this.pos) === "}") {
        this.noteObject(role, track, members, lastEnd, comma);
        this.pos++;
        return result;
      }
    }
  }

  /** Notes an object for the recorder. `this.pos` is at its closing brace. */
  private noteObject(role: SpanRole, track: boolean, members: MemberSpan[], lastEnd: number, comma: number): void {
    if (!track || this.record === undefined || role === null) return;
    const close = this.pos;
    const lineStart = this.text.lastIndexOf("\n", close - 1) + 1;
    const braceAlone = /^[ \t]*$/.test(this.text.slice(lineStart, close));
    const span: ObjectSpan = { members, lastEnd, comma, close, lineStart, braceAlone };
    if (role === "root") this.record.root = span;
    else this.record.keys = span;
  }

  private array(level: number): unknown[] {
    if (level > MAX_DEPTH) throw new JsoncError();
    this.pos++;
    const result: unknown[] = [];
    this.skipSpace();
    if (this.text.charAt(this.pos) === "]") {
      this.pos++;
      return result;
    }
    for (;;) {
      this.skipSpace();
      result.push(this.value(level, null));
      this.skipSpace();
      const next = this.text.charAt(this.pos);
      if (next === "]") {
        this.pos++;
        return result;
      }
      if (next !== ",") throw new JsoncError();
      this.pos++;
      this.skipSpace();
      if (this.text.charAt(this.pos) === "]") {
        this.pos++;
        return result;
      }
    }
  }

  /** A string from its opening quote to its closing quote. Escapes are decoded here, so keys compare decoded. */
  private string(): string {
    const text = this.text;
    this.pos++;
    let out = "";
    let start = this.pos;
    for (;;) {
      if (this.pos >= text.length) throw new JsoncError();
      const code = text.charCodeAt(this.pos);
      if (code === 0x22) {
        out += text.slice(start, this.pos);
        this.pos++;
        return out;
      }
      if (code < 0x20) throw new JsoncError();
      if (code === 0x5c) {
        out += text.slice(start, this.pos);
        out += this.escape();
        start = this.pos;
        continue;
      }
      if (code >= 0xd800 && code <= 0xdfff) {
        // A raw surrogate is allowed only as a high surrogate followed by a low one.
        const next = text.charCodeAt(this.pos + 1);
        if (code > 0xdbff || !(next >= 0xdc00 && next <= 0xdfff)) throw new JsoncError();
        this.pos += 2;
        continue;
      }
      this.pos++;
    }
  }

  /** One escape sequence at the backslash. A \u escape must be a whole character, not a lone surrogate. */
  private escape(): string {
    const text = this.text;
    const kind = text.charAt(this.pos + 1);
    this.pos += 2;
    switch (kind) {
      case '"':
      case "\\":
      case "/":
        return kind;
      case "b":
        return "\b";
      case "f":
        return "\f";
      case "n":
        return "\n";
      case "r":
        return "\r";
      case "t":
        return "\t";
      case "u": {
        const code = this.hex4();
        if (code >= 0xdc00 && code <= 0xdfff) throw new JsoncError();
        if (code < 0xd800 || code > 0xdbff) return String.fromCharCode(code);
        // A high surrogate escape must be followed by a low surrogate escape.
        if (text.charAt(this.pos) !== "\\" || text.charAt(this.pos + 1) !== "u") throw new JsoncError();
        this.pos += 2;
        const low = this.hex4();
        if (low < 0xdc00 || low > 0xdfff) throw new JsoncError();
        return String.fromCharCode(code, low);
      }
      default:
        throw new JsoncError();
    }
  }

  private hex4(): number {
    const digits = this.text.slice(this.pos, this.pos + 4);
    if (!HEX4.test(digits)) throw new JsoncError();
    this.pos += 4;
    return parseInt(digits, 16);
  }
}
