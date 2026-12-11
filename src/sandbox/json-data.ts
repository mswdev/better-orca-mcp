/**
 * Values that cross the sandbox boundary travel as JSON text and are read back as plain data
 * here, on the host, under a size and a depth bound. Nothing else crosses: no object, function,
 * prototype or error of either side ever reaches the other.
 */

/** A JSON value: what crosses the boundary in either direction. */
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | JsonObject;

/** A JSON object. */
export interface JsonObject {
  readonly [key: string]: JsonValue;
}

/** The bounds one value must fit. */
export interface JsonBounds {
  /** Largest JSON text, in UTF-8 bytes. */
  readonly maxBytes: number;
  /** Deepest nesting of arrays and objects; a top-level array or object is depth 1. */
  readonly maxDepth: number;
}

/** Why a value could not cross. */
export type JsonProblem = "too_large" | "too_deep" | "not_data";

/** A value read from JSON text. */
export type JsonReadResult =
  | { readonly ok: true; readonly value: JsonValue }
  | { readonly ok: false; readonly problem: JsonProblem };

/** JSON text written from a value. */
export type JsonWriteResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly problem: JsonProblem };

/**
 * A UTF-16 surrogate without its partner. JSON text can carry one as an escape (`\ud800`), and a
 * string holding one is not valid text, so each becomes U+FFFD.
 */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const REPLACEMENT_CHARACTER = "�";

/** Thrown inside the walk when a value nests deeper than allowed. */
class TooDeepError extends Error {}

/**
 * Reads JSON text into plain data. The text must fit `maxBytes`, parse as JSON, and nest no deeper
 * than `maxDepth`. Every string and key comes back as valid text (lone surrogates become U+FFFD),
 * and a `__proto__` key stays an ordinary property.
 *
 * @param text - JSON text, as the other side wrote it.
 * @param bounds - Size and depth bounds.
 * @returns The value, or why it was refused.
 * @example readJsonText('{"a":[1]}', { maxBytes: 100, maxDepth: 2 }) // { ok: true, value: { a: [1] } }
 */
export function readJsonText(text: string, bounds: JsonBounds): JsonReadResult {
  if (Buffer.byteLength(text, "utf8") > bounds.maxBytes) {
    return { ok: false, problem: "too_large" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, problem: "not_data" };
  }
  try {
    return { ok: true, value: toData(parsed, 0, bounds.maxDepth) };
  } catch {
    // The walk throws only TooDeepError: parsed JSON holds nothing else that could fail.
    return { ok: false, problem: "too_deep" };
  }
}

/**
 * Writes a host value as JSON text that the other side reads back as plain data. Anything JSON
 * cannot hold (a function, a symbol, `undefined`) is dropped as `JSON.stringify` drops it, and a
 * value with nothing JSON can hold becomes `null`. The text is checked with
 * {@link readJsonText}, so it meets the same bounds and holds only valid text.
 *
 * @param value - A value built by this server.
 * @param bounds - Size and depth bounds.
 * @returns The JSON text, or why the value cannot cross.
 */
export function writeJsonText(value: unknown, bounds: JsonBounds): JsonWriteResult {
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch {
    // A cycle or a BigInt.
    return { ok: false, problem: "not_data" };
  }
  const checked = readJsonText(text ?? "null", bounds);
  return checked.ok ? { ok: true, text: JSON.stringify(checked.value) } : checked;
}

/**
 * Turns parsed JSON into plain data, depth-first. The recursion is bounded by `maxDepth`.
 *
 * @throws TooDeepError when the value nests deeper than `maxDepth`.
 */
function toData(value: unknown, depth: number, maxDepth: number): JsonValue {
  if (typeof value === "string") {
    return toValidText(value);
  }
  if (value === null || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (depth >= maxDepth) {
    throw new TooDeepError();
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => toData(item, depth + 1, maxDepth));
  }
  // `fromEntries` defines own properties, so a "__proto__" key never sets a prototype.
  const entries = Object.entries(value as Record<string, unknown>);
  return Object.fromEntries(
    entries.map(([key, item]) => [toValidText(key), toData(item, depth + 1, maxDepth)]),
  );
}

/** Text cut to a byte budget. */
export interface CutText {
  readonly text: string;
  /** True when something was cut off. */
  readonly truncated: boolean;
}

/**
 * Cuts text to at most `maxBytes` of UTF-8, at a character boundary.
 *
 * @param text - Any text.
 * @param maxBytes - The budget, in UTF-8 bytes; zero or less keeps nothing.
 * @returns The longest leading part that fits, and whether anything was cut.
 * @example cutToBytes("héllo", 2) // { text: "h", truncated: true }
 */
export function cutToBytes(text: string, maxBytes: number): CutText {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) {
    return { text, truncated: false };
  }
  let usedBytes = 0;
  let end = 0;
  for (const character of text) {
    usedBytes += Buffer.byteLength(character, "utf8");
    if (usedBytes > maxBytes) {
      break;
    }
    end += character.length;
  }
  return { text: text.slice(0, end), truncated: true };
}

/**
 * Replaces every lone surrogate with U+FFFD, so the string is valid text.
 *
 * @param value - Any string.
 * @returns The string, with lone surrogates replaced.
 */
export function toValidText(value: string): string {
  return value.replace(LONE_SURROGATE, REPLACEMENT_CHARACTER);
}
