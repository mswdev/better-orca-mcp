import { parseOperationAddress } from "../../catalog/operation.js";
import { parseTargetName } from "../../fleet/target.js";
import { assertUsableLimits, MAX_TIMEOUT_MS, MIN_PAGE_BYTES } from "./call-limits.js";
import type { CallContext } from "./error-shaping.js";

const context: CallContext = {
  target: parseTargetName("harness"),
  operation: parseOperationAddress("rpc:status.get"),
};

describe("assertUsableLimits", () => {
  it("accepts no options, and limits at their bounds", () => {
    expect(() => assertUsableLimits(undefined, context)).not.toThrow();
    expect(() =>
      assertUsableLimits({ outputLimitBytes: MIN_PAGE_BYTES, timeoutMs: MAX_TIMEOUT_MS }, context),
    ).not.toThrow();
  });

  it.each([MIN_PAGE_BYTES - 1, 4.5, Number.NaN])(
    "refuses outputLimitBytes %s",
    (outputLimitBytes) => {
      expect(() => assertUsableLimits({ outputLimitBytes }, context)).toThrow(
        expect.objectContaining({ code: "invalid_arguments", target: "harness" }),
      );
    },
  );

  it.each([0, 1.5, MAX_TIMEOUT_MS + 1])("refuses timeoutMs %s", (timeoutMs) => {
    expect(() => assertUsableLimits({ timeoutMs }, context)).toThrow(
      /timeoutMs must be a positive whole number/,
    );
  });
});
