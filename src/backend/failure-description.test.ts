import { describe, expect, it } from "vitest";
import { DEFAULT_ORCA_BACKEND_ERROR_MESSAGES, OrcaBackendError } from "./errors.js";
import { describeBackendFailure } from "./failure-description.js";

describe("describeBackendFailure", () => {
  it("keeps a backend error's code and client-safe message", () => {
    const error = new OrcaBackendError({ code: "timeout", message: "Too slow." });

    expect(describeBackendFailure(error)).toEqual({ code: "timeout", message: "Too slow." });
  });

  it("keeps Orca's own explanation apart from the server's words", () => {
    const error = new OrcaBackendError({ code: "orca_error", orcaMessage: "no such branch" });

    expect(describeBackendFailure(error)).toEqual({
      code: "orca_error",
      message: DEFAULT_ORCA_BACKEND_ERROR_MESSAGES.orca_error,
      untrustedMessage: "no such branch",
    });
  });

  it("carries Orca's code, which the health check reads", () => {
    const error = new OrcaBackendError({
      code: "internal",
      message: "Dropped.",
      orcaCode: "reply_too_large",
    });

    expect(describeBackendFailure(error)).toEqual({
      code: "internal",
      message: "Dropped.",
      orcaCode: "reply_too_large",
    });
  });

  it("hides any other error's message", () => {
    const error = new Error("fake-secret in a message");

    expect(describeBackendFailure(error)).toEqual({
      code: "internal",
      message: DEFAULT_ORCA_BACKEND_ERROR_MESSAGES.internal,
    });
  });
});
