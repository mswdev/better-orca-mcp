import { describe, expect, it } from "vitest";
import { parseTargetName } from "../fleet/target.js";
import {
  DEFAULT_ORCA_BACKEND_ERROR_MESSAGES,
  isOrcaBackendError,
  ORCA_BACKEND_ERROR_CODES,
  OrcaBackendError,
} from "./errors.js";

const OPERATION = { surface: "cli", name: "worktree list" } as const;

describe("ORCA_BACKEND_ERROR_CODES", () => {
  it("includes every code the contract names", () => {
    expect(ORCA_BACKEND_ERROR_CODES).toEqual(
      expect.arrayContaining([
        "target_unreachable",
        "target_unauthenticated",
        "timeout",
        "cancelled",
        "not_supported",
        "incompatible_protocol",
        "invalid_arguments",
        "target_selection_rejected",
        "backend_unavailable",
        "orca_error",
        "internal",
      ]),
    );
  });

  it("has a client-safe default message for every code", () => {
    for (const code of ORCA_BACKEND_ERROR_CODES) {
      expect(DEFAULT_ORCA_BACKEND_ERROR_MESSAGES[code].length).toBeGreaterThan(0);
    }
  });
});

describe("DEFAULT_ORCA_BACKEND_ERROR_MESSAGES", () => {
  /** What each code's words may say about the call's effect: only what the backend knows. */
  const EFFECT_CLAIMS: Readonly<Record<(typeof ORCA_BACKEND_ERROR_CODES)[number], string>> = {
    timeout: "may have",
    cancelled: "may have",
    target_unreachable: "may have",
    internal: "may have",
    target_selection_rejected: "did not run",
    backend_unavailable: "did not run",
    orca_error: "none",
    invalid_arguments: "none",
    not_supported: "none",
    target_unauthenticated: "none",
    incompatible_protocol: "none",
  };

  it.each(ORCA_BACKEND_ERROR_CODES)("words %s with only the effect the backend knows", (code) => {
    const words = DEFAULT_ORCA_BACKEND_ERROR_MESSAGES[code];
    const claim = EFFECT_CLAIMS[code];

    expect(words.includes("may have taken effect")).toBe(claim === "may have");
    expect(words.includes("did not run")).toBe(claim === "did not run");
  });
});

describe("OrcaBackendError", () => {
  it("uses the code's default message and retryability", () => {
    const error = new OrcaBackendError({ code: "timeout" });

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("OrcaBackendError");
    expect(error.message).toBe(DEFAULT_ORCA_BACKEND_ERROR_MESSAGES.timeout);
    expect(error.retryable).toBe(true);
  });

  it.each([
    ["target_unreachable", true],
    ["timeout", true],
    ["orca_error", false],
    ["target_selection_rejected", false],
  ] as const)("defaults retryable for %s to %s", (code, retryable) => {
    expect(new OrcaBackendError({ code }).retryable).toBe(retryable);
  });

  it("keeps an explicit message, details and retryability", () => {
    const error = new OrcaBackendError({
      code: "orca_error",
      message: "Worktree not found.",
      target: parseTargetName("laptop"),
      operation: OPERATION,
      orcaCode: "selector_not_found",
      retryable: true,
      cause: new Error("redacted detail"),
    });

    expect(error.message).toBe("Worktree not found.");
    expect(error.orcaCode).toBe("selector_not_found");
    expect(error.retryable).toBe(true);
    expect(error.cause).toBeInstanceOf(Error);
  });
});

describe("toClientError", () => {
  it("returns the client-safe fields without the cause", () => {
    const error = new OrcaBackendError({
      code: "orca_error",
      target: parseTargetName("laptop"),
      operation: OPERATION,
      orcaCode: "selector_not_found",
      cause: new Error("server-side detail"),
    });

    expect(error.toClientError()).toEqual({
      code: "orca_error",
      message: DEFAULT_ORCA_BACKEND_ERROR_MESSAGES.orca_error,
      target: "laptop",
      operation: OPERATION,
      orcaCode: "selector_not_found",
      retryable: false,
    });
  });

  it("carries Orca's error data, so a caller can retry safely", () => {
    const orcaData = { effectsApplied: false, requestSent: true, nextSteps: ["retry"] };
    const error = new OrcaBackendError({ code: "orca_error", orcaCode: "busy", orcaData });

    expect(error.orcaData).toEqual(orcaData);
    expect(error.toClientError()).toEqual({
      code: "orca_error",
      message: DEFAULT_ORCA_BACKEND_ERROR_MESSAGES.orca_error,
      orcaCode: "busy",
      orcaData,
      retryable: false,
    });
  });

  it("accepts only JSON values as Orca's error data", () => {
    // @ts-expect-error: a function is not JSON.
    const withFunction = new OrcaBackendError({ code: "orca_error", orcaData: { retry: () => 1 } });

    expect(withFunction.toClientError().orcaData).toBeDefined();
  });

  it("omits unset optional fields", () => {
    expect(new OrcaBackendError({ code: "internal" }).toClientError()).toEqual({
      code: "internal",
      message: DEFAULT_ORCA_BACKEND_ERROR_MESSAGES.internal,
      retryable: false,
    });
  });
});

describe("isOrcaBackendError", () => {
  it("recognises backend errors only", () => {
    expect(isOrcaBackendError(new OrcaBackendError({ code: "cancelled" }))).toBe(true);
    expect(isOrcaBackendError(new Error("other"))).toBe(false);
    expect(isOrcaBackendError("timeout")).toBe(false);
  });
});
