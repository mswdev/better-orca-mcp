/**
 * Reading a runtime method's parameters as plain JSON, for the gate's `rpc:` check. Every walk here
 * reads own keys only (`Object.keys`, `Object.hasOwn`), so names such as `__proto__` or
 * `constructor` are read as the keys they are and never reach a prototype.
 */

/** The deepest nesting the gate reads; deeper parameters are refused, so every walk is complete. */
export const MAX_RPC_PARAMS_DEPTH = 64;

/** A list in a reach-table path. */
const LIST_SEGMENT = "[]";
/** A map in a reach-table path. */
const MAP_SEGMENT = "{}";

/**
 * Whether a value is a plain JSON object (not a list and not null).
 *
 * @param value - Any JSON value.
 * @returns True for an object.
 */
export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Splits a reach-table path into its segments.
 *
 * @param path - A path such as `target.create.connectionId` or `pages[].hostId`.
 * @returns The segments, with `[]` and `{}` as segments of their own.
 * @example pathSegments("pages[].hostId") // ["pages", "[]", "hostId"]
 */
export function pathSegments(path: string): string[] {
  const spaced = path
    .replaceAll(LIST_SEGMENT, `.${LIST_SEGMENT}`)
    .replaceAll(MAP_SEGMENT, `.${MAP_SEGMENT}`);
  return spaced.split(".").filter((segment) => segment.length > 0);
}

/** The values one segment leads to from one value. A key also reaches into lists, in case. */
function step(value: unknown, segment: string): unknown[] {
  if (Array.isArray(value)) {
    return segment === LIST_SEGMENT ? value : value.flatMap((item) => step(item, segment));
  }
  if (!isJsonObject(value)) {
    return [];
  }
  if (segment === MAP_SEGMENT) {
    return Object.values(value);
  }
  return Object.hasOwn(value, segment) ? [value[segment]] : [];
}

/**
 * Every value a reach-table path leads to in a call's parameters: one for a plain path, one per
 * item under a list or map. A key segment also looks inside a list it meets, so a value sent
 * inside a list where the schema expects an object is still found.
 *
 * @param params - The call's parameters.
 * @param path - A reach-table path.
 * @returns The values found, possibly none.
 */
export function valuesAtPath(params: unknown, path: string): unknown[] {
  let values: unknown[] = [params];
  for (const segment of pathSegments(path)) {
    values = values.flatMap((value) => step(value, segment));
  }
  return values;
}

/** The children of a JSON value: a list's items or an object's values. */
function childrenOf(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value;
  }
  return isJsonObject(value) ? Object.values(value) : [];
}

/**
 * Every string inside a value, at any depth, the value itself included.
 *
 * @param value - Any JSON value, no deeper than {@link MAX_RPC_PARAMS_DEPTH}.
 * @returns The strings.
 */
export function stringsIn(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  return childrenOf(value).flatMap(stringsIn);
}

/** One key met while walking parameters, with the value under it. */
export interface ParameterKey {
  /** The key. */
  readonly name: string;
  /** Its value. */
  readonly value: unknown;
}

/**
 * Every key of every object inside a value, at any depth and inside lists.
 *
 * @param value - Any JSON value, no deeper than {@link MAX_RPC_PARAMS_DEPTH}.
 * @returns Each key with its value, outermost first.
 */
export function keysIn(value: unknown): ParameterKey[] {
  const own = isJsonObject(value)
    ? Object.keys(value).map((name) => ({ name, value: value[name] }))
    : [];
  return [...own, ...childrenOf(value).flatMap(keysIn)];
}

/**
 * Whether a value nests deeper than a limit. It stops at the first level past the limit, so a
 * hostile depth costs no more than the limit.
 *
 * @param value - Any JSON value.
 * @param limit - The deepest nesting allowed; {@link MAX_RPC_PARAMS_DEPTH} by default.
 * @returns True when some value lies deeper than the limit.
 */
export function nestsDeeperThan(value: unknown, limit: number = MAX_RPC_PARAMS_DEPTH): boolean {
  const children = childrenOf(value);
  if (children.length === 0) {
    return false;
  }
  return limit === 0 || children.some((child) => nestsDeeperThan(child, limit - 1));
}
