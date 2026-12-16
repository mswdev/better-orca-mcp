import { afterEach, describe, expect, it } from "vitest";
import { parseTargetName } from "../../../fleet/target.js";
import { clearSecretValues, REDACTED, registerSecretValues } from "../../../redaction.js";
import {
  ANSWER_TEXT_LIMITS,
  ANSWER_TOO_LARGE_MESSAGE,
  MAX_ANSWER_BYTES,
  REPLY_TOO_LARGE_CODE,
} from "../../_shared/answer-limits.js";
import { type AnswerRun, AnswerTurns } from "../../_shared/answer-turns.js";
import { OutputPageStore } from "../../_shared/output-pages.js";
import { type CallInProgress, CallResults } from "./call-results.js";

const FAKE_SECRET = "fake-secret-in-a-result";
const OWNER = {
  target: parseTargetName("harness"),
  operation: { surface: "rpc" as const, name: "files.list" },
};

/** A call with an output limit, read in a run of its own. */
function call(limitBytes: number): CallInProgress & { readonly run: AnswerRun } {
  return { owner: OWNER, limitBytes, startedAt: performance.now(), run: new AnswerTurns().open() };
}

afterEach(() => clearSecretValues());

describe("CallResults", () => {
  it("returns a result that fits whole, redacted at the content level, with native meta", async () => {
    registerSecretValues([FAKE_SECRET]);
    const results = new CallResults(new OutputPageStore());

    const result = await results.result(
      { cursor: "abc", note: FAKE_SECRET },
      call(1_000),
      "runtime-a",
    );

    expect(result.data).toEqual({ cursor: "abc", note: REDACTED });
    expect(result.meta).toMatchObject({
      target: "harness",
      operation: OWNER.operation,
      backend: "native",
      truncated: false,
      runtimeId: "runtime-a",
    });
    expect(result.meta.durationMs).toBeGreaterThanOrEqual(0);
    expect(result.meta.nextCursor).toBeUndefined();
  });

  it("returns an empty result whole", async () => {
    const result = await new CallResults(new OutputPageStore()).result(
      undefined,
      call(4),
      "runtime-a",
    );

    expect(result.data).toBeUndefined();
    expect(result.meta.truncated).toBe(false);
  });

  it("pages a long result and serves the rest from the page store, without Orca", async () => {
    const results = new CallResults(new OutputPageStore());
    const value = { items: Array.from({ length: 20 }, (_, index) => `item-${index}`) };
    const text = JSON.stringify(value);

    const first = await results.result(value, call(64), "runtime-a");
    const pages = [first.data as string];
    let cursor = first.meta.nextCursor;
    while (cursor !== undefined) {
      const next = results.storedPage(cursor, call(64));
      pages.push(next.data as string);
      expect(next.meta.runtimeId).toBeUndefined();
      cursor = next.meta.nextCursor;
    }

    expect(first.meta).toMatchObject({ truncated: true, runtimeId: "runtime-a" });
    expect(pages.join("")).toBe(text);
  });

  it("refuses an unknown cursor", async () => {
    const results = new CallResults(new OutputPageStore());

    expect(() => results.storedPage("no-such-cursor", call(64))).toThrow(
      expect.objectContaining({ code: "invalid_arguments", target: "harness" }),
    );
  });
});

/** The line breaks an answer may hold, as one string, which counts as no token. */
const LINE_BREAK_BUDGET = ANSWER_TEXT_LIMITS.maxTokensWithLineBreaks;

/** A web address whose token the content level replaces with a longer marker. */
const LINK_WITH_TOKEN = "http://a?token=x ";

describe("CallResults with an answer too large to read", () => {
  const tooLarge = expect.objectContaining({
    code: "internal",
    orcaCode: REPLY_TOO_LARGE_CODE,
    message: ANSWER_TOO_LARGE_MESSAGE,
  });

  it.each([
    ["is over the byte limit", { text: "x".repeat(MAX_ANSWER_BYTES) }],
    ["has more line breaks than the budget", "\n".repeat(LINE_BREAK_BUDGET + 1)],
    [
      "has more values than the budget",
      Array.from({ length: ANSWER_TEXT_LIMITS.maxTokens + 2 }, () => 0),
    ],
  ])("refuses one that %s, before redacting it", async (_label, value) => {
    const results = new CallResults(new OutputPageStore());

    await expect(results.result(value, call(MAX_ANSWER_BYTES), "runtime-a")).rejects.toThrow(
      tooLarge,
    );
  });

  it("refuses one that redaction lengthens past the byte limit", async () => {
    const links = LINK_WITH_TOKEN.repeat(Math.floor(MAX_ANSWER_BYTES / LINK_WITH_TOKEN.length) - 1);
    const results = new CallResults(new OutputPageStore());

    await expect(results.result(links, call(MAX_ANSWER_BYTES), "runtime-a")).rejects.toThrow(
      tooLarge,
    );
  });
});
