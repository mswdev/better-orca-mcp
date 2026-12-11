import { parseOperationAddress } from "../../catalog/operation.js";
import { parseTargetName } from "../../fleet/target.js";
import { clearSecretValues, REDACTED, registerSecretValues } from "../../redaction.js";
import { OrcaBackendError } from "../errors.js";
import {
  boundedOrcaData,
  type CallContext,
  callError,
  clientSafeMessage,
  MAX_ORCA_DATA_BYTES,
  MAX_ORCA_MESSAGE_LENGTH,
} from "./error-shaping.js";

const context: CallContext = {
  target: parseTargetName("harness"),
  operation: parseOperationAddress("rpc:status.get"),
};
const FAKE_SECRET = "fake-secret-value-for-tests";

afterEach(() => {
  clearSecretValues();
});

describe("callError", () => {
  it("carries the call's target and operation and the code's default message", () => {
    const error = callError(context, "timeout");

    expect(error).toBeInstanceOf(OrcaBackendError);
    expect(error).toMatchObject({
      code: "timeout",
      target: "harness",
      operation: context.operation,
    });
    expect(error.message).toBe("The call to Orca did not finish in time.");
  });

  it("uses a given message", () => {
    expect(callError(context, "invalid_arguments", "Bad limit.").message).toBe("Bad limit.");
  });
});

describe("clientSafeMessage", () => {
  it("is undefined for a missing or blank message", () => {
    expect(clientSafeMessage(undefined)).toBeUndefined();
    expect(clientSafeMessage("  ")).toBeUndefined();
  });

  it("redacts registered secrets and cuts long messages", () => {
    registerSecretValues([FAKE_SECRET]);

    expect(clientSafeMessage(`refused ${FAKE_SECRET}`)).toBe(`refused ${REDACTED}`);
    expect(clientSafeMessage("x".repeat(MAX_ORCA_MESSAGE_LENGTH + 1))).toHaveLength(
      MAX_ORCA_MESSAGE_LENGTH,
    );
  });
});

describe("boundedOrcaData", () => {
  it("is undefined when Orca sent no data", () => {
    expect(boundedOrcaData(undefined)).toBeUndefined();
  });

  it("drops other pairings and CLI next steps, and redacts secrets", () => {
    registerSecretValues([FAKE_SECRET]);
    const data = { knownEnvironments: ["a"], nextSteps: ["orca x"], note: FAKE_SECRET };

    expect(boundedOrcaData(data)).toEqual({ note: REDACTED });
  });

  it("passes data that is not an object through", () => {
    expect(boundedOrcaData(["one", 2])).toEqual(["one", 2]);
  });

  it("keeps only the retry-safety scalars of oversized data", () => {
    const data = {
      requestSent: false,
      effectsApplied: { nested: true },
      orchestrationRequestId: "req-1",
      padding: "x".repeat(MAX_ORCA_DATA_BYTES),
    };

    expect(boundedOrcaData(data)).toEqual({
      requestSent: false,
      orchestrationRequestId: "req-1",
      truncated: true,
    });
  });

  it("marks oversized data that is not an object as truncated", () => {
    expect(boundedOrcaData(["x".repeat(MAX_ORCA_DATA_BYTES)])).toEqual({ truncated: true });
  });
});
