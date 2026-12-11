import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { pipedInput } from "../test-support/operator-fakes.js";
import {
  MAX_PAIRING_CODE_BYTES,
  PairingCodeInputError,
  type PairingCodeSource,
  readPairingCode,
} from "./pairing-code-input.js";

const FAKE_CODE = "orca://pair?code=fake-code-for-tests";

/** The message a refused input fails with. */
async function refusalOf(source: PairingCodeSource): Promise<string> {
  const error = await readPairingCode(source).catch((caught: unknown) => caught);
  if (!(error instanceof PairingCodeInputError)) {
    throw new Error("expected a PairingCodeInputError");
  }
  return error.message;
}

describe("readPairingCode", () => {
  it("reads a piped code and trims the trailing newline", async () => {
    expect(await readPairingCode(pipedInput(`${FAKE_CODE}\n`))).toBe(FAKE_CODE);
  });

  it("reads a code split across chunks, as text or bytes", async () => {
    const source = Readable.from(["orca://pair?", Buffer.from("code=fake")]);

    expect(await readPairingCode(source)).toBe("orca://pair?code=fake");
  });

  it("refuses a terminal, where typing the code would echo it", async () => {
    const terminal = Object.assign(pipedInput(FAKE_CODE), { isTTY: true });

    expect(await refusalOf(terminal)).toMatch(/Pipe the pairing code/);
  });

  it("refuses empty input", async () => {
    expect(await refusalOf(pipedInput("  \n"))).toMatch(/No pairing code/);
  });

  it.each(["two words", "line1\nline2", "tab\there", "bell\u0007"])(
    "refuses %j, which is not one token, without quoting it",
    async (text) => {
      const message = await refusalOf(pipedInput(text));

      expect(message).toMatch(/single line/);
      expect(message).not.toContain(text.trim());
    },
  );

  it("refuses input longer than the limit", async () => {
    const source = pipedInput("x".repeat(MAX_PAIRING_CODE_BYTES + 1));

    expect(await refusalOf(source)).toMatch(/too long/);
  });
});
