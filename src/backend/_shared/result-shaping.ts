import type { OperationAddress } from "../../catalog/operation.js";

/**
 * Keys of an operation's result that never reach a client, by operation (`cli:<command>`). They
 * are dropped from the top level of the result before it is redacted, paged or kept for a later
 * page, so no tool, script or page can pass them on.
 *
 * - `cli:search`, `durationMs`: Orca's own timing of the search's read, taken inside the process
 *   that holds the index from the start of the read to the end of the page
 *   (`src/main/ai-vault-search/query/session-search-engine.ts:106,218` at the pinned commit). At
 *   scope `conversation` it still depends on matches in the identifier index: a phrase of two
 *   identifier parts costs one more posting when they are adjacent, so the figure can tell the
 *   order of parts the scope does not match. Nothing else in the answer, nor the planner or
 *   debug report, holds a timing.
 */
const DROPPED_RESULT_KEYS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["cli:search", new Set(["durationMs"])],
]);

/**
 * An operation's result without the keys {@link DROPPED_RESULT_KEYS} names for it. A result that
 * is not a JSON object, or an operation with no entry, is returned as it is.
 *
 * @param result - Orca's result, as parsed from the CLI's envelope.
 * @param operation - The operation that produced it.
 * @returns The result, without the dropped keys at its top level.
 * @example
 * withoutDroppedResultKeys({ hits: [], durationMs: 3.2 }, { surface: "cli", name: "search" })
 * // { hits: [] }
 */
export function withoutDroppedResultKeys(result: unknown, operation: OperationAddress): unknown {
  const dropped = DROPPED_RESULT_KEYS.get(`${operation.surface}:${operation.name}`);
  if (dropped === undefined || !isJsonObject(result)) {
    return result;
  }
  return Object.fromEntries(Object.entries(result).filter(([key]) => !dropped.has(key)));
}

/** True for a JSON object: not null, not an array. */
function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
