import { describe, expect, it } from "vitest";
import type { AgentReadAnswer } from "../../policy/access/operations/agent-read.js";
import { TRUNCATION_MARKER } from "../../policy/access/untrusted-text.js";
import { ONE_LINE_BREAKS } from "../../test-support/_shared/line-breaks.js";
import { MAX_ENTRY_TEXT_LENGTH, toConversation, toScreen } from "./agent-read-content.js";

/** What every replaced control character shows as. */
const REPLACEMENT = "�";

/** One control character, as Orca might send it, and as the entry's text shows it. */
interface ControlRow {
  readonly name: string;
  readonly sent: string;
  readonly shownInBody: string;
}

/** Each kind of control character between two words, and how a message's body shows it. */
const CONTROL_TABLE: readonly ControlRow[] = [
  { name: "a line feed", sent: "one\ntwo", shownInBody: "one\ntwo" },
  { name: "a lone carriage return", sent: "one\rtwo", shownInBody: `one${REPLACEMENT}two` },
  { name: "CRLF", sent: "one\r\ntwo", shownInBody: `one${REPLACEMENT}\ntwo` },
  { name: "a tab", sent: "one\ttwo", shownInBody: `one${REPLACEMENT}two` },
  {
    name: "an escape sequence",
    sent: "one\u001b[2Jtwo",
    shownInBody: `one${REPLACEMENT}[2Jtwo`,
  },
  { name: "DEL", sent: "one\u007ftwo", shownInBody: `one${REPLACEMENT}two` },
  { name: "a C1 character", sent: "one\u0085two", shownInBody: `one${REPLACEMENT}two` },
  { name: "a line separator", sent: "one\u2028two", shownInBody: `one${REPLACEMENT}two` },
  { name: "a paragraph separator", sent: "one\u2029two", shownInBody: `one${REPLACEMENT}two` },
];

/** The entry kinds whose text keeps its line feeds, each without its text. */
const BODY_KINDS: readonly [string, Record<string, unknown>][] = [
  ["message", { kind: "message", role: "user" }],
  ["question", { kind: "question", pending: false }],
];

/** A chat's answer holding the given entries. */
function answerWith(entries: unknown[]): AgentReadAnswer {
  return { orcaSessionId: "fake", kind: "chat", source: "chat", limited: false, entries };
}

/** The text of the only entry read from the given entry. */
function shownTextOf(entry: Record<string, unknown>): string | undefined {
  const [shown] = toConversation(answerWith([entry])).entries;
  return shown?.untrusted.text;
}

/** Text of exactly `length` characters, a line feed every fifth. */
function linesOfLength(length: number): string {
  return "abcd\n".repeat(Math.ceil(length / 5)).slice(0, length);
}

describe("toConversation, a message's and a question's text", () => {
  it.each(CONTROL_TABLE)("shows $name in a message as its row says", ({ sent, shownInBody }) => {
    const shown = shownTextOf({ kind: "message", role: "assistant", text: sent });

    expect(shown).toBe(shownInBody);
    expect(shown).toHaveLength(sent.length);
  });

  it.each(CONTROL_TABLE)("shows $name in a question as its row says", ({ sent, shownInBody }) => {
    const shown = shownTextOf({ kind: "question", text: sent, pending: true });

    expect(shown).toBe(shownInBody);
  });

  it.each(BODY_KINDS)(
    "keeps a %s of exactly the bound whole and unmarked, with its line feeds",
    (_kind, shape) => {
      const text = linesOfLength(MAX_ENTRY_TEXT_LENGTH);

      const [entry] = toConversation(answerWith([{ ...shape, text }])).entries;

      expect(entry?.untrusted.text).toBe(text);
      expect(entry?.shortened).toBeUndefined();
    },
  );

  it.each(BODY_KINDS)(
    "cuts a %s one character over the bound at the same place, with the marker",
    (_kind, shape) => {
      const text = linesOfLength(MAX_ENTRY_TEXT_LENGTH + 1);

      const [entry] = toConversation(answerWith([{ ...shape, text }])).entries;

      const kept = text.slice(0, MAX_ENTRY_TEXT_LENGTH - TRUNCATION_MARKER.length);
      expect(entry?.untrusted.text).toBe(`${kept}${TRUNCATION_MARKER}`);
      expect(entry?.shortened).toBe(true);
    },
  );
});

describe("toConversation, text that stays on one line", () => {
  it.each(ONE_LINE_BREAKS)("shows %s in an approval's title as U+FFFD", (_name, lineBreak) => {
    const entry = { kind: "approval", text: `Allow${lineBreak}Bash?`, pending: true };

    expect(shownTextOf(entry)).toBe(`Allow${REPLACEMENT}Bash?`);
  });

  it.each(ONE_LINE_BREAKS)("shows %s in an error's sentence as U+FFFD", (_name, lineBreak) => {
    const entry = { kind: "error", text: `The turn${lineBreak}failed.` };

    expect(shownTextOf(entry)).toBe(`The turn${REPLACEMENT}failed.`);
  });

  it.each(ONE_LINE_BREAKS)("shows %s in a tool name as U+FFFD", (_name, lineBreak) => {
    const answer = answerWith([{ kind: "tool", name: `Ba${lineBreak}sh` }]);

    const [entry] = toConversation(answer).entries;

    expect(entry?.untrusted.toolNames).toEqual([`Ba${REPLACEMENT}sh`]);
  });
});

describe("toScreen", () => {
  it.each(ONE_LINE_BREAKS)(
    "shows %s inside a screen row as U+FFFD: each row is one line",
    (_name, lineBreak) => {
      const screen = toScreen({
        terminal: { status: "running", tail: ["top", `one${lineBreak}two`], truncated: false },
      });

      expect(screen.untrusted.lines).toEqual(["top", `one${REPLACEMENT}two`]);
    },
  );
});
