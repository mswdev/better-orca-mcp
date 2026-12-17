import { describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import type { BackendResult, BackendRouter, OrcaBackend } from "../../backend/backend.js";
import { OrcaBackendError } from "../../backend/errors.js";
import type { BackendRequest } from "../../backend/request.js";
import type { ClassificationLookup } from "../../catalog/classification.js";
import {
  type OperationAddress,
  type OperationClass,
  parseOperationAddress,
} from "../../catalog/operation.js";
import { createLocalTarget, type Target } from "../../fleet/target.js";
import { type AuditEvent, type AuditSink, isCallEvent } from "../audit-event.js";
import type { ConfirmationOutcome } from "../confirmation.js";
import { AUDIT_UNAVAILABLE_MESSAGE, type PolicyCall } from "../gate.js";
import type { Tier } from "../tier.js";
import { createPolicyConfig } from "./policy-config.js";
import {
  AuditedPolicyGate,
  FLAG_LIKE_POSITIONAL_MESSAGE,
  INVALID_OPERATION_MESSAGE,
  MALFORMED_OPERATION_NAME,
  type PolicyGateOptions,
} from "./policy-gate.js";

const OPERATION = parseOperationAddress("cli:worktree list");
const LOCAL = createLocalTarget();
const CALL_ID = "call-1";
const STARTED_AT = 1_000;
const CLOCK_STEP_MS = 5;

const RESULT: BackendResult = {
  data: { worktrees: [] },
  meta: {
    target: LOCAL.name,
    operation: OPERATION,
    backend: "cli",
    durationMs: 3,
    truncated: false,
  },
};

/** A backend that records its requests and gives one answer. */
class FakeBackend implements OrcaBackend {
  readonly kind = "cli";
  readonly requests: BackendRequest[] = [];

  constructor(private readonly answer: () => Promise<BackendResult>) {}

  call(request: BackendRequest): Promise<BackendResult> {
    this.requests.push(request);
    return this.answer();
  }
}

/** A router that records what it was asked to route. */
class FakeRouter implements BackendRouter {
  readonly routes: { target: Target; operation: OperationAddress }[] = [];

  constructor(private readonly choose: () => Promise<OrcaBackend>) {}

  route(target: Target, operation: OperationAddress): Promise<OrcaBackend> {
    this.routes.push({ target, operation });
    return this.choose();
  }
}

/** An audit sink that keeps events and can refuse one kind of event. */
class RecordingAuditSink implements AuditSink {
  readonly events: AuditEvent[] = [];

  constructor(private readonly refuses?: AuditEvent["kind"]) {}

  async record(event: AuditEvent): Promise<void> {
    if (event.kind === this.refuses) {
      throw new Error("no destination took the record");
    }
    this.events.push(event);
  }
}

/** A clock that moves forward a fixed step each time it is read. */
function steppingClock(): () => number {
  let now = STARTED_AT;
  return () => {
    const time = now;
    now += CLOCK_STEP_MS;
    return time;
  };
}

function lookupAnswering(operationClass: OperationClass | undefined): ClassificationLookup {
  return { lookup: () => operationClass, argumentRule: () => undefined };
}

interface Harness {
  readonly gate: AuditedPolicyGate;
  readonly backend: FakeBackend;
  readonly router: FakeRouter;
  readonly audit: RecordingAuditSink;
}

function buildHarness(
  overrides: Partial<PolicyGateOptions> & { answer?: () => Promise<BackendResult> } = {},
): Harness {
  const backend = new FakeBackend(overrides.answer ?? (async () => RESULT));
  const router =
    (overrides.router as FakeRouter | undefined) ?? new FakeRouter(async () => backend);
  const audit = (overrides.audit as RecordingAuditSink | undefined) ?? new RecordingAuditSink();
  const gate = new AuditedPolicyGate({
    turns: new AnswerTurns(),
    lookup: lookupAnswering("read"),
    config: createPolicyConfig({
      ORCA_MCP_TIER: "full",
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: undefined,
    }),
    clock: steppingClock(),
    createCallId: () => CALL_ID,
    ...overrides,
    router,
    audit,
  });
  return { gate, backend, router, audit };
}

/** One answer run, shared by the calls these tests build. */
const RUN = new AnswerTurns().open();

function buildCall(overrides: Partial<PolicyCall> = {}): PolicyCall {
  return {
    auth: { scheme: "stdio", clientId: "stdio", tier: "full" as Tier },
    mode: "stdio",
    tool: "orca_worktree_list",
    origin: "tool",
    target: LOCAL,
    operation: OPERATION,
    args: { kind: "cli", positionals: [], flags: {} },
    options: { answerRun: RUN },
    ...overrides,
  };
}

const AUDITED_CALL = {
  callId: CALL_ID,
  auth: { scheme: "stdio", clientId: "stdio", tier: "full" },
  tool: "orca_worktree_list",
  origin: "tool",
  target: "local",
  operation: OPERATION,
};

describe("AuditedPolicyGate.execute: an allowed call", () => {
  it("runs the call on the routed backend and returns its result", async () => {
    const { gate, backend, router } = buildHarness();
    const call = buildCall({ options: { timeoutMs: 10, answerRun: RUN } });

    const execution = await gate.execute(call);

    expect(execution).toEqual({
      status: "succeeded",
      decision: { allowed: true, operationClass: "read", confirmedByHuman: false },
      result: RESULT,
      keepRemainder: expect.any(Function),
    });
    expect(router.routes).toEqual([{ target: LOCAL, operation: OPERATION }]);
    expect(backend.requests).toEqual([
      {
        target: LOCAL,
        operation: OPERATION,
        args: call.args,
        options: { timeoutMs: 10, answerRun: RUN },
      },
    ]);
  });

  it("records the decision, then the outcome with the backend's duration", async () => {
    const { gate, audit } = buildHarness();
    const call = buildCall();

    await gate.execute(call);

    expect(audit.events).toEqual([
      {
        kind: "decision",
        time: STARTED_AT,
        call: AUDITED_CALL,
        decision: { allowed: true, operationClass: "read", confirmedByHuman: false },
        args: call.args,
      },
      {
        kind: "outcome",
        time: STARTED_AT + 3 * CLOCK_STEP_MS,
        call: AUDITED_CALL,
        operationClass: "read",
        outcome: "succeeded",
        durationMs: CLOCK_STEP_MS,
      },
    ]);
  });

  it("returns a backend's own error and records its code", async () => {
    const error = new OrcaBackendError({ code: "timeout", target: LOCAL.name });
    const { gate, audit } = buildHarness({ answer: async () => Promise.reject(error) });

    const execution = await gate.execute(buildCall());

    expect(execution).toMatchObject({ status: "failed", decision: { allowed: true }, error });
    expect(audit.events.at(-1)).toMatchObject({
      kind: "outcome",
      outcome: "failed",
      errorCode: "timeout",
    });
  });

  it("turns any other backend failure into a client-safe internal error", async () => {
    const { gate } = buildHarness({
      answer: async () => Promise.reject(new Error("token=fake-secret")),
    });

    const execution = await gate.execute(buildCall());

    expect(execution.status).toBe("failed");
    const error = execution.status === "failed" ? execution.error : undefined;
    expect(error?.toClientError()).toEqual({
      code: "internal",
      message: "An internal error occurred while calling Orca; the call may have taken effect.",
      retryable: false,
      target: "local",
    });
    expect(error?.cause).toBeUndefined();
  });

  it("returns a routing failure as failed", async () => {
    const unavailable = new OrcaBackendError({ code: "backend_unavailable" });
    const router = new FakeRouter(async () => Promise.reject(unavailable));
    const { gate } = buildHarness({ router });

    const execution = await gate.execute(buildCall());

    expect(execution).toMatchObject({ status: "failed", error: unavailable });
  });

  it("keeps the result when its outcome cannot be recorded", async () => {
    const { gate, backend } = buildHarness({ audit: new RecordingAuditSink("outcome") });

    const execution = await gate.execute(buildCall());

    expect(execution.status).toBe("succeeded");
    expect(backend.requests).toHaveLength(1);
  });

  it("uses the system clock and fresh call ids by default", async () => {
    const audit = new RecordingAuditSink();
    const gate = new AuditedPolicyGate({
      turns: new AnswerTurns(),
      lookup: lookupAnswering("read"),
      config: createPolicyConfig({
        ORCA_MCP_TIER: "full",
        ORCA_MCP_TARGETS: undefined,
        ORCA_MCP_DENY: undefined,
      }),
      router: new FakeRouter(async () => new FakeBackend(async () => RESULT)),
      audit,
    });
    const before = Date.now();

    await gate.execute(buildCall());
    await gate.execute(buildCall());

    const [first, , second] = audit.events.filter(isCallEvent);
    expect(first?.time).toBeGreaterThanOrEqual(before);
    expect(first?.call.callId).toMatch(/^[0-9a-f-]{36}$/);
    expect(first?.call.callId).not.toBe(second?.call.callId);
  });
});

describe("AuditedPolicyGate.execute: refusals", () => {
  it("never routes a denied call, and records only the decision", async () => {
    const { gate, router, backend, audit } = buildHarness({ lookup: lookupAnswering("exec") });

    const execution = await gate.execute(
      buildCall({ auth: { scheme: "stdio", clientId: "stdio", tier: "observe" } }),
    );

    expect(execution).toMatchObject({
      status: "denied",
      decision: { allowed: false, reason: "tier" },
    });
    expect(router.routes).toEqual([]);
    expect(backend.requests).toEqual([]);
    expect(audit.events.map((event) => event.kind)).toEqual(["decision"]);
  });

  it("still returns a denial when the decision cannot be recorded", async () => {
    const { gate, router } = buildHarness({
      lookup: lookupAnswering(undefined),
      audit: new RecordingAuditSink("decision"),
      config: createPolicyConfig({
        ORCA_MCP_TIER: "message",
        ORCA_MCP_TARGETS: undefined,
        ORCA_MCP_DENY: undefined,
      }),
    });

    const execution = await gate.execute(buildCall());

    expect(execution).toMatchObject({ status: "denied", decision: { reason: "unclassified" } });
    expect(router.routes).toEqual([]);
  });

  it("refuses to run an allowed call whose decision cannot be recorded", async () => {
    const { gate, router } = buildHarness({ audit: new RecordingAuditSink("decision") });

    const execution = await gate.execute(buildCall());

    expect(execution).toMatchObject({
      status: "failed",
      decision: { allowed: true },
      error: { code: "internal", message: AUDIT_UNAVAILABLE_MESSAGE },
    });
    expect(router.routes).toEqual([]);
  });

  it("refuses arguments of the wrong kind before deciding, and records why", async () => {
    const { gate, router, audit } = buildHarness();

    const execution = await gate.execute(buildCall({ args: { kind: "rpc", params: {} } }));

    expect(execution).toMatchObject({ status: "failed", error: { code: "invalid_arguments" } });
    expect(execution).not.toHaveProperty("decision");
    expect(router.routes).toEqual([]);
    expect(audit.events).toEqual([
      expect.objectContaining({
        kind: "outcome",
        outcome: "failed",
        errorCode: "invalid_arguments",
        durationMs: 0,
      }),
    ]);
  });

  it("refuses a malformed operation address before deciding", async () => {
    const { gate, router } = buildHarness();
    const operation = { surface: "cli", name: "Worktree  list" } as OperationAddress;

    const execution = await gate.execute(buildCall({ operation }));

    expect(execution).toMatchObject({
      status: "failed",
      error: { code: "invalid_arguments", message: INVALID_OPERATION_MESSAGE },
    });
    expect(router.routes).toEqual([]);
  });

  it.each([
    [{ surface: "rpc", name: "git diff --token=x" }, "rpc"],
    [{ surface: "shell", name: "ls" }, "cli"],
  ])("records a malformed address %o by its surface alone", async (operation, surface) => {
    const { gate, audit } = buildHarness();

    await gate.execute(buildCall({ operation: operation as OperationAddress }));

    expect(audit.events).toEqual([
      expect.objectContaining({
        call: expect.objectContaining({ operation: { surface, name: MALFORMED_OPERATION_NAME } }),
      }),
    ]);
  });

  it("refuses positional arguments that turn the operation into a classified one", async () => {
    const lookup: ClassificationLookup = {
      lookup: (address) => (address.name === "auth login" ? "self" : undefined),
      argumentRule: () => undefined,
    };
    const { gate, router, audit } = buildHarness({ lookup });
    const call = buildCall({
      operation: parseOperationAddress("cli:auth"),
      args: { kind: "cli", positionals: ["login"], flags: {} },
    });

    const execution = await gate.execute(call);

    expect(execution).toMatchObject({
      status: "failed",
      error: {
        code: "invalid_arguments",
        message:
          "The positional arguments turn this operation into cli:auth login; call cli:auth login instead.",
      },
    });
    expect(router.routes).toEqual([]);
    expect(audit.events).toEqual([
      expect.objectContaining({ kind: "outcome", errorCode: "invalid_arguments" }),
    ]);
  });

  it("refuses a positional argument Orca would read as a flag", async () => {
    const lookup: ClassificationLookup = {
      lookup: (address) => (address.name === "auth login" ? "self" : undefined),
      argumentRule: () => undefined,
    };
    const { gate, router } = buildHarness({ lookup });
    const call = buildCall({
      operation: parseOperationAddress("cli:auth"),
      args: { kind: "cli", positionals: ["--json", "login"], flags: {} },
    });

    const execution = await gate.execute(call);

    expect(execution).toMatchObject({
      status: "failed",
      error: { code: "invalid_arguments", message: FLAG_LIKE_POSITIONAL_MESSAGE },
    });
    expect(router.routes).toEqual([]);
  });

  it("runs a call whose positional arguments name no other known operation", async () => {
    const lookup: ClassificationLookup = {
      lookup: (address) => (address.name === "agent show" ? "read" : undefined),
      argumentRule: () => undefined,
    };
    const { gate, backend } = buildHarness({ lookup });
    const call = buildCall({
      operation: parseOperationAddress("cli:agent show"),
      args: { kind: "cli", positionals: ["feature-x"], flags: {} },
    });

    const execution = await gate.execute(call);

    expect(execution.status).toBe("succeeded");
    expect(backend.requests).toHaveLength(1);
  });

  it("asks the human before running a destructive call in full-confirm, and records the answer", async () => {
    const answers: ConfirmationOutcome[] = [];
    const { gate, audit, backend } = buildHarness({ lookup: lookupAnswering("destructive") });
    const confirm = async () => {
      answers.push("confirmed");
      return "confirmed" as const;
    };

    const execution = await gate.execute(
      buildCall({ auth: { scheme: "stdio", clientId: "stdio", tier: "full-confirm" }, confirm }),
    );

    expect(answers).toEqual(["confirmed"]);
    expect(execution).toMatchObject({ status: "succeeded", decision: { confirmedByHuman: true } });
    expect(backend.requests).toHaveLength(1);
    expect(audit.events[0]).toMatchObject({
      kind: "decision",
      decision: { confirmedByHuman: true },
    });
  });
});

describe("AuditedPolicyGate.execute: never rejects", () => {
  it("turns an unexpected error while deciding into a failed internal result", async () => {
    const lookup: ClassificationLookup = {
      lookup: () => {
        throw new Error("lookup broke");
      },
      argumentRule: () => undefined,
    };
    const { gate, router, audit } = buildHarness({ lookup });

    const execution = await gate.execute(buildCall());

    expect(execution).toMatchObject({ status: "failed", error: { code: "internal" } });
    expect(execution).not.toHaveProperty("decision");
    expect(router.routes).toEqual([]);
    expect(audit.events).toEqual([
      expect.objectContaining({ kind: "outcome", errorCode: "internal" }),
    ]);
  });

  it("still returns a result for a call without a usable target", async () => {
    const { gate, router } = buildHarness();
    const call = { ...buildCall(), target: undefined } as unknown as PolicyCall;

    const execution = await gate.execute(call);

    expect(execution).toMatchObject({ status: "failed", error: { code: "internal" } });
    expect(router.routes).toEqual([]);
  });

  it("still returns a result when the call cannot even be described", async () => {
    const { gate, audit } = buildHarness({
      createCallId: () => {
        throw new Error("no ids left");
      },
    });

    const execution = await gate.execute(buildCall());

    expect(execution).toMatchObject({ status: "failed", error: { code: "internal" } });
    expect(audit.events).toEqual([]);
  });
});

describe("AuditedPolicyGate.execute: order of steps", () => {
  it("classifies, records the decision, routes, calls, then records the outcome", async () => {
    const steps: string[] = [];
    const backend = new FakeBackend(async () => {
      steps.push("call");
      return RESULT;
    });
    const gate = new AuditedPolicyGate({
      turns: new AnswerTurns(),
      lookup: {
        lookup: () => {
          steps.push("classify");
          return "read";
        },
        argumentRule: () => undefined,
      },
      config: createPolicyConfig({
        ORCA_MCP_TIER: "full",
        ORCA_MCP_TARGETS: undefined,
        ORCA_MCP_DENY: undefined,
      }),
      router: new FakeRouter(async () => {
        steps.push("route");
        return backend;
      }),
      audit: { record: async (event) => void steps.push(`audit:${event.kind}`) },
    });

    await gate.execute(buildCall());

    expect(steps).toEqual(["classify", "audit:decision", "route", "call", "audit:outcome"]);
  });
});

describe("AuditedPolicyGate.authorize", () => {
  /** A request at the message tier, which refuses `write`. */
  function messageTierRequest(args?: PolicyCall["args"]) {
    const { args: _unused, ...request } = buildCall({
      auth: { scheme: "stdio", clientId: "stdio", tier: "message" },
    });
    return args === undefined ? request : { ...request, args };
  }

  it("allows without recording or routing, because the call that follows records itself", async () => {
    const { gate, router, audit } = buildHarness({ lookup: lookupAnswering("write") });

    const decision = await gate.authorize(buildCall());

    expect(decision).toEqual({ allowed: true, operationClass: "write", confirmedByHuman: false });
    expect(router.routes).toEqual([]);
    expect(audit.events).toEqual([]);
  });

  it("records a denial as one decision event, with the arguments given", async () => {
    const { gate, router, audit } = buildHarness({ lookup: lookupAnswering("write") });
    const args = { kind: "cli", positionals: [], flags: { limit: "5" } } as const;

    const decision = await gate.authorize(messageTierRequest(args));

    expect(decision).toMatchObject({ allowed: false, reason: "tier", operationClass: "write" });
    expect(router.routes).toEqual([]);
    expect(audit.events).toEqual([
      {
        kind: "decision",
        time: STARTED_AT,
        call: { ...AUDITED_CALL, auth: { scheme: "stdio", clientId: "stdio", tier: "message" } },
        decision,
        args,
      },
    ]);
  });

  it("records a denial made without arguments with no arguments", async () => {
    const { gate, audit } = buildHarness({ lookup: lookupAnswering("write") });

    await gate.authorize(messageTierRequest());

    expect(audit.events).toHaveLength(1);
    expect(audit.events[0]).not.toHaveProperty("args");
  });

  it("keeps the denial when the audit sink cannot record it", async () => {
    const { gate } = buildHarness({
      lookup: lookupAnswering("write"),
      audit: new RecordingAuditSink("decision"),
    });

    const decision = await gate.authorize(messageTierRequest());

    expect(decision).toMatchObject({ allowed: false, reason: "tier" });
  });
});
