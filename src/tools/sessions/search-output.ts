import { z } from "zod";
import type { SessionSearchAnswer } from "../../policy/access/operations/session-search.js";
import { ToolError } from "../_shared/tool-error.js";
import { resultBytes, toolResult } from "../_shared/tool-result.js";
import { type SearchBinding, wrapSearchCursor } from "./search-cursor.js";
import { SearchHitSchema, toSearchHits } from "./search-hits.js";

/**
 * What `orca_session_search` returns for Orca's answer, and how a page is kept within the output
 * limit without losing a hit: Orca's cursor is never rewritten, so a page that does not fit is
 * asked for again with fewer hits, and Orca's cursor for that smaller page is the one given out.
 */

/** Why Orca could not search, and what to do about it. */
export const UNAVAILABLE_HINTS: ReadonlyMap<string, string> = new Map([
  [
    "disabled",
    "Search inside agent sessions is turned off on this machine: in Orca on that machine, open Settings > Agent Session Search and turn on Search inside sessions.",
  ],
  ["not-ready", "Orca on this machine is still building its search index; try again shortly."],
  [
    "no-service",
    "Orca on this machine has no session search running; restarting Orca there may help.",
  ],
  ["scope-unknown", "Orca on this machine does not know the scope of the search."],
  ["unsupported-agent", "Orca on this machine cannot search sessions of that agent."],
]);
/** The hint for a reason a newer Orca adds. */
const UNKNOWN_REASON_HINT = "Orca on this machine cannot search sessions right now.";
/** The hint when more hits match than this server can page to. */
export const NOT_PAGEABLE_HINT =
  "More sessions match than this result can carry or page to: search with more specific words, or ask the operator to raise ORCA_MCP_OUTPUT_LIMIT_BYTES.";

/** The tool's output. */
export const SearchOutputSchema = z.object({
  target: z.string(),
  available: z
    .boolean()
    .describe("The machine could search. When false, `reason` and `hint` say why and what to do."),
  reason: z
    .string()
    .optional()
    .describe("`disabled`, `not-ready`, `no-service`, `scope-unknown` or `unsupported-agent`."),
  hint: z.string().optional().describe("One sentence on what to do."),
  hits: z.array(SearchHitSchema).describe("The sessions that matched, best first."),
  unreadableHitCount: z
    .number()
    .int()
    .optional()
    .describe("Hits left out because this server could not read how Orca described them."),
  hasMore: z
    .boolean()
    .optional()
    .describe("More hits match. Without a nextCursor, `hint` says why they cannot be paged to."),
  nextCursor: z
    .string()
    .optional()
    .describe("The next page: pass it as `cursor` with the same target, query and scope."),
});

/** The tool's output. */
export type SearchOutput = z.infer<typeof SearchOutputSchema>;

/**
 * The tool's output for Orca's answer.
 *
 * @param answer - Orca's search answer.
 * @param binding - The target, query and scope, to bind the next cursor to.
 * @returns The output.
 * @throws ToolError `invalid_arguments` for a cursor the index no longer knows, and
 *   `unexpected_answer` for an answer kind this server does not know.
 */
export function toSearchOutput(answer: SessionSearchAnswer, binding: SearchBinding): SearchOutput {
  switch (answer.kind) {
    case "results":
      return resultsOutput(answer, binding);
    case "unavailable":
      return unavailable(binding.target, answer.reason);
    case "stale-cursor":
      throw new ToolError({
        code: "invalid_arguments",
        message:
          "The search index changed since that cursor was given out; search again without it.",
        retryable: false,
      });
    default:
      throw new ToolError({
        code: "unexpected_answer",
        message: "The target's Orca gave a search answer this server does not know.",
        retryable: false,
      });
  }
}

/**
 * Keeps a page within the output limit without losing a hit. When the whole page does not fit,
 * it is asked for again with as many hits as fit beside its cursor (a second call); when even
 * that does not fit, the hits that fit are returned with `hasMore` and a hint, and no cursor.
 *
 * @param search - Asks Orca for a page of at most that many hits.
 * @param page - The hits asked for and the output limit.
 * @returns The output, within the limit.
 */
export async function fitSearchPage(
  search: (limit: number) => Promise<SearchOutput>,
  page: { readonly limit: number; readonly limitBytes: number },
): Promise<SearchOutput> {
  const whole = await search(page.limit);
  if (fitsWithin(whole, page.limitBytes)) {
    return whole;
  }
  const fitting = countFittingHits(whole, page.limitBytes);
  if (fitting === 0) {
    return withoutPaging(whole, page.limitBytes);
  }
  const smaller = await search(fitting);
  return fitsWithin(smaller, page.limitBytes) ? smaller : withoutPaging(smaller, page.limitBytes);
}

/** Whether an output's result fits the limit. */
function fitsWithin(output: SearchOutput, limitBytes: number): boolean {
  return resultBytes(toolResult(output)) <= limitBytes;
}

/** How many of the first hits fit beside everything else, the cursor included. */
function countFittingHits(output: SearchOutput, limitBytes: number): number {
  let count = output.hits.length;
  while (count > 0 && !fitsWithin({ ...output, hits: output.hits.slice(0, count) }, limitBytes)) {
    count -= 1;
  }
  return count;
}

/** The first hits that fit, saying more match and that they cannot be paged to. */
function withoutPaging(output: SearchOutput, limitBytes: number): SearchOutput {
  const { nextCursor: _nextCursor, ...rest } = output;
  const base = { ...rest, hasMore: true, hint: NOT_PAGEABLE_HINT };
  let hits = output.hits;
  while (hits.length > 0 && !fitsWithin({ ...base, hits }, limitBytes)) {
    hits = hits.slice(0, -1);
  }
  return { ...base, hits };
}

/** A page of hits, with the next page's cursor bound to its target and query. */
function resultsOutput(
  answer: Extract<SessionSearchAnswer, { kind: "results" }>,
  binding: SearchBinding,
): SearchOutput {
  const { hits, unreadable } = toSearchHits(answer.hits, binding.scope);
  const { hasMore, cursor } = answer.page;
  const nextCursor = hasMore && cursor !== null ? wrapSearchCursor(cursor, binding) : undefined;
  return {
    target: binding.target,
    available: true,
    hits,
    ...(unreadable === 0 ? {} : { unreadableHitCount: unreadable }),
    hasMore,
    ...(nextCursor === undefined ? {} : { nextCursor }),
    ...(hasMore && nextCursor === undefined ? { hint: NOT_PAGEABLE_HINT } : {}),
  };
}

/** The output for a machine that could not search. */
function unavailable(target: string, reason: string): SearchOutput {
  const hint = UNAVAILABLE_HINTS.get(reason);
  return {
    target,
    available: false,
    reason: hint === undefined ? "unknown" : reason,
    hint: hint ?? UNKNOWN_REASON_HINT,
    hits: [],
  };
}
