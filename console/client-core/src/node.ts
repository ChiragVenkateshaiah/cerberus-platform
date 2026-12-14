// The runtime shape of one wire value. api-schema.gen.ts writes these from openapi.json, and
// validate.ts checks a value against them. Every object is closed: an unknown key is a violation.
export type Node =
  | { t: "string"; pattern?: string; minLength?: number; maxLength?: number }
  | { t: "integer" }
  | { t: "boolean" }
  | { t: "const"; v: string | number | boolean }
  | { t: "enum"; values: readonly string[] }
  | { t: "ref"; name: string }
  | { t: "union"; members: readonly Node[] }
  | { t: "array"; items: Node }
  | { t: "map"; values: Node }
  | {
      t: "object";
      props: Readonly<Record<string, Node>>;
      required: readonly string[];
      closed: true;
    };
