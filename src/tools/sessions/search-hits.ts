import { z } from "zod";
import {
  type SessionSearchHit,
  SessionSearchHitSchema,
} from "../../policy/access/operations/session-search.js";
import { boundText, toKeyword, toUntrustedIdentifier } from "../../policy/access/untrusted-text.js";
import { redactContentText } from "../../redaction.js";

/**
 * How `orca_session_search` reports one hit. Titles, paths, branches and the matching snippet are
 * text from the sessions: under `untrusted`, with secrets removed and a length bound.
 */

/** The longest snippet returned, in characters. */
export const MAX_SNIPPET_LENGTH = 600;
/** The longest title, directory or branch returned, in characters. */
export const MAX_HIT_FIELD_LENGTH = 256;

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
 * @returns The hits and the count left out.
 */
export function toSearchHits(hits: readonly unknown[]): { hits: SearchHit[]; unreadable: number } {
  const read = hits.flatMap((hit) => {
    const parsed = SessionSearchHitSchema.safeParse(hit);
    return parsed.success ? [toSearchHit(parsed.data)] : [];
  });
  return { hits: read, unreadable: hits.length - read.length };
}

/** One hit: words as keywords, session text as untrusted text. */
function toSearchHit(hit: SessionSearchHit): SearchHit {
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
      ...(evidence === null ? {} : { snippet: bounded(evidence.snippet, MAX_SNIPPET_LENGTH) }),
    },
  };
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
