import { describe, expect, it } from "vitest";
import { MAX_ESCAPE_SEQUENCE_LENGTH, startAfterEscapeSequence } from "./escape-sequences.js";

const RUN = "abcdefghijklmnop";

/** Where the run starts in `prefix + RUN`, and where its tokens start. */
function tokensStartAfter(prefix: string): { runStart: number; tokensStart: number } {
  const row = `${prefix}${RUN}`;
  const runStart = prefix.length - leadingRunCharacters(prefix);
  return { runStart, tokensStart: startAfterEscapeSequence(row, runStart) };
}

/** How many base64 run characters end the prefix, so the run starts that far before RUN. */
function leadingRunCharacters(prefix: string): number {
  const match = /[A-Za-z0-9+/_-]*$/.exec(prefix);
  return match === null ? 0 : match[0].length;
}

describe("startAfterEscapeSequence", () => {
  it.each([
    ["a colour code", "\u001b[32m"],
    ["a colour code with two parameters", "\u001b[1;32m"],
    ["a reset", "\u001b[0m"],
    ["a 256-colour code", "\u001b[38;5;10m"],
    ["a code with no parameters", "\u001b[m"],
    ["a private mode", "\u001b[?25h"],
    ["a code with an intermediate byte", "\u001b[2 q"],
    ["a character set designation", "\u001b(B"],
    ["a two-byte escape", "\u001b7"],
  ])("starts the run's tokens after %s", (_name, sequence) => {
    const { tokensStart } = tokensStartAfter(`text ${sequence}`);

    expect(tokensStart).toBe(`text ${sequence}`.length);
  });

  it("keeps a run that starts after an ordinary character", () => {
    const { runStart, tokensStart } = tokensStartAfter("text ");

    expect(tokensStart).toBe(runStart);
  });

  it("keeps a run at the row's start", () => {
    expect(startAfterEscapeSequence(RUN, 0)).toBe(0);
  });

  it("keeps a run after a sequence that ended before it", () => {
    const { runStart, tokensStart } = tokensStartAfter("\u001b[0m ");

    expect(tokensStart).toBe(runStart);
  });

  it("keeps a run after a bracket with no escape before it", () => {
    const { runStart, tokensStart } = tokensStartAfter("[32m");

    expect(tokensStart).toBe(runStart);
  });

  it("does not look further back than the longest sequence it reads", () => {
    const parameters = "1;".repeat(MAX_ESCAPE_SEQUENCE_LENGTH);

    const { runStart, tokensStart } = tokensStartAfter(`\u001b[${parameters}32m`);

    expect(tokensStart).toBe(runStart);
  });

  it("keeps a run after a control sequence with no final byte", () => {
    const { runStart, tokensStart } = tokensStartAfter("\u001b[1;ÿ;");

    expect(tokensStart).toBe(runStart);
  });

  it("keeps a run after an escape with no final byte", () => {
    const { runStart, tokensStart } = tokensStartAfter("\u001b(ÿ ");

    expect(tokensStart).toBe(runStart);
  });

  it("returns the end of a sequence whose final byte ends the run", () => {
    const row = `\u001b[${"1".repeat(20)}~${RUN}`;

    expect(startAfterEscapeSequence(row, 2)).toBe(23);
  });
});
