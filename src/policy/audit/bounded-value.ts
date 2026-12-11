/**
 * Bounds what one audit record can hold, so a huge prompt or a deeply nested parameter object
 * cannot bloat the log. Structure is bounded before redaction (cutting containers cannot split a
 * secret), strings after it (cutting a string first could leave half a secret the redactor no
 * longer recognises).
 */

/** Longest string kept in an audit record, in characters. */
export const MAX_AUDIT_STRING_LENGTH = 512;
/** Most items kept from one array. */
export const MAX_AUDIT_ARRAY_ITEMS = 50;
/** Most keys kept from one object. */
export const MAX_AUDIT_OBJECT_KEYS = 50;
/** Deepest nesting kept below the record itself. */
export const MAX_AUDIT_DEPTH = 8;

/** Replaces a container nested deeper than {@link MAX_AUDIT_DEPTH}. */
export const TOO_DEEP_MARKER = "[nested too deeply]";
/** The key that counts the keys cut from an object. */
export const MORE_KEYS_KEY = "[more keys]";

/**
 * Cuts arrays, objects and nesting to the audit limits. Strings are left whole.
 *
 * @param value - A JSON-like value.
 * @param depth - How deep `value` sits; 0 for the record itself.
 * @returns A bounded copy.
 */
export function limitStructure(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (depth >= MAX_AUDIT_DEPTH) {
    return TOO_DEEP_MARKER;
  }
  return Array.isArray(value) ? limitArray(value, depth) : limitObject(value, depth);
}

/**
 * Cuts every string, and every object key, to {@link MAX_AUDIT_STRING_LENGTH} characters.
 *
 * @param value - A JSON-like value, already bounded by {@link limitStructure} and redacted.
 * @returns A copy with long strings cut and marked.
 */
export function limitStrings(value: unknown): unknown {
  if (typeof value === "string") {
    return truncate(value);
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(limitStrings);
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [truncate(key), limitStrings(entry)]),
  );
}

/** Keeps the first items of an array and counts the rest. */
function limitArray(value: readonly unknown[], depth: number): unknown[] {
  const kept = value.slice(0, MAX_AUDIT_ARRAY_ITEMS).map((item) => limitStructure(item, depth + 1));
  const cut = value.length - kept.length;
  return cut > 0 ? [...kept, `[${cut} more items]`] : kept;
}

/** Keeps the first keys of an object and counts the rest. */
function limitObject(value: object, depth: number): Record<string, unknown> {
  const entries = Object.entries(value);
  const kept = entries
    .slice(0, MAX_AUDIT_OBJECT_KEYS)
    .map(([key, entry]) => [key, limitStructure(entry, depth + 1)]);
  const cut = entries.length - kept.length;
  return Object.fromEntries(cut > 0 ? [...kept, [MORE_KEYS_KEY, cut]] : kept);
}

/** Cuts one string and says how much was cut. */
function truncate(text: string): string {
  if (text.length <= MAX_AUDIT_STRING_LENGTH) {
    return text;
  }
  const cut = text.length - MAX_AUDIT_STRING_LENGTH;
  return `${text.slice(0, MAX_AUDIT_STRING_LENGTH)}…[${cut} more characters]`;
}
