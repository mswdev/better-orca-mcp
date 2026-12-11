import { afterEach, describe, expect, it } from "vitest";
import { parseTargetName } from "../../../fleet/target.js";
import { clearSecretValues, REDACTED, registerSecretValues } from "../../../redaction.js";
import { OutputPageStore } from "../../_shared/output-pages.js";
import { type CallInProgress, CallResults } from "./call-results.js";

const FAKE_SECRET = "fake-secret-in-a-result";
const OWNER = {
  target: parseTargetName("harness"),
  operation: { surface: "rpc" as const, name: "files.list" },
};

/** A call with an output limit. */
function call(limitBytes: number): CallInProgress {
  return { owner: OWNER, limitBytes, startedAt: performance.now() };
}

afterEach(() => clearSecretValues());

describe("CallResults", () => {
  it("returns a result that fits whole, redacted at the content level, with native meta", () => {
    registerSecretValues([FAKE_SECRET]);
    const results = new CallResults(new OutputPageStore());

    const result = results.result({ cursor: "abc", note: FAKE_SECRET }, call(1_000), "runtime-a");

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

  it("returns an empty result whole", () => {
    const result = new CallResults(new OutputPageStore()).result(undefined, call(4), "runtime-a");

    expect(result.data).toBeUndefined();
    expect(result.meta.truncated).toBe(false);
  });

  it("pages a long result and serves the rest from the page store, without Orca", () => {
    const results = new CallResults(new OutputPageStore());
    const value = { items: Array.from({ length: 20 }, (_, index) => `item-${index}`) };
    const text = JSON.stringify(value);

    const first = results.result(value, call(64), "runtime-a");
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

  it("refuses an unknown cursor", () => {
    const results = new CallResults(new OutputPageStore());

    expect(() => results.storedPage("no-such-cursor", call(64))).toThrow(
      expect.objectContaining({ code: "invalid_arguments", target: "harness" }),
    );
  });
});
