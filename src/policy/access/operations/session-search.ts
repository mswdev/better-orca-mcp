/**
 * `orca search`: search inside the agent sessions a target's Orca has indexed. A curated
 * operation (see the developer note at the top of `curated-operation.ts`).
 *
 * The query is always passed as `--query=<text>`, one token, never positionally. The scope is
 * always passed as `--scope=<value>`, one token: Orca's own default is `all`, which also matches
 * the identifier index, and `cli:search`'s argument rule keeps a search a read only at
 * `conversation`, so the gate, not the tool, decides who may search with `all`. Orca's page
 * cursor is passed back unchanged as `--cursor`, only in its own shape (`ss<version>.` and
 * base64url). Search being turned off is an answer, not an error: `{kind: "unavailable",
 * reason: "disabled"}` with exit status 0.
 *
 * Orca reference (pinned commit): `SEARCH_HANDLERS` in `src/cli/session-search/search.ts` (a
 * malformed cursor becomes an `invalid_argument` error), `parseSearchCommand` in
 * `src/cli/session-search/search-command-arguments.ts`, `AiVaultSearchResponseSchema` and the
 * scopes in `src/shared/ai-vault/search/ai-vault-search-contract.ts`, `SESSION_SEARCH_LIMIT_MAX`
 * in `src/shared/ai-vault/search/ai-vault-search-limit.ts`, the default scope in
 * `src/main/ai-vault-search/query/session-search-engine.ts`, and the cursor's `ss2.` prefix in
 * `src/main/ai-vault-search/query/session-search-ranked-cursor.ts`.
 */

import { z } from "zod";
import { parseOperationAddress } from "../../../catalog/operation.js";
import type { CuratedOperation } from "../curated-operation.js";

/** The most hits one page holds: Orca's `SESSION_SEARCH_LIMIT_MAX`. */
export const SESSION_SEARCH_MAX_LIMIT = 100;
/** Hits per page when none is asked for: Orca's `SESSION_SEARCH_LIMIT_DEFAULT`. */
export const SESSION_SEARCH_DEFAULT_LIMIT = 20;
/** The longest query passed on, in characters: Orca keeps queries to 2 KiB. */
export const MAX_SESSION_SEARCH_QUERY_LENGTH = 2048;
/**
 * The longest Orca cursor passed back, in characters. The cursor travels as one command-line
 * argument, and Linux refuses a single argument of 128 KiB or more (`MAX_ARG_STRLEN`).
 */
export const MAX_ORCA_SEARCH_CURSOR_LENGTH = 120_000;

/**
 * Orca's session-search scopes: `conversation` matches what people and agents wrote; `all` also
 * matches the parts of identifiers split from those messages. Neither matches tool output, which
 * Orca does not index.
 */
export const SESSION_SEARCH_SCOPES = ["conversation", "all"] as const;
/** One of {@link SESSION_SEARCH_SCOPES}. */
export type SessionSearchScope = (typeof SESSION_SEARCH_SCOPES)[number];
/** The scope of a search that names none: the one the gate classes a read. */
export const DEFAULT_SESSION_SEARCH_SCOPE: SessionSearchScope = "conversation";
/** Exactly one of {@link SESSION_SEARCH_SCOPES}. */
const SCOPE_PATTERN = new RegExp(SESSION_SEARCH_SCOPES.join("|"));

/** Orca's cursor: `ss`, a version, a dot, then base64url. */
export const ORCA_SEARCH_CURSOR_PATTERN = /^ss[0-9]{1,3}\.[A-Za-z0-9_-]+={0,2}$/;
/** A whole number from 1 to {@link SESSION_SEARCH_MAX_LIMIT}. */
const LIMIT_PATTERN = /^(?:[1-9]|[1-9][0-9]|100)$/;
/** Any text without a line break, up to the query limit: the backend refuses NUL itself. */
const QUERY_PATTERN = new RegExp(`^[^\\r\\n]{1,${MAX_SESSION_SEARCH_QUERY_LENGTH}}$`);

/** One hit: one session that matched. */
export const SessionSearchHitSchema = z.object({
  /** The agent CLI, for example `claude`. */
  agent: z.string(),
  sessionId: z.string(),
  title: z.string(),
  cwd: z.string().nullable(),
  branch: z.string().nullable(),
  updatedAt: z.string().nullable(),
  messageCount: z.number(),
  score: z.number(),
  /** Whether the session's file is still on disk: `present`, `unverifiable` or `missing`. */
  source: z.object({ presence: z.string() }),
  /** The matching text, `[[`marked`]]`, and who wrote it. */
  evidence: z
    .object({ snippet: z.string(), role: z.string(), timestamp: z.string().nullable() })
    .nullable(),
});

/** One parsed hit. */
export type SessionSearchHit = z.infer<typeof SessionSearchHitSchema>;

/**
 * The part of `search --json` the tool reads. Hits are parsed one by one. An answer kind a newer
 * Orca adds parses as `other`, so the tool can say so instead of failing.
 */
export const SessionSearchAnswerSchema = z.union([
  z.object({
    kind: z.literal("results"),
    hits: z.array(z.unknown()),
    page: z.object({ cursor: z.string().nullable(), hasMore: z.boolean() }),
  }),
  /** The index changed since the cursor was issued; the search must start again. */
  z.object({ kind: z.literal("stale-cursor") }),
  /** `disabled`, `not-ready`, `no-service`, `scope-unknown` or `unsupported-agent`. */
  z.object({ kind: z.literal("unavailable"), reason: z.string() }),
  z.object({ kind: z.string() }).transform(() => ({ kind: "other" as const })),
]);

/** A parsed `search` answer. */
export type SessionSearchAnswer = z.infer<typeof SessionSearchAnswerSchema>;

/** `search --query=<text> --scope=<conversation|all> [--limit=<1-100>] [--cursor=<Orca cursor>]`. */
export const SESSION_SEARCH_OPERATION: CuratedOperation<SessionSearchAnswer> = {
  address: parseOperationAddress("cli:search"),
  positionals: [],
  flags: {
    query: { kind: "value", pattern: QUERY_PATTERN },
    scope: { kind: "value", pattern: SCOPE_PATTERN },
    limit: { kind: "value", pattern: LIMIT_PATTERN },
    cursor: { kind: "value", pattern: ORCA_SEARCH_CURSOR_PATTERN },
  },
  answer: SessionSearchAnswerSchema,
};
