import { describe, expect, it } from "vitest";
import { MAX_CLI_STDOUT_BYTES } from "../../backend/cli/cli-invocation.js";
import { OrcaBackendError } from "../../backend/errors.js";
import type { BackendRequest } from "../../backend/request.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { parseOperationAddress } from "../../catalog/operation.js";
import { createLocalTarget, type Target } from "../../fleet/target.js";
import { REDACTED } from "../../redaction.js";
import {
  FakeBackend,
  FakePolicyGate,
  pairedTarget,
  succeeded,
} from "../../test-support/gate/gate-fakes.js";
import type { AuditEvent } from "../audit-event.js";
import type { ConfirmationPrompt } from "../confirmation.js";
import { createPolicyConfig } from "../engine/policy-config.js";
import { AuditedPolicyGate } from "../engine/policy-gate.js";
import type { Tier, TransportMode } from "../tier.js";
import {
  type CatalogCallRequest,
  CLI_TAKES_POSITIONALS_AND_FLAGS,
  callCatalogOperation,
  RPC_TAKES_PARAMS,
} from "./catalog-call.js";
import type { GatedCaller } from "./gated-call.js";

/**
 * The shared run call, through the real gate (`AuditedPolicyGate` with the checked-in
 * classification and the pinned catalog) over a fake backend.
 */

const LOCAL = createLocalTarget();
const PAIRED = pairedTarget("paired");
const HANDLE = "term_00000000-0000-4000-8000-000000000001";
/** A fake pairing link of the shape Orca prints; never a real code. */
const PAIRING_LINK = "orca://pair?code=eyJ2IjoxLCJ0IjoiZmFrZSJ9";
const DEBUGGING_TOKEN = "0123456789abcdef".repeat(4);

/** A gate and a backend whose every call answers `answer`, with the audit events it records. */
function buildHarness(answer: (request: BackendRequest) => unknown = () => ({ ok: true })) {
  const events: AuditEvent[] = [];
  const backend = new FakeBackend(answer);
  const gate = new AuditedPolicyGate({
    lookup: getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: "full",
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: undefined,
    }),
    router: backend,
    audit: { record: async (event) => void events.push(event) },
  });
  return { gate, backend, events };
}

/** A caller at a tier over a transport. */
function callerOf(
  gate: GatedCaller["gate"],
  tier: Tier = "full",
  mode: TransportMode = "stdio",
): GatedCaller {
  const scheme = mode === "stdio" ? "stdio" : "bearer";
  return { gate, auth: { scheme, clientId: "c", tier }, mode, tool: "orca_run_test" };
}

/** A request for a command path on a target. */
function requestFor(
  command: string,
  target: Target = LOCAL,
  rest: Partial<CatalogCallRequest> = {},
): CatalogCallRequest {
  return { target, operation: parseOperationAddress(`cli:${command}`), ...rest };
}

describe("callCatalogOperation", () => {
  it("runs a command with the caller's arguments and the whole-answer limit", async () => {
    const { gate, backend } = buildHarness();
    const controller = new AbortController();
    const caller = { ...callerOf(gate, "observe"), signal: controller.signal };

    const outcome = await callCatalogOperation(
      caller,
      requestFor("agent show", PAIRED, { positionals: ["a-1"], flags: {}, timeoutMs: 5 }),
    );

    expect(outcome).toMatchObject({
      status: "succeeded",
      target: "paired",
      operationClass: "read",
    });
    expect(backend.requests[0]).toMatchObject({
      args: { kind: "cli", positionals: ["a-1"], flags: {} },
      options: { outputLimitBytes: MAX_CLI_STDOUT_BYTES, timeoutMs: 5, signal: controller.signal },
    });
    expect(backend.requests[0]?.args).not.toHaveProperty("executionHost");
  });

  it("removes pairing links and debugging tokens from the answer, keeping its shape", async () => {
    const { gate } = buildHarness(() => ({
      screen: `paste ${PAIRING_LINK} to pair`,
      cdp: `ws://127.0.0.1:41235/${DEBUGGING_TOKEN}`,
      count: 2,
    }));

    const outcome = await callCatalogOperation(callerOf(gate), requestFor("worktree list"));

    expect(outcome).toMatchObject({
      status: "succeeded",
      data: {
        screen: `paste ${REDACTED} to pair`,
        cdp: `ws://127.0.0.1:41235/${REDACTED}`,
        count: 2,
      },
    });
  });

  it("runs a runtime method with its parameters and names the backend that served it", async () => {
    const { gate, backend } = buildHarness(() => ({ files: [] }));
    const operation = parseOperationAddress("rpc:git.diff");
    const params = { worktree: "id:wt-1", filePath: "a.ts" };

    const outcome = await callCatalogOperation(callerOf(gate, "observe", "http"), {
      target: PAIRED,
      operation,
      params,
    });

    expect(outcome).toMatchObject({ status: "succeeded", backend: "native", data: { files: [] } });
    expect(backend.requests[0]?.args).toEqual({ kind: "rpc", params });
  });

  it("names the CLI backend for a command", async () => {
    const { gate } = buildHarness();

    const outcome = await callCatalogOperation(callerOf(gate), requestFor("worktree list"));

    expect(outcome).toMatchObject({ status: "succeeded", backend: "cli" });
  });

  it("sends a runtime method no parameters when it is given none", async () => {
    const { gate, backend } = buildHarness();
    const operation = parseOperationAddress("rpc:status.get");

    await callCatalogOperation(callerOf(gate), { target: LOCAL, operation });

    expect(backend.requests[0]?.args).toEqual({ kind: "rpc" });
  });

  it.each([
    { name: "positionals on a method", operation: "rpc:git.diff", extra: { positionals: [] } },
    { name: "flags on a method", operation: "rpc:git.diff", extra: { flags: {} } },
    { name: "params on a command", operation: "cli:worktree list", extra: { params: {} } },
  ])("refuses $name before the gate, with nothing audited", async ({ operation, extra }) => {
    const { gate, backend, events } = buildHarness();

    const outcome = await callCatalogOperation(callerOf(gate), {
      target: LOCAL,
      operation: parseOperationAddress(operation),
      ...extra,
    });

    expect(outcome).toMatchObject({
      status: "failed",
      failure: { code: "invalid_arguments", retryable: false },
    });
    expect(outcome.status === "failed" && outcome.failure.message).toMatch(
      operation.startsWith("rpc:") ? RPC_TAKES_PARAMS : CLI_TAKES_POSITIONALS_AND_FLAGS,
    );
    expect(backend.requests).toEqual([]);
    expect(events).toEqual([]);
  });

  it("returns the gate's denial with the class it applied, audited once", async () => {
    const { gate, backend, events } = buildHarness();
    const flags = { to: HANDLE, subject: "Status", body: "hi" };

    const outcome = await callCatalogOperation(
      callerOf(gate, "full", "http"),
      requestFor("orchestration send", PAIRED, { flags, classLimit: "read" }),
    );

    expect(outcome).toMatchObject({
      status: "denied",
      reason: "class_limit",
      operationClass: "message",
    });
    expect(backend.requests).toEqual([]);
    expect(events.map((event) => event.kind)).toEqual(["decision"]);
  });

  it("passes the confirm function to the gate, and reports a confirmed call", async () => {
    const { gate } = buildHarness();
    const prompts: ConfirmationPrompt[] = [];
    const confirm = async (prompt: ConfirmationPrompt) => {
      prompts.push(prompt);
      return "confirmed" as const;
    };

    const outcome = await callCatalogOperation(
      callerOf(gate, "full-confirm"),
      requestFor("worktree rm", LOCAL, { flags: { worktree: "id:wt-1" }, confirm }),
    );

    expect(prompts).toHaveLength(1);
    expect(outcome).toMatchObject({
      status: "succeeded",
      operationClass: "destructive",
      confirmedByHuman: true,
    });
  });

  it("reports a backend failure with the class the gate applied", async () => {
    const { gate } = buildHarness(() => {
      throw new OrcaBackendError({ code: "target_unreachable", message: "Unreachable." });
    });

    const outcome = await callCatalogOperation(callerOf(gate), requestFor("worktree list"));

    expect(outcome).toMatchObject({
      status: "failed",
      operationClass: "read",
      failure: { code: "target_unreachable", retryable: true },
    });
  });

  it("reports a failure without a class when the gate decided nothing", async () => {
    const error = new OrcaBackendError({ code: "invalid_arguments", message: "No." });
    const gate = new FakePolicyGate(() => ({ status: "failed", error }));

    const outcome = await callCatalogOperation(callerOf(gate), requestFor("worktree list"));

    expect(outcome).toMatchObject({ status: "failed", failure: { code: "invalid_arguments" } });
    expect(outcome).not.toHaveProperty("operationClass");
  });

  it("refuses an answer cut at the limit instead of returning a page of it", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, "partial", true));

    const outcome = await callCatalogOperation(callerOf(gate), requestFor("worktree list"));

    expect(outcome).toMatchObject({
      status: "failed",
      operationClass: "read",
      failure: { code: "unexpected_answer", retryable: false },
    });
  });

  it("runs an uncatalogued command over stdio only in the full tier, unclassified", async () => {
    const { gate } = buildHarness();

    const atFull = await callCatalogOperation(callerOf(gate), requestFor("not-a-command"));
    const atConfirm = await callCatalogOperation(
      callerOf(gate, "full-confirm"),
      requestFor("not-a-command"),
    );

    expect(atFull).toMatchObject({ status: "succeeded", operationClass: undefined });
    expect(atConfirm).toMatchObject({ status: "denied", reason: "unclassified" });
  });
});
