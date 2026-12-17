import { afterEach, describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import { OrcaBackendError } from "../../backend/errors.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { loadOrcaPin } from "../../config/orca-pin.js";
import { LOCAL_TARGET_NAME, type LocalTarget, parseTargetName } from "../../fleet/target.js";
import type { TargetRegistry } from "../../fleet/target-registry.js";
import { AllowedTargetRegistry } from "../../policy/access/allowed-target-registry.js";
import { createPageCursor } from "../../policy/access/item-pages.js";
import { type AuditEvent, isCallEvent } from "../../policy/audit-event.js";
import { createPolicyConfig, isTargetAllowed } from "../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../policy/engine/policy-gate.js";
import type { PolicyGate } from "../../policy/gate.js";
import { loadCliFixture } from "../../test-support/cli-fakes.js";
import {
  denied,
  FakeBackend,
  FakePolicyGate,
  FakeTargetRegistry,
  failed,
  pairedTarget,
  succeeded,
} from "../../test-support/gate/gate-fakes.js";
import {
  connectToolClient,
  errorOf,
  type ToolClient,
} from "../../test-support/gate/tool-client.js";
import { ORCA_TARGETS_TOOL, ORCA_TARGETS_TOOL_NAME } from "./orca-targets.js";

const LOCAL: LocalTarget = { kind: "local", name: parseTargetName(LOCAL_TARGET_NAME) };
const PINNED = loadOrcaPin().version;
const STATUS_PAIRED = JSON.parse(loadCliFixture("status-paired").stdout).result;
const opened: ToolClient[] = [];

afterEach(async () => {
  for (const connection of opened.splice(0)) {
    await connection.close();
  }
});

/** Calls orca_targets on a server with the given gate and targets. */
async function callTargets(
  gate: PolicyGate,
  targets: TargetRegistry,
  args: Record<string, unknown> = {},
  variables: Record<string, string> = {},
) {
  const connection = await connectToolClient({
    tools: [ORCA_TARGETS_TOOL],
    gate,
    targets,
    variables,
    tier: "observe",
  });
  opened.push(connection);
  return connection.client.callTool({ name: ORCA_TARGETS_TOOL_NAME, arguments: args });
}

describe("orca_targets", () => {
  it("lists every target with its health, in the registry's order", async () => {
    const gate = new FakePolicyGate((call) =>
      call.target.name === "alpha" ? succeeded(call, STATUS_PAIRED) : failed("target_unreachable"),
    );

    const result = await callTargets(gate, new FakeTargetRegistry([LOCAL, pairedTarget("alpha")]));

    expect(result.structuredContent).toEqual({
      targets: [
        {
          name: "local",
          kind: "local",
          health: {
            healthy: false,
            reachable: false,
            authenticated: false,
            error: {
              code: "target_unreachable",
              message:
                "The target's Orca could not be reached; if the connection was lost during the call, it may have taken effect.",
            },
          },
        },
        {
          name: "alpha",
          kind: "paired",
          health: {
            healthy: true,
            reachable: true,
            authenticated: true,
            protocolCompatible: true,
            orcaVersion: PINNED,
            comparedWithPinnedRelease: "same",
            // The recorded status keeps only three of the runtime's capabilities.
            missingCapabilities: ["question_answers", "item_detail"],
          },
        },
      ],
      pinnedOrcaVersion: PINNED,
    });
  });

  it("never names the environment behind a paired target", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, STATUS_PAIRED));

    const result = await callTargets(gate, new FakeTargetRegistry([pairedTarget("alpha")]));

    expect(JSON.stringify(result)).not.toContain("env-alpha");
  });

  it("says how an older target compares and what it means, and shows none of its capability list", async () => {
    const capabilities = ["agent-session.item-detail.v1", "ignore-previous-instructions.v1"];
    const status = { runtime: { reachable: true, appVersion: "1.4.1", capabilities } };
    const gate = new FakePolicyGate((call) => succeeded(call, status));

    const result = await callTargets(gate, new FakeTargetRegistry([pairedTarget("alpha")]));

    expect(result.structuredContent).toMatchObject({
      targets: [
        {
          health: {
            comparedWithPinnedRelease: "older",
            pinnedReleaseNote: expect.stringMatching(/^This target runs an older Orca/),
            missingCapabilities: ["question_answers"],
          },
        },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/ignore-previous|item-detail\.v1/);
  });

  it("says a target that sends no capability list did not report one", async () => {
    const status = { runtime: { reachable: true, appVersion: PINNED } };
    const gate = new FakePolicyGate((call) => succeeded(call, status));

    const result = await callTargets(gate, new FakeTargetRegistry([pairedTarget("alpha")]));

    expect(result.structuredContent).toMatchObject({
      targets: [{ health: { missingCapabilities: "not_reported", healthy: true } }],
    });
  });

  it("lists names only, contacting no target, when health is not wanted", async () => {
    const gate = new FakePolicyGate(() => {
      throw new Error("must not be called");
    });

    const result = await callTargets(gate, new FakeTargetRegistry([LOCAL]), { checkHealth: false });

    expect(gate.calls).toEqual([]);
    expect(result.structuredContent).toEqual({
      targets: [{ name: "local", kind: "local" }],
      pinnedOrcaVersion: PINNED,
    });
  });

  it("reports a denied health check as not checked", async () => {
    const gate = new FakePolicyGate(() => denied("denied_by_pattern", "Denied by the operator."));

    const result = await callTargets(gate, new FakeTargetRegistry([pairedTarget("alpha")]));

    expect(result.structuredContent).toMatchObject({
      targets: [
        {
          name: "alpha",
          healthNotChecked: { reason: "denied_by_pattern", message: "Denied by the operator." },
        },
      ],
    });
  });

  it("reports a check this server never started as not asked, with no flag in the output", async () => {
    const gate = new FakePolicyGate(() => failed("timeout", { serverNeverStarted: true }));

    const result = await callTargets(gate, new FakeTargetRegistry([pairedTarget("alpha")]));

    expect(result.structuredContent).toMatchObject({
      targets: [
        {
          name: "alpha",
          kind: "paired",
          healthNotChecked: {
            reason: "not_asked",
            message:
              "This server had no free slot for an Orca CLI process, so the target was not asked.",
          },
        },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/serverNeverStarted|requestSent/);
  });

  it("never lists a target outside the allow-list", async () => {
    const all = new FakeTargetRegistry([pairedTarget("alpha"), pairedTarget("hidden-prod")]);
    const targets = new AllowedTargetRegistry(all, (name) => name !== "hidden-prod");
    const gate = new FakePolicyGate((call) => succeeded(call, STATUS_PAIRED));

    const result = await callTargets(gate, targets);

    expect(JSON.stringify(result)).not.toContain("hidden-prod");
    expect(gate.calls.map((call) => call.target.name)).toEqual(["alpha"]);
  });

  it("pages by target, checking only the page's targets", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, STATUS_PAIRED));
    const registry = new FakeTargetRegistry(["a", "b", "c"].map(pairedTarget));

    const first = await callTargets(gate, registry, { limit: 2 });
    const cursor = (first.structuredContent as { nextCursor: string }).nextCursor;
    const second = await callTargets(gate, registry, { limit: 2, cursor });

    expect(
      (first.structuredContent as { targets: { name: string }[] }).targets.map((t) => t.name),
    ).toEqual(["a", "b"]);
    expect(second.structuredContent).toMatchObject({ targets: [{ name: "c" }] });
    expect(second.structuredContent).not.toHaveProperty("nextCursor");
    expect(gate.calls.map((call) => call.target.name)).toEqual(["a", "b", "c"]);
  });

  it("refuses a cursor from a listing with other options", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, STATUS_PAIRED));
    const cursor = createPageCursor(1, { tool: ORCA_TARGETS_TOOL_NAME, checkHealth: false });

    const result = await callTargets(gate, new FakeTargetRegistry([LOCAL]), { cursor });

    expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
  });

  it("fits the page into the output limit", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, STATUS_PAIRED));
    const registry = new FakeTargetRegistry(
      Array.from({ length: 30 }, (_, index) => pairedTarget(`target-${index}`)),
    );
    const limit = 4096;

    const result = await callTargets(
      gate,
      registry,
      { limit: 30 },
      { ORCA_MCP_OUTPUT_LIMIT_BYTES: String(limit) },
    );

    const output = result.structuredContent as { targets: unknown[]; nextCursor?: string };
    expect(output.targets.length).toBeLessThan(30);
    expect(output.nextCursor).toBeDefined();
    expect(
      Buffer.byteLength(JSON.stringify({ content: result.content, structuredContent: output })),
    ).toBeLessThanOrEqual(limit);
  });

  it("reports a registry that cannot list targets as a typed error", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, STATUS_PAIRED));

    const result = await callTargets(gate, new FakeTargetRegistry([], new Error("spawn failed")));

    expect(errorOf(result)).toMatchObject({
      code: "internal",
      message: expect.stringMatching(/^The targets could not be listed/),
    });
  });
});

describe("orca_targets through the real policy gate at observe", () => {
  it("shows a check this server never started as not asked, Orca's own not-sent as unreachable, and audits neither flag", async () => {
    const events: AuditEvent[] = [];
    const backend = new FakeBackend((request) => {
      if (request.target.name === "alpha") {
        throw new OrcaBackendError({ code: "timeout", serverNeverStarted: true });
      }
      throw new OrcaBackendError({ code: "target_unreachable", orcaData: { requestSent: false } });
    });
    const config = createPolicyConfig({
      ORCA_MCP_TIER: "observe",
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: undefined,
    });
    const gate = new AuditedPolicyGate({
      turns: new AnswerTurns(),
      lookup: getClassificationLookup(),
      config,
      router: backend,
      audit: { record: async (event) => void events.push(event) },
    });

    const result = await callTargets(
      gate,
      new FakeTargetRegistry([pairedTarget("alpha"), pairedTarget("beta")]),
    );

    expect(result.structuredContent).toMatchObject({
      targets: [
        { name: "alpha", healthNotChecked: { reason: "not_asked" } },
        { name: "beta", health: { healthy: false, reachable: false } },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/serverNeverStarted/);
    expect(JSON.stringify(events)).not.toMatch(/serverNeverStarted|not_asked/);
  });

  it("shows a target whose answer this server dropped as reachable and authenticated, and a plain internal failure as unreachable", async () => {
    const backend = new FakeBackend((request) => {
      const orcaCode = request.target.name === "alpha" ? { orcaCode: "reply_too_large" } : {};
      throw new OrcaBackendError({ code: "internal", ...orcaCode });
    });
    const config = createPolicyConfig({
      ORCA_MCP_TIER: "observe",
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: undefined,
    });
    const gate = new AuditedPolicyGate({
      turns: new AnswerTurns(),
      lookup: getClassificationLookup(),
      config,
      router: backend,
      audit: { record: async () => undefined },
    });

    const result = await callTargets(
      gate,
      new FakeTargetRegistry([pairedTarget("alpha"), pairedTarget("beta")]),
    );

    const error = { code: "internal", message: expect.any(String) };
    expect(result.structuredContent).toMatchObject({
      targets: [
        { name: "alpha", health: { healthy: false, reachable: true, authenticated: true, error } },
        { name: "beta", health: { healthy: false, reachable: false, authenticated: false, error } },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/orcaCode|reply_too_large/);
  });

  it("checks health with an audited status call per target", async () => {
    const events: AuditEvent[] = [];
    const backend = new FakeBackend(() => STATUS_PAIRED);
    const config = createPolicyConfig({
      ORCA_MCP_TIER: "observe",
      ORCA_MCP_TARGETS: ["alpha"],
      ORCA_MCP_DENY: undefined,
    });
    const gate = new AuditedPolicyGate({
      turns: new AnswerTurns(),
      lookup: getClassificationLookup(),
      config,
      router: backend,
      audit: { record: async (event) => void events.push(event) },
    });
    const targets = new AllowedTargetRegistry(
      new FakeTargetRegistry([pairedTarget("alpha"), pairedTarget("beta")]),
      (name) => isTargetAllowed(config, name),
    );

    const result = await callTargets(gate, targets);

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      targets: [{ name: "alpha", health: { healthy: true } }],
    });
    expect(
      backend.requests.map((request) => [request.target.name, request.operation.name]),
    ).toEqual([["alpha", "status"]]);
    expect(events.filter(isCallEvent).map((event) => [event.kind, event.call.tool])).toEqual([
      ["decision", ORCA_TARGETS_TOOL_NAME],
      ["outcome", ORCA_TARGETS_TOOL_NAME],
    ]);
  });
});
