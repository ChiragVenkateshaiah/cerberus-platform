import { SCHEMAS } from "./api-schema.gen";
import type { Node } from "./node";

/**
 * Check a value against a shape. Returns null when it matches, else a short reason that names
 * the path only. The reason never holds the value, so a bad value cannot reach a log through it.
 */
export function violation(node: Node, value: unknown, at = "$"): string | null {
  switch (node.t) {
    case "string": {
      if (typeof value !== "string") return `${at} is not a string`;
      if (node.pattern !== undefined && !new RegExp(node.pattern).test(value)) {
        return `${at} does not match`;
      }
      const length = [...value].length;
      if (node.minLength !== undefined && length < node.minLength) return `${at} is too short`;
      if (node.maxLength !== undefined && length > node.maxLength) return `${at} is too long`;
      return null;
    }
    case "integer":
      return Number.isSafeInteger(value) ? null : `${at} is not an integer`;
    case "boolean":
      return typeof value === "boolean" ? null : `${at} is not a boolean`;
    case "const":
      return value === node.v ? null : `${at} has the wrong value`;
    case "enum":
      return typeof value === "string" && node.values.includes(value) ? null : `${at} is not allowed`;
    case "ref": {
      const target = SCHEMAS[node.name];
      if (target === undefined) return `${at} refers to an unknown shape`;
      return violation(target, value, at);
    }
    case "union": {
      for (const member of node.members) {
        if (violation(member, value, at) === null) return null;
      }
      return `${at} matches no allowed shape`;
    }
    case "array": {
      if (!Array.isArray(value)) return `${at} is not an array`;
      for (let i = 0; i < value.length; i++) {
        const bad = violation(node.items, value[i], `${at}[${i}]`);
        if (bad !== null) return bad;
      }
      return null;
    }
    case "map": {
      if (!isPlainObject(value)) return `${at} is not an object`;
      for (const key of Object.keys(value)) {
        // The key is model data, so the reason does not name it.
        const bad = violation(node.values, value[key], `${at}.*`);
        if (bad !== null) return bad;
      }
      return null;
    }
    case "object": {
      if (!isPlainObject(value)) return `${at} is not an object`;
      for (const key of node.required) {
        if (!Object.hasOwn(value, key)) return `${at} is missing ${key}`;
      }
      for (const key of Object.keys(value)) {
        const shape = Object.hasOwn(node.props, key) ? node.props[key] : undefined;
        if (shape === undefined) return `${at} has an unknown key`;
        const bad = violation(shape, value[key], `${at}.${key}`);
        if (bad !== null) return bad;
      }
      return null;
    }
  }
}

/** Check against a named shape from api-schema.gen.ts. */
export function conforms(name: string, value: unknown): boolean {
  const node = SCHEMAS[name];
  return node !== undefined && violation(node, value) === null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
