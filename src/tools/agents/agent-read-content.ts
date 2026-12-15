import { z } from "zod";
import {
  type AgentReadAnswer,
  type AgentReadEntry,
  AgentReadEntrySchema,
} from "../../policy/access/operations/agent-read.js";
import type { TerminalScreenAnswer } from "../../policy/access/operations/terminal-screen.js";
import { toKeyword } from "../../policy/access/untrusted-text.js";
import {
  toUntrustedLinesWithin,
  toUntrustedMultilineTextWithin,
  toUntrustedTextWithin,
} from "./agent-items.js";

/**
 * How `orca_agent_read` reports what it read: a conversation's entries, or a terminal's screen.
 * Everything an agent wrote (messages, questions, errors, tool names, screen lines) is under
 * `untrusted`, with secrets removed, control characters and line separators replaced and a length
 * bound.
 *
 * A message's text and a question's text keep their line feeds: Orca joins a message's text blocks
 * and a prompt's questions with them (`agentChatEntryOf`,
 * `src/shared/agent-conversations/agent-chat-entries.ts:36-42` and `:63-66`; a transcript's
 * messages in `src/main/runtime/agent-conversations/agent-conversation-read.ts:203-206`). An
 * approval's text is its title (`:57`), and an error's is the failure sentence every error row
 * at the pinned commit gets from `agentSessionFailureWords` (`src/shared/agent-session/failures/`).
 * Both stay on one line, as do tool names and screen rows: a line feed in the provider's words that
 * a failure sentence quotes (at most 512 characters) shows as U+FFFD, as in every error message.
 * Every other control character, a carriage return included, and each Unicode line or paragraph
 * separator (U+2028, U+2029) is U+FFFD, one for one, so the bound and the `shortened` mark count
 * characters as before.
 */

/** The longest entry text returned, in characters. */
export const MAX_ENTRY_TEXT_LENGTH = 4000;
/** The longest screen line returned, in characters. */
export const MAX_SCREEN_LINE_LENGTH = 500;
/** The longest tool name returned, in characters. */
const MAX_TOOL_NAME_LENGTH = 128;
/** The screen state Orca reports when it could not render the screen. */
const SCREEN_UNAVAILABLE = "screen-unavailable";

/** One conversation entry. */
export const ConversationEntrySchema = z.object({
  kind: z
    .enum(["message", "tool", "approval", "question", "error"])
    .describe(
      "`message`; `tool` (a tool call); `approval` or `question` (the agent asked the person); `error` (a failed or cut-short turn).",
    ),
  role: z.string().optional().describe("Who wrote a message: `user`, `assistant`, ..."),
  pending: z.boolean().optional().describe("An approval or question still waiting for an answer."),
  toolState: z.string().optional().describe("A tool call's state, when Orca says."),
  failedTurn: z
    .literal(true)
    .optional()
    .describe("This entry is the error a turn ended with: the turn failed or was cut short."),
  shortened: z.literal(true).optional().describe("Orca or this server cut the text short."),
  untrusted: z.object({
    text: z
      .string()
      .optional()
      .describe(
        "The entry's text. A message's or a question's text keeps its line feeds; an approval's and an error's text is one line. Every other control character, a carriage return included, and each Unicode line or paragraph separator (U+2028, U+2029) shows as U+FFFD.",
      ),
    toolNames: z
      .array(z.string())
      .optional()
      .describe("Tools a message called, or the tool called."),
  }),
});

/** A conversation, newest entry last. */
export const ConversationSchema = z.object({
  source: z
    .string()
    .describe("`chat`: the chat's own history; `transcript`: the terminal agent's transcript."),
  turnState: z
    .string()
    .optional()
    .describe("The latest turn as this history records it: `working` (unfinished) or `done`."),
  limited: z.boolean().describe("Orca left content out or shortened an entry."),
  olderEntriesNotShown: z
    .number()
    .int()
    .optional()
    .describe("The oldest entries read but left out to fit the output limit."),
  unreadableEntryCount: z
    .number()
    .int()
    .optional()
    .describe("Entries left out because this server could not read their shape."),
  entries: z.array(ConversationEntrySchema),
});

/** A terminal's rendered screen. */
export const ScreenSchema = z.object({
  available: z.boolean().describe("Orca could render the screen; false when it could not."),
  terminalStatus: z.string().describe("`running`, `exited` or `unknown`."),
  topLinesNotShown: z
    .number()
    .int()
    .optional()
    .describe("Lines at the top of the screen left out to fit the output limit."),
  untrusted: z.object({ lines: z.array(z.string()).describe("The screen, top line first.") }),
});

/** One conversation entry as the tool reports it. */
export type ConversationEntry = z.infer<typeof ConversationEntrySchema>;
/** A conversation as the tool reports it. */
export type Conversation = z.infer<typeof ConversationSchema>;
/** A screen as the tool reports it. */
export type Screen = z.infer<typeof ScreenSchema>;

/**
 * A conversation as the tool reports it: every readable entry, newest last.
 *
 * @param answer - The `agent read` answer.
 * @returns The conversation, before any fitting to the output limit.
 */
export function toConversation(answer: AgentReadAnswer): Conversation {
  const entries = answer.entries.flatMap((entry) => {
    const parsed = AgentReadEntrySchema.safeParse(entry);
    return parsed.success ? [toConversationEntry(parsed.data)] : [];
  });
  const unreadable = answer.entries.length - entries.length;
  return {
    source: toKeyword(answer.source),
    ...(answer.state === undefined ? {} : { turnState: toKeyword(answer.state) }),
    limited: answer.limited,
    ...(unreadable === 0 ? {} : { unreadableEntryCount: unreadable }),
    entries,
  };
}

/**
 * A screen as the tool reports it.
 *
 * @param answer - The `terminal read --screen` answer.
 * @returns The screen, before any fitting to the output limit.
 */
export function toScreen(answer: TerminalScreenAnswer): Screen {
  const { terminal } = answer;
  return {
    available: terminal.source !== SCREEN_UNAVAILABLE,
    terminalStatus: toKeyword(terminal.status),
    untrusted: {
      // The rows of one screen: a link wrapped over several of them must go from each.
      lines: toUntrustedLinesWithin(terminal.tail, MAX_SCREEN_LINE_LENGTH),
    },
  };
}

/** One entry: its kind and flags as words, its text and tool names as untrusted text. */
function toConversationEntry(entry: AgentReadEntry): ConversationEntry {
  const shortened = entry.shortened === true || isLongerThanBound(entry);
  const mark = shortened ? { shortened: true as const } : {};
  switch (entry.kind) {
    case "message":
      return { ...messageEntry(entry), ...mark };
    case "tool":
      return { ...toolEntry(entry), ...mark };
    case "error":
      return { kind: "error", failedTurn: true, ...mark, untrusted: { text: lineOf(entry.text) } };
    default:
      return {
        kind: entry.kind,
        pending: entry.pending,
        ...mark,
        untrusted: { text: entry.kind === "question" ? bodyOf(entry.text) : lineOf(entry.text) },
      };
  }
}

/** A message: who wrote it, its text and the tools it called. */
function messageEntry(entry: Extract<AgentReadEntry, { kind: "message" }>): ConversationEntry {
  return {
    kind: "message",
    role: toKeyword(entry.role),
    untrusted: { text: bodyOf(entry.text), ...toolNamesOf(entry.tools) },
  };
}

/** A tool call: its state, when Orca says, and its name. */
function toolEntry(entry: Extract<AgentReadEntry, { kind: "tool" }>): ConversationEntry {
  return {
    kind: "tool",
    ...(entry.state === undefined ? {} : { toolState: toKeyword(entry.state) }),
    untrusted: toolNamesOf([entry]),
  };
}

/** Whether this server will cut the entry's text. */
function isLongerThanBound(entry: AgentReadEntry): boolean {
  return "text" in entry && entry.text.length > MAX_ENTRY_TEXT_LENGTH;
}

/** A message's or a question's text, bounded, its line feeds kept. */
function bodyOf(text: string): string {
  return toUntrustedMultilineTextWithin(text, MAX_ENTRY_TEXT_LENGTH);
}

/** An approval's or an error's text, bounded, on one line. */
function lineOf(text: string): string {
  return toUntrustedTextWithin(text, MAX_ENTRY_TEXT_LENGTH);
}

/** Tool names, bounded; nothing when there are none. */
function toolNamesOf(tools: readonly { readonly name: string }[] | undefined): {
  toolNames?: string[];
} {
  if (tools === undefined || tools.length === 0) {
    return {};
  }
  return { toolNames: tools.map((tool) => toUntrustedTextWithin(tool.name, MAX_TOOL_NAME_LENGTH)) };
}
