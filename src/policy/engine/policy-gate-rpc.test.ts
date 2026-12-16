import { describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import { DEFAULT_ORCA_BACKEND_ERROR_MESSAGES, OrcaBackendError } from "../../backend/errors.js";
import { createOrcaAccess } from "../../backend/orca-access.js";
import type { RpcArgs } from "../../backend/request.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { parseOperationAddress } from "../../catalog/operation.js";
import { loadEnv } from "../../config/env.js";
import { createLocalTarget } from "../../fleet/target.js";
import { FakeBackend } from "../../test-support/gate/gate-fakes.js";
import type { AuditEvent, AuditSink } from "../audit-event.js";
import type { PolicyCall, PolicyDenialReason } from "../gate.js";
import { TIERS, type Tier, type TransportMode } from "../tier.js";
import { createPolicyConfig } from "./policy-config.js";
import { AuditedPolicyGate, createServerGate, RPC_VALUE_NOT_RECORDED } from "./policy-gate.js";

/** A secret value the gate must remove from this call's output, and only this call's. */
const SENTINEL = "sentinel-secret-5b1e";

/** An audit sink that keeps every event. */
class RecordingAuditSink implements AuditSink {
  readonly events: AuditEvent[] = [];

  async record(event: AuditEvent): Promise<void> {
    this.events.push(event);
  }
}

/** A gate over the checked-in classification, with a fake backend and a recording audit sink. */
function buildGate(answer: () => unknown = () => ({ ok: true }), deny?: readonly string[]) {
  const backend = new FakeBackend(answer);
  const audit = new RecordingAuditSink();
  const gate = new AuditedPolicyGate({
    turns: new AnswerTurns(),
    lookup: getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: "full",
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: deny === undefined ? undefined : [...deny],
    }),
    router: backend,
    audit,
  });
  return { gate, backend, audit };
}

/** What a gate is built from besides its lookup: the full tier, the backend and an audit sink. */
function gateDependencies(backend: FakeBackend) {
  return {
    config: createPolicyConfig({
      ORCA_MCP_TIER: "full",
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: undefined,
    }),
    router: backend,
    audit: new RecordingAuditSink(),
  };
}

/** One `rpc:` call. */
function rpcCall(
  method: string,
  params: RpcArgs["params"],
  context: { tier?: Tier; mode?: TransportMode } = {},
): PolicyCall {
  return {
    auth: { scheme: "stdio", clientId: "stdio", tier: context.tier ?? "full" },
    mode: context.mode ?? "stdio",
    tool: "orca_run_write",
    origin: "tool",
    target: createLocalTarget(),
    operation: parseOperationAddress(`rpc:${method}`),
    args: { kind: "rpc", params },
    options: { answerRun: new AnswerTurns().open() },
  };
}

/** One refusal, with the call that meets it. */
interface Refusal {
  readonly name: string;
  readonly call: PolicyCall;
  readonly reason: PolicyDenialReason;
  readonly deny?: readonly string[];
}

/** Every refusal the gate makes for an `rpc:` call. */
const MODES: readonly TransportMode[] = ["stdio", "http"];

const REFUSALS: readonly Refusal[] = [
  {
    name: "a method the catalog lacks, over HTTP",
    call: rpcCall("no.such", {}, { mode: "http" }),
    reason: "uncatalogued_over_http",
  },
  {
    name: "a streaming method",
    call: rpcCall("terminal.subscribe", {}),
    reason: "streaming_method",
  },
  {
    name: "a method refused outright",
    call: rpcCall("plugins.panelAction", {}),
    reason: "arguments_refused",
  },
  {
    name: "an undeclared parameter",
    call: rpcCall("git.diff", { path: "a" }),
    reason: "arguments_refused",
  },
  {
    name: "a claimed caller",
    call: rpcCall("orchestration.ask", { from: SENTINEL }),
    reason: "arguments_refused",
  },
  {
    name: "another runtime as host",
    call: rpcCall("worktree.rm", { worktree: "w", hostId: "runtime:e" }),
    reason: "arguments_refused",
  },
  {
    name: "a paired server",
    call: rpcCall("orchestration.send", { subject: "s", on: "srv" }),
    reason: "arguments_refused",
  },
  {
    name: "the bot chat a connector call acts as",
    call: rpcCall("connector.act", { sessionId: SENTINEL, verb: "capabilities" }),
    reason: "arguments_refused",
  },
  {
    name: "a paired server, nested in a list",
    call: rpcCall("bots.groups.create", { remoteBots: [{ environmentId: SENTINEL }] }),
    reason: "arguments_refused",
  },
  ...TIERS.flatMap((tier) =>
    MODES.map((mode) => ({
      name: `a method that ends a subscription, at ${tier} over ${mode}`,
      call: rpcCall("files.unwatch", { subscriptionId: "s-1" }, { tier, mode }),
      reason: "subscription_method" as const,
    })),
  ),
  {
    name: "a write at the observe tier",
    call: rpcCall("worktree.set", { worktree: "w" }, { tier: "observe" }),
    reason: "tier",
  },
  {
    name: "an operator rpc: pattern",
    call: rpcCall("git.diff", { worktree: "w" }),
    reason: "denied_by_pattern",
    deny: ["rpc:git.*"],
  },
];

describe("AuditedPolicyGate: rpc: refusals", () => {
  it.each(REFUSALS)(
    "refuses $name, calls no backend and records one decision",
    async ({ call, reason, deny }) => {
      const { gate, backend, audit } = buildGate(undefined, deny);

      const execution = await gate.execute(call);

      expect(execution).toMatchObject({ status: "denied", decision: { allowed: false, reason } });
      expect(backend.requests).toEqual([]);
      expect(audit.events.map((event) => event.kind)).toEqual(["decision"]);
    },
  );
});

describe("AuditedPolicyGate: rpc: a method's class, as the gate's lookup gives it", () => {
  it("decides whether a nested parameter named for another machine is refused", async () => {
    const real = getClassificationLookup();
    const backend = new FakeBackend(() => ({ ok: true }));
    const gateClassing = (operationClass: "read" | undefined) =>
      new AuditedPolicyGate({
        turns: new AnswerTurns(),
        ...gateDependencies(backend),
        lookup: {
          lookup: (address) =>
            address.name === "automation.list" ? operationClass : real.lookup(address),
          argumentRule: (address) => real.argumentRule(address),
        },
      });
    const call = rpcCall("automation.list", { selector: { targetId: "t" } });

    const unclassified = await gateClassing(undefined).execute(call);
    const classified = await gateClassing("read").execute(call);

    expect(unclassified).toMatchObject({ status: "denied" });
    expect(classified).toMatchObject({ status: "succeeded" });
  });
});

describe("AuditedPolicyGate: rpc: audit records", () => {
  it("records the method and its parameter names, never a value", async () => {
    const { gate, audit } = buildGate();

    await gate.execute(rpcCall("git.diff", { worktree: "id:w", filePath: SENTINEL }));

    expect(audit.events[0]).toMatchObject({
      kind: "decision",
      call: { operation: { surface: "rpc", name: "git.diff" } },
      args: {
        kind: "rpc",
        params: { worktree: RPC_VALUE_NOT_RECORDED, filePath: RPC_VALUE_NOT_RECORDED },
      },
    });
    expect(JSON.stringify(audit.events)).not.toContain(SENTINEL);
  });
});

describe("AuditedPolicyGate: credentials a method's answer holds under ordinary keys", () => {
  /** A Slack download and an upload slot, as `connector.act` answers them. */
  const connectorAnswer = () => ({
    ok: true,
    result: {
      download: {
        id: "F1",
        name: "notes.txt",
        url: `https://files.example.com/${SENTINEL}`,
        ticket: SENTINEL,
      },
      upload: { url: `https://uploads.example.com/slot?sig=${SENTINEL}` },
      target: { ref: "slack:T1:C1" },
    },
  });

  it("are removed from that method's answer, and nothing else is", async () => {
    const { gate } = buildGate(connectorAnswer);

    const execution = await gate.execute(
      rpcCall("connector.act", { verb: "read", ref: "slack:T1:C1" }),
    );

    expect(execution).toMatchObject({ status: "succeeded" });
    expect(JSON.stringify(execution)).not.toContain(SENTINEL);
    const data = execution.status === "succeeded" ? execution.result.data : undefined;
    expect(data).toEqual({
      ok: true,
      result: {
        download: { id: "F1", name: "notes.txt", url: "[redacted]", ticket: "[redacted]" },
        upload: { url: "[redacted]" },
        target: { ref: "slack:T1:C1" },
      },
    });
  });

  it("stay in another method's answer, where the same keys are ordinary data", async () => {
    const { gate } = buildGate(connectorAnswer);

    const execution = await gate.execute(rpcCall("git.diff", { worktree: "id:w" }));

    expect(execution).toMatchObject({ status: "succeeded", result: { data: connectorAnswer() } });
  });
});

describe("AuditedPolicyGate: a call's secret parameters", () => {
  const secretCall = rpcCall("browser.setCredentials", { user: "u", pass: SENTINEL });

  it("are removed from that call's answer", async () => {
    const { gate } = buildGate(() => ({ echoed: `pass=${SENTINEL}`, [SENTINEL]: 1 }));

    const execution = await gate.execute(secretCall);

    expect(execution.status).toBe("succeeded");
    expect(JSON.stringify(execution)).not.toContain(SENTINEL);
  });

  it("are removed from that call's error message and Orca's error data", async () => {
    const { gate } = buildGate(() => {
      throw new OrcaBackendError({
        code: "orca_error",
        message: `bad ${SENTINEL}`,
        orcaData: { note: SENTINEL },
      });
    });

    const execution = await gate.execute(secretCall);

    expect(execution.status).toBe("failed");
    const error = execution.status === "failed" ? execution.error : undefined;
    expect(error).toMatchObject({
      code: "orca_error",
      message: "bad [redacted]",
      orcaData: { note: "[redacted]" },
    });
  });

  it("are removed from Orca's own message, which stays under untrusted alone", async () => {
    const { gate } = buildGate(() => {
      throw new OrcaBackendError({ code: "orca_error", orcaMessage: `bad ${SENTINEL}` });
    });

    const execution = await gate.execute(secretCall);

    const error = execution.status === "failed" ? execution.error : undefined;
    expect(error?.toClientError()).toMatchObject({
      message: DEFAULT_ORCA_BACKEND_ERROR_MESSAGES.orca_error,
      untrusted: { message: "bad [redacted]" },
    });
    expect(JSON.stringify(error?.toClientError())).not.toContain(SENTINEL);
    expect(JSON.stringify(execution)).not.toContain(SENTINEL);
  });

  it("drop a field the error gains later until the gate copies it on purpose", async () => {
    const { gate } = buildGate(() => {
      const error = new OrcaBackendError({ code: "orca_error" });
      throw Object.assign(error, { laterField: `bad ${SENTINEL}` });
    });

    const execution = await gate.execute(secretCall);

    const error = execution.status === "failed" ? execution.error : undefined;
    expect(error).toBeInstanceOf(OrcaBackendError);
    expect(error).not.toHaveProperty("laterField");
    expect(JSON.stringify(Object.entries(error ?? {}))).not.toContain(SENTINEL);
  });

  it("leave another caller's output untouched", async () => {
    const { gate } = buildGate(() => ({ text: SENTINEL }));
    await gate.execute(secretCall);

    const other = await gate.execute(rpcCall("git.diff", { worktree: "id:w" }));

    expect(other).toMatchObject({ status: "succeeded", result: { data: { text: SENTINEL } } });
  });

  it("are removed from an error that carries no Orca data", async () => {
    const { gate } = buildGate(() => {
      throw new OrcaBackendError({ code: "orca_error", message: `bad ${SENTINEL}` });
    });

    const execution = await gate.execute(secretCall);

    const error = execution.status === "failed" ? execution.error : undefined;
    expect(error?.message).toBe("bad [redacted]");
    expect(error?.orcaData).toBeUndefined();
  });

  it.each([
    ["keep", true],
    ["do not add", undefined],
  ] as const)(
    "%s the backend's own flag of a call it never started, recorded nowhere",
    async (_label, flag) => {
      const { gate, audit } = buildGate(() => {
        throw new OrcaBackendError({
          code: "timeout",
          message: `not sent ${SENTINEL}`,
          orcaData: { effectsApplied: false, requestSent: false },
          ...(flag === undefined ? {} : { serverNeverStarted: flag }),
        });
      });

      const execution = await gate.execute(secretCall);

      const error = execution.status === "failed" ? execution.error : undefined;
      expect(error).toMatchObject({ code: "timeout", message: "not sent [redacted]" });
      expect(error?.serverNeverStarted).toBe(flag);
      expect(JSON.stringify(error?.toClientError())).not.toMatch(/serverNeverStarted/);
      expect(JSON.stringify(audit.events)).not.toMatch(/serverNeverStarted|sentinel/);
    },
  );

  it("keep an error without secrets as it was", async () => {
    const original = new OrcaBackendError({ code: "timeout" });
    const { gate } = buildGate(() => {
      throw original;
    });

    const execution = await gate.execute(rpcCall("git.diff", { worktree: "id:w" }));

    expect(execution.status === "failed" ? execution.error : undefined).toBe(original);
  });
});

/** A secret value that its written forms change: it holds a space and a slash. */
const SPACED_SENTINEL = "sentinel secret/5b1e";

/** Where a row break cuts {@link SPACED_SENTINEL}. */
const CUT_AT = 8;

describe("AuditedPolicyGate: a call's secret parameters in another shape (a named hole, pinned)", () => {
  const secretCall = rpcCall("browser.setCredentials", { user: "u", pass: SPACED_SENTINEL });
  const [front, back] = [SPACED_SENTINEL.slice(0, CUT_AT), SPACED_SENTINEL.slice(CUT_AT)];

  it.each([
    ["cut by a line feed", { text: `${front}\n${back}` }],
    ["cut across two strings of a list", { lines: [front, back] }],
    ["percent-encoded", { text: encodeURIComponent(SPACED_SENTINEL) }],
    ["as base64", { text: Buffer.from(SPACED_SENTINEL).toString("base64") }],
  ])("stay in that call's answer %s: only the exact value is removed", async (_name, answer) => {
    const { gate } = buildGate(() => answer);

    const execution = await gate.execute(secretCall);

    expect(execution).toMatchObject({ status: "succeeded", result: { data: answer } });
  });
});

describe("AuditedPolicyGate: the walk for a call's secret parameters", () => {
  const secretCall = rpcCall("browser.setCredentials", { user: "u", pass: SENTINEL });

  it("is a step of its own in the call's run", async () => {
    const { gate } = buildGate(() => ({ echoed: SENTINEL }));
    const steps: string[] = [];
    gate.turns.watch((record) => record.kind === "grant" && steps.push(record.step));
    const answerRun = gate.turns.open();

    const execution = await gate.execute({ ...secretCall, options: { answerRun } });

    expect(execution.status).toBe("succeeded");
    expect(steps).toEqual(["call-secrets"]);
  });

  it("takes no turn for a call that sends no secret", async () => {
    const { gate } = buildGate();
    const steps: string[] = [];
    gate.turns.watch((record) => record.kind === "grant" && steps.push(record.step));
    const answerRun = gate.turns.open();

    await gate.execute({
      ...rpcCall("browser.setCredentials", { user: "u" }),
      options: { answerRun },
    });

    expect(steps).toEqual([]);
  });

  it("fails, audited, with the call's cancellation when cancelled before its turn", async () => {
    const controller = new AbortController();
    const { gate, audit } = buildGate(() => {
      controller.abort();
      return { echoed: SENTINEL };
    });
    const answerRun = gate.turns.open(controller.signal);
    answerRun.bind({ operation: secretCall.operation });

    const execution = await gate.execute({ ...secretCall, options: { answerRun } });

    expect(execution).toMatchObject({ status: "failed", error: { code: "cancelled" } });
    expect(audit.events.at(-1)).toMatchObject({ kind: "outcome", outcome: "failed" });
    expect(JSON.stringify(execution)).not.toContain(SENTINEL);
  });
});

describe("createServerGate", () => {
  it("routes both surfaces and hands its callers the queue the backends were built with", () => {
    const access = createOrcaAccess(
      loadEnv({ variables: { ORCA_USER_DATA_PATH: "/path/to/data" } }),
    );

    const gate = createServerGate({
      config: createPolicyConfig(loadEnv({ variables: {} })),
      access,
      audit: new RecordingAuditSink(),
    });

    expect(gate.turns).toBe(access.turns);
  });
});
