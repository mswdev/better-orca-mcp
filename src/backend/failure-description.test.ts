import { describe, expect, it } from "vitest";
import { OrcaBackendError } from "./errors.js";
import { describeBackendFailure } from "./failure-description.js";

describe("describeBackendFailure", () => {
  it("keeps a backend error's code and client-safe message", () => {
    const error = new OrcaBackendError({ code: "timeout", message: "Too slow." });

    expect(describeBackendFailure(error)).toEqual({ code: "timeout", message: "Too slow." });
  });

  it("hides any other error's message", () => {
    const error = new Error("fake-secret in a message");

    expect(describeBackendFailure(error)).toEqual({
      code: "internal",
      message: "An internal error occurred while calling Orca.",
    });
  });
});
