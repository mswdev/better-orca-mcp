import { z } from "zod";
import {
  type SessionSearchHit,
  SessionSearchHitSchema,
  type SessionSearchScope,
} from "../../policy/access/operations/session-search.js";
import { boundText, toKeyword, toUntrustedIdentifier } from "../../policy/access/untrusted-text.js";
import { REDACTED, redactContentText } from "../../redaction.js";

/**
 * How `orca_session_search` reports one hit. Titles, paths, branches and the matching snippet are
 * text from the sessions: under `untrusted`, with secrets removed and a length bound.
 */

/** The longest snippet returned, in characters. */
export const MAX_SNIPPET_LENGTH = 600;
/** The longest title, directory or branch returned, in characters. */
export const MAX_HIT_FIELD_LENGTH = 256;

/**
 * What a hit shows in place of a snippet in the form of Orca's identifier index. This server's own
 * words, not the redaction marker: nothing was found, the snippet could not be checked.
 */
export const WITHHELD_IDENTIFIER_SNIPPET =
  "[snippet withheld: the match may be in the session's identifier index; open the session to read it]";

/** Orca's highlight marks around a match (`SESSION_SEARCH_SNIPPET_MARK_OPEN` and `_CLOSE`). */
const HIGHLIGHT_MARKS = /\[\[|\]\]/g;

/** The ellipsis FTS5 puts at a snippet's ends where it cut the text. */
const SNIPPET_ELLIPSIS = /\u2026/g;

/** Text made only of lowercase ASCII letters, digits and spaces: the alphabet of Orca's identifier column. */
const IDENTIFIER_COLUMN_FORM = /^[a-z0-9 ]+$/;

/** One session that matched. */
export const SearchHitSchema = z.object({
  agentType: z.string().describe("The agent CLI that wrote the session, for example `claude`."),
  updatedAt: z.string().nullable().describe("Last change, as an ISO time."),
  messageCount: z.number(),
  score: z.number().describe("How well it matched; higher is better."),
  sourcePresence: z
    .string()
    .describe("Whether the session file is still there: `present`, `unverifiable` or `missing`."),
  matchRole: z
    .string()
    .optional()
    .describe("Who wrote the matching text: `user`, `assistant`, `tool`, ..."),
  matchAt: z.string().nullable().optional().describe("When the matching text was written."),
  untrusted: z.object({
    sessionId: z
      .string()
      .optional()
      .describe(
        "The agent's own id of the session; absent when it holds text this server does not pass on.",
      ),
    title: z.string(),
    directory: z.string().nullable().describe("The directory the session ran in."),
    branch: z.string().nullable(),
    snippet: z
      .string()
      .optional()
      .describe("The matching text, with matches marked [[like this]]; cut short."),
  }),
});

/** One hit as the tool reports it. */
export type SearchHit = z.infer<typeof SearchHitSchema>;

/**
 * Every hit the server can read, in Orca's order, and how many it could not.
 *
 * @param hits - The `hits` of Orca's answer, unparsed.
 * @param scope - The scope this tool passed to Orca as `--scope`, never one read from the answer:
 *   at `all` a snippet in the form of Orca's identifier index is withheld (see
 *   {@link isIdentifierIndexForm}).
 * @returns The hits and the count left out.
 */
export function toSearchHits(
  hits: readonly unknown[],
  scope: SessionSearchScope,
): { hits: SearchHit[]; unreadable: number } {
  const read = hits.flatMap((hit) => {
    const parsed = SessionSearchHitSchema.safeParse(hit);
    return parsed.success ? [toSearchHit(parsed.data, scope)] : [];
  });
  return { hits: read, unreadable: hits.length - read.length };
}

/** One hit: words as keywords, session text as untrusted text. */
function toSearchHit(hit: SessionSearchHit, scope: SessionSearchScope): SearchHit {
  const { evidence } = hit;
  const sessionId = toUntrustedIdentifier(hit.sessionId);
  return {
    agentType: toKeyword(hit.agent),
    updatedAt: hit.updatedAt === null ? null : bounded(hit.updatedAt, MAX_HIT_FIELD_LENGTH),
    messageCount: hit.messageCount,
    score: hit.score,
    sourcePresence: toKeyword(hit.source.presence),
    ...(evidence === null ? {} : matchOf(evidence)),
    untrusted: {
      ...(sessionId === undefined ? {} : { sessionId }),
      title: bounded(hit.title, MAX_HIT_FIELD_LENGTH),
      directory: hit.cwd === null ? null : bounded(hit.cwd, MAX_HIT_FIELD_LENGTH),
      branch: hit.branch === null ? null : bounded(hit.branch, MAX_HIT_FIELD_LENGTH),
      ...(evidence === null ? {} : { snippet: shownSnippet(evidence.snippet, scope) }),
    },
  };
}

/**
 * The snippet a hit shows: Orca's, with secrets removed and cut to a length; or, at scope `all`,
 * {@link WITHHELD_IDENTIFIER_SNIPPET} when it has the form of Orca's identifier index. Judged on the
 * snippet as the backend passed it on, already redacted once at the content level, before this
 * tool's own redaction and cut.
 */
function shownSnippet(snippet: string, scope: SessionSearchScope): string {
  return scope === "all" && isIdentifierIndexForm(snippet)
    ? WITHHELD_IDENTIFIER_SNIPPET
    : bounded(snippet, MAX_SNIPPET_LENGTH);
}

/**
 * Whether a snippet may come from Orca's identifier index, where the redactor cannot read it.
 *
 * Orca's session search keeps, beside each message's own text, a lowercased copy of its
 * identifier-like tokens split into parts (`identifierShadowText` in
 * `src/main/ai-vault-search/storage/session-search-identifier-split.ts` at the pinned commit). A
 * token is a run of `[A-Za-z0-9_./-]` (line 3), the parts lie between the separators `_ . / -`
 * (lines 64-74) and at case changes (line 82), each part is lowercased with ASCII rules (line 39),
 * and the parts are joined by single spaces (line 97). So that column holds only `[a-z0-9 ]`. Only
 * user and assistant messages are indexed, never tool output (`searchMessageRows` in
 * `src/main/ai-vault-search/storage/session-search-message-rows.ts`, lines 42-54), so a pairing
 * link reaches it when someone pastes one into a message, such as a copied terminal screen. A
 * wrapped link becomes rows of lowercased base64 there and their case-change parts in order, from
 * which a client that searches many times could rebuild most of a device token.
 *
 * At scope `all`, which only a tier that may write can ask for, Orca takes a snippet from that
 * column when the message's own columns have no match (`sessionSearchSnippet` in
 * `src/main/ai-vault-search/query/session-search-snippet.ts`), one column per snippet, and its
 * answer does not say which column it used. So at `all` every snippet in that form is withheld:
 * the identifier index's, and one from a message's own text that is all lowercase, which is what
 * this guard costs. Orca's highlight marks, the ellipsis it puts where it cut, and the redaction
 * marker are removed first: the backend redacts Orca's answer before this tool reads it, and a
 * snippet in which the redactor recognised one run is still judged by the rest. An empty snippet
 * holds nothing and is kept.
 *
 * The guard is for `all` only. At scope `conversation` Orca's search, and the snippet it takes,
 * match only the user and assistant columns (`scopedExpression` in
 * `src/main/ai-vault-search/query/session-search-query-planner.ts`, lines 100-105, used by
 * `sessionSearchSnippet` at line 58), so no snippet comes from the identifier index. There a
 * snippet is shown whatever its form: withholding would protect nothing and would hide honest
 * text, such as a message typed in lowercase without punctuation.
 *
 * @param snippet - The snippet as Orca sent it.
 * @returns Whether to withhold it.
 */
export function isIdentifierIndexForm(snippet: string): boolean {
  const text = snippet
    .replace(HIGHLIGHT_MARKS, "")
    .replace(SNIPPET_ELLIPSIS, "")
    .replaceAll(REDACTED, "");
  return IDENTIFIER_COLUMN_FORM.test(text);
}

/** Who wrote the matching text, and when. */
function matchOf(
  evidence: NonNullable<SessionSearchHit["evidence"]>,
): Pick<SearchHit, "matchRole" | "matchAt"> {
  const { timestamp } = evidence;
  return {
    matchRole: toKeyword(evidence.role),
    matchAt: timestamp === null ? null : bounded(timestamp, MAX_HIT_FIELD_LENGTH),
  };
}

/** Session text with secrets removed and control characters replaced, cut to a length. */
function bounded(value: string, maxLength: number): string {
  return boundText(redactContentText(value), maxLength);
}
