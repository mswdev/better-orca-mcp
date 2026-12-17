import { describe, expect, it } from "vitest";
import type { PromptView } from "../../policy/access/operations/chats/prompt-view.js";
import { CountingMeasure } from "../../test-support/_shared/counting-measure.js";
import { type RandomSource, seededRandom } from "../../test-support/redaction/random-text.js";
import { measureResult } from "../_shared/tool-result.js";
import type { Conversation, ConversationEntry, Screen } from "./agent-read-content.js";
import { type PendingPromptFields, withoutLastPrompt } from "./chat-prompts.js";
import { fitReadOutput, type OutputFit, type ReadParts } from "./orca-agent-read.js";

/** The server's default output limit. */
const DEFAULT_LIMIT_BYTES = 64 * 1024;
/** Elements in the largest answers fitted here. */
const LARGE_COUNT = 50_000;
/** The most prompts a chat shows (`MAX_PENDING_PROMPTS_SHOWN`). */
const MAX_PROMPTS = 4;
/** Random cases compared with the old loop. */
const RANDOM_CASES = 1_500;
/** The most elements in a random case: the old loop is quadratic. */
const MAX_RANDOM_ELEMENTS = 60;

const HEAD = {
  target: "alpha",
  agent: "s.x",
  kind: "chat" as const,
  state: "waiting_for_user" as const,
  mode: "conversation" as const,
  modeReason: "default" as const,
};

type Content = ReadParts["content"];
type Output = ReturnType<typeof fitReadOutput>;

/** A screen of these lines. */
function screenOf(lines: string[], topLinesNotShown?: number): Content {
  const screen: Screen = { available: true, terminalStatus: "running", untrusted: { lines } };
  return { screen: topLinesNotShown === undefined ? screen : { ...screen, topLinesNotShown } };
}

/** A conversation of these entries. */
function conversationOf(entries: ConversationEntry[], olderEntriesNotShown?: number): Content {
  const conversation: Conversation = { source: "chat", limited: false, entries };
  return {
    conversation:
      olderEntriesNotShown === undefined ? conversation : { ...conversation, olderEntriesNotShown },
  };
}

/** A message entry with this text. */
function messageOf(text: string): ConversationEntry {
  return { kind: "message", role: "user", untrusted: { text } };
}

/** An approval whose title is this long. */
function approvalOf(titleLength: number): PromptView {
  return {
    kind: "approval",
    personOnly: false,
    options: [],
    untrusted: { title: "t".repeat(titleLength) },
  };
}

/** Prompt fields showing these prompts. */
function promptsOf(views: PromptView[]): PendingPromptFields {
  return views.length === 0 ? {} : { pendingPrompts: views };
}

/** Lines of about a hundred characters, numbered from the top. */
function numberedLines(count: number): string[] {
  return Array.from({ length: count }, (_unused, index) => `${index} ${"w".repeat(95)}`);
}

/** The old fit, kept here only to compare with: one element left out per serialisation. */
function oldFitContent(head: Record<string, unknown>, content: Content, fit: OutputFit): Output {
  const measure = fit.measure ?? measureResult;
  let current = content;
  while (measure({ ...head, ...current }) > fit.limitBytes && oldHasMore(current)) {
    current = oldWithoutOldest(current);
  }
  return { ...head, ...current } as Output;
}

/** The old fit with prompts, kept here only to compare with. */
function oldFitReadOutput(parts: ReadParts, fit: OutputFit): Output {
  const measure = fit.measure ?? measureResult;
  let prompts = parts.prompts;
  let output = oldFitContent({ ...parts.head, ...prompts }, parts.content, fit);
  let fewer = withoutLastPrompt(prompts);
  while (measure(output) > fit.limitBytes && fewer !== undefined) {
    prompts = fewer;
    output = oldFitContent({ ...parts.head, ...prompts }, parts.content, fit);
    fewer = withoutLastPrompt(prompts);
  }
  return output;
}

/** Whether the old loop had an element left to drop. */
function oldHasMore(content: Content): boolean {
  return "conversation" in content
    ? content.conversation.entries.length > 0
    : content.screen.untrusted.lines.length > 0;
}

/** The old loop's step: the content without its oldest element, counted. */
function oldWithoutOldest(content: Content): Content {
  if ("conversation" in content) {
    const { conversation } = content;
    const olderEntriesNotShown = (conversation.olderEntriesNotShown ?? 0) + 1;
    return {
      conversation: {
        ...conversation,
        entries: conversation.entries.slice(1),
        olderEntriesNotShown,
      },
    };
  }
  const { screen } = content;
  const topLinesNotShown = (screen.topLinesNotShown ?? 0) + 1;
  const untrusted = { lines: screen.untrusted.lines.slice(1) };
  return { screen: { ...screen, topLinesNotShown, untrusted } };
}

/** A whole number from 0 up to and including `most`. */
function upTo(random: RandomSource, most: number): number {
  return Math.floor(random() * (most + 1));
}

/** Text of a random length, often empty, so that dropping the first element can grow a result. */
function randomText(random: RandomSource): string {
  return random() < 0.3 ? "" : "x".repeat(upTo(random, 40));
}

/** Random content: a screen or a conversation, sometimes already cut on receipt. */
function randomContent(random: RandomSource): Content {
  const count = upTo(random, MAX_RANDOM_ELEMENTS);
  const texts = Array.from({ length: count }, () => randomText(random));
  const cutOnReceipt = random() < 0.3 ? upTo(random, 2_000) : undefined;
  return random() < 0.5
    ? screenOf(texts, cutOnReceipt)
    : conversationOf(texts.map(messageOf), cutOnReceipt);
}

/** Random parts and an output limit near the sizes where the fit changes its mind. */
function randomCase(random: RandomSource): { parts: ReadParts; fit: OutputFit } {
  const prompts = promptsOf(
    Array.from({ length: upTo(random, MAX_PROMPTS) }, () => approvalOf(upTo(random, 400))),
  );
  const parts = { head: HEAD, prompts, content: randomContent(random) };
  const smallest = measureResult({ ...HEAD, pendingPromptsError: { code: "x", message: "x" } });
  const whole = measureResult({ ...HEAD, ...prompts, ...parts.content });
  const near = whole - upTo(random, 60) + upTo(random, 60);
  const anywhere = smallest - 50 + upTo(random, whole - smallest + 100);
  return { parts, fit: { limitBytes: random() < 0.5 ? near : anywhere } };
}

describe("fitReadOutput, by halving", () => {
  const bound = (prompts: number) => 2 * prompts + Math.ceil(Math.log2(LARGE_COUNT)) + 2;

  it(`fits a screen of ${LARGE_COUNT} lines with at most ${bound(0)} measures`, () => {
    const counter = new CountingMeasure();
    const content = screenOf(numberedLines(LARGE_COUNT));

    const output = fitReadOutput(
      { head: HEAD, prompts: {}, content },
      { limitBytes: DEFAULT_LIMIT_BYTES, measure: counter.measure },
    );

    expect(counter.calls).toBeLessThanOrEqual(bound(0));
    expect(measureResult(output)).toBeLessThanOrEqual(DEFAULT_LIMIT_BYTES);
    const lines = output.screen?.untrusted.lines ?? [];
    expect(lines.at(-1)).toMatch(/^49999 /);
    expect(lines.length + (output.screen?.topLinesNotShown ?? 0)).toBe(LARGE_COUNT);
  });

  it(`fits a conversation of ${LARGE_COUNT} entries with at most ${bound(0)} measures`, () => {
    const counter = new CountingMeasure();
    const content = conversationOf(numberedLines(LARGE_COUNT).map(messageOf));

    const output = fitReadOutput(
      { head: HEAD, prompts: {}, content },
      { limitBytes: DEFAULT_LIMIT_BYTES, measure: counter.measure },
    );

    expect(counter.calls).toBeLessThanOrEqual(bound(0));
    expect(measureResult(output)).toBeLessThanOrEqual(DEFAULT_LIMIT_BYTES);
    const entries = output.conversation?.entries ?? [];
    expect(entries.at(-1)?.untrusted.text).toMatch(/^49999 /);
    expect(entries.length + (output.conversation?.olderEntriesNotShown ?? 0)).toBe(LARGE_COUNT);
  });

  it.each([
    ["screen", screenOf(numberedLines(LARGE_COUNT))],
    ["conversation", conversationOf(numberedLines(LARGE_COUNT).map(messageOf))],
  ])(
    `drops prompts from the last beside a %s of ${LARGE_COUNT}, within ${bound(MAX_PROMPTS)} measures`,
    (_name, content) => {
      const counter = new CountingMeasure();
      const prompts = promptsOf(Array.from({ length: MAX_PROMPTS }, () => approvalOf(20_000)));

      const output = fitReadOutput(
        { head: HEAD, prompts, content },
        { limitBytes: DEFAULT_LIMIT_BYTES, measure: counter.measure },
      );

      expect(counter.calls).toBeLessThanOrEqual(bound(MAX_PROMPTS));
      expect(measureResult(output)).toBeLessThanOrEqual(DEFAULT_LIMIT_BYTES);
      expect(output.pendingPrompts).toHaveLength(1);
      expect(output.pendingPromptsNotShown).toBe(MAX_PROMPTS - 1);
    },
  );

  it("measures once when the whole output fits", () => {
    const counter = new CountingMeasure();
    const content = screenOf(numberedLines(3));

    const output = fitReadOutput(
      { head: HEAD, prompts: {}, content },
      { limitBytes: DEFAULT_LIMIT_BYTES, measure: counter.measure },
    );

    expect(counter.calls).toBe(1);
    expect(output.screen).toEqual((content as { screen: Screen }).screen);
  });

  it(`gives what the old loop gives, byte for byte, on ${RANDOM_CASES} random cases`, () => {
    const random = seededRandom(0x5eed);

    for (let index = 0; index < RANDOM_CASES; index += 1) {
      const { parts, fit } = randomCase(random);

      expect(JSON.stringify(fitReadOutput(parts, fit))).toBe(
        JSON.stringify(oldFitReadOutput(parts, fit)),
      );
    }
  });
});
