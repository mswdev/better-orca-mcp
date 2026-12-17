import { describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import { OrcaBackendError } from "../../backend/errors.js";
import type { BackendArgs } from "../../backend/request.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { parseOperationAddress } from "../../catalog/operation.js";
import { createLocalTarget } from "../../fleet/target.js";
import { FakeBackend } from "../../test-support/gate/gate-fakes.js";
import { MAX_ARGUMENT_LENGTH } from "../../tools/catalog/run-command.js";
import type { AuditEvent } from "../audit-event.js";
import type { PolicyCall, PolicyExecution } from "../gate.js";
import type { Tier, TransportMode } from "../tier.js";
import { createPolicyConfig } from "./policy-config.js";
import { AuditedPolicyGate, CALL_SECRETS_MESSAGE } from "./policy-gate.js";
import { MAX_CALL_SECRET_CHARACTERS, MAX_CALL_SECRETS } from "./rpc-check.js";

/** A secret value a call sends, which no output may hold. */
const SENTINEL = "FAKE-call-secret-7d3a";

/** How many literals a call hides in an extra field of a directory cursor, in the case below. */
const HIDDEN_LITERALS = 1000;

/** What one call sees: its execution, the audit events, the backend's calls and the turns. */
interface Seen {
  readonly execution: PolicyExecution;
  readonly events: readonly AuditEvent[];
  readonly backendCalls: number;
  readonly steps: readonly string[];
}

/** How the call runs: the tier, the transport, what the backend does, and a cancellation. */
interface Setup {
  readonly tier?: Tier;
  readonly mode?: TransportMode;
  readonly answer?: () => unknown;
  readonly signal?: AbortSignal;
}

/** Runs one call through a gate over the checked-in catalog, with a fake backend. */
async function runCall(operation: string, args: BackendArgs, setup: Setup = {}): Promise<Seen> {
  const events: AuditEvent[] = [];
  const backend = new FakeBackend(setup.answer ?? (() => ({ ok: true })));
  const gate = new AuditedPolicyGate({
    turns: new AnswerTurns(),
    lookup: getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: setup.tier ?? "full",
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: undefined,
    }),
    router: backend,
    audit: { record: async (event) => void events.push(event) },
  });
  const steps: string[] = [];
  gate.turns.watch((record) => record.kind === "grant" && steps.push(record.step));
  const answerRun = gate.turns.open(setup.signal);
  answerRun.bind({ operation: parseOperationAddress(operation) });
  const execution = await gate.execute(callOf(operation, args, { ...setup, answerRun }));
  return { execution, events, backendCalls: backend.requests.length, steps };
}

/** One call on the local target, over the given transport and tier. */
function callOf(
  operation: string,
  args: BackendArgs,
  context: Setup & { readonly answerRun: PolicyCall["options"]["answerRun"] },
): PolicyCall {
  const tier = context.tier ?? "full";
  const mode = context.mode ?? "stdio";
  return {
    auth:
      mode === "http"
        ? { scheme: "bearer", clientId: "client-a", tier }
        : { scheme: "stdio", clientId: "stdio", tier },
    mode,
    tool: "orca_run_write",
    origin: "tool",
    target: createLocalTarget(),
    operation: parseOperationAddress(operation),
    args,
    options: { answerRun: context.answerRun },
  };
}

/** Distinct literals of a given length, each at least four characters. */
function literals(count: number, length = 8): string[] {
  return Array.from({ length: count }, (_, index) =>
    `L${index.toString().padStart(length - 1, "0")}`.slice(0, Math.max(length, 4)),
  );
}

/** The failure's code and message, or the execution's status. */
function failureOf(seen: Seen): readonly [string, string] | string {
  return seen.execution.status === "failed"
    ? [seen.execution.error.code, seen.execution.error.message]
    : seen.execution.status;
}

/** A header list as long as a run tool's argument may be, holding the sentinel. */
function longHeaders(): string {
  const head = `{"Authorization":"Bearer ${SENTINEL}","X-Pad":"`;
  return `${head}${"p".repeat(MAX_ARGUMENT_LENGTH - head.length - 2)}"}`;
}

describe("AuditedPolicyGate: a call that sends too many secret values", () => {
  it("refuses a thousand literals hidden in a directory cursor's extra field, before dispatch", async () => {
    const after = { name: "a", isDirectory: false, token: literals(HIDDEN_LITERALS) };

    const seen = await runCall(
      "rpc:files.readDir",
      { kind: "rpc", params: { worktree: "id:w", relativePath: ".", after } },
      { tier: "observe", mode: "http" },
    );

    expect(failureOf(seen)).toEqual(["invalid_arguments", CALL_SECRETS_MESSAGE]);
    expect(seen.backendCalls).toBe(0);
    expect(seen.events.map((event) => event.kind)).toEqual(["outcome"]);
  });

  it("refuses one value past the count, on the rpc: path and the cli: path", async () => {
    const answers = literals(MAX_CALL_SECRETS + 1).map((value) => `key=${value}`);

    const method = await runCall("rpc:mcpServers.add", {
      kind: "rpc",
      params: { config: { env: Object.fromEntries(literals(MAX_CALL_SECRETS + 1).entries()) } },
    });
    const command = await runCall("cli:account add", {
      kind: "cli",
      positionals: [],
      flags: { answer: answers },
    });

    expect(failureOf(method)).toEqual(["invalid_arguments", CALL_SECRETS_MESSAGE]);
    expect(failureOf(command)).toEqual(["invalid_arguments", CALL_SECRETS_MESSAGE]);
    expect(method.backendCalls + command.backendCalls).toBe(0);
  });

  it("refuses one character past the total length, and passes the call at it", async () => {
    const atLimit = "h".repeat(MAX_CALL_SECRET_CHARACTERS);
    const headersCall = (headers: string): BackendArgs => ({
      kind: "cli",
      positionals: [],
      flags: { headers },
    });

    const over = await runCall("cli:set headers", headersCall(`${atLimit}h`));
    const at = await runCall("cli:set headers", headersCall(atLimit));

    expect(failureOf(over)).toEqual(["invalid_arguments", CALL_SECRETS_MESSAGE]);
    expect([failureOf(at), at.backendCalls]).toEqual(["succeeded", 1]);
  });

  it("passes an honest long header list and removes it from the answer", async () => {
    const headers = longHeaders();

    const seen = await runCall(
      "cli:set headers",
      { kind: "cli", positionals: [], flags: { headers } },
      { answer: () => ({ echoed: headers, note: `sent ${SENTINEL}` }) },
    );

    expect(failureOf(seen)).toBe("succeeded");
    expect(JSON.stringify(seen.execution)).not.toContain("X-Pad");
    expect(seen.steps).toEqual(["call-secrets"]);
  });

  it("states its limits in its message and names no value", () => {
    expect(CALL_SECRETS_MESSAGE).toContain(`${MAX_CALL_SECRETS}`);
    expect(CALL_SECRETS_MESSAGE).toContain(`${MAX_CALL_SECRET_CHARACTERS}`);
  });

  it("leaves parameters nested too deep to the decision, which refuses them", async () => {
    let deep: unknown = { token: SENTINEL };
    for (let level = 0; level < 70; level += 1) {
      deep = { next: deep };
    }

    const seen = await runCall("rpc:mcpServers.add", { kind: "rpc", params: { config: deep } });

    expect(seen.execution.status).toBe("denied");
    expect(seen.backendCalls).toBe(0);
  });
});

describe("AuditedPolicyGate: a failed call's secret values", () => {
  const failing = () => {
    throw new OrcaBackendError({
      code: "orca_error",
      orcaMessage: `refused ${SENTINEL}`,
      orcaCode: "bad_value",
      orcaData: { field: SENTINEL, rows: [`x ${SENTINEL} y`] },
    });
  };
  const secretCall: BackendArgs = { kind: "rpc", params: { user: "u", pass: SENTINEL } };

  it("are removed from the error in the call's own turn", async () => {
    const seen = await runCall("rpc:browser.setCredentials", secretCall, { answer: failing });

    expect(seen.execution).toMatchObject({
      status: "failed",
      error: { code: "orca_error", orcaCode: "bad_value" },
    });
    expect(JSON.stringify(seen.execution)).not.toContain(SENTINEL);
    expect(seen.steps).toEqual(["call-secrets"]);
  });

  it("leave only this server's words when the call is cancelled before that turn", async () => {
    const controller = new AbortController();
    const answer = () => {
      controller.abort();
      return failing();
    };

    const seen = await runCall("rpc:browser.setCredentials", secretCall, {
      answer,
      signal: controller.signal,
    });

    expect(seen.execution).toMatchObject({ status: "failed", error: { code: "orca_error" } });
    const error = seen.execution.status === "failed" ? seen.execution.error : undefined;
    expect([error?.orcaMessage, error?.orcaData, error?.orcaCode]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(seen.steps).toEqual([]);
  });

  it("keep that a call this server never started was not started, when cancelled", async () => {
    const controller = new AbortController();
    const answer = () => {
      controller.abort();
      throw new OrcaBackendError({
        code: "target_unreachable",
        orcaMessage: SENTINEL,
        retryable: true,
        serverNeverStarted: true,
      });
    };

    const seen = await runCall("rpc:browser.setCredentials", secretCall, {
      answer,
      signal: controller.signal,
    });

    expect(seen.execution).toMatchObject({
      status: "failed",
      error: { code: "target_unreachable", retryable: true, serverNeverStarted: true },
    });
    expect(JSON.stringify(seen.execution)).not.toContain(SENTINEL);
  });
});
