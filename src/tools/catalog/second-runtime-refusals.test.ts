import { afterEach, describe, expect, it } from "vitest";
import { SurfaceBackendRouter } from "../../backend/backend-router.js";
import { CliBackend } from "../../backend/cli/routed/cli-backend.js";
import { SECOND_RUNTIME_ROWS } from "../../backend/cli/routed/second-runtime.js";
import { getClassificationLookup, isSelfOperation } from "../../catalog/classification-lookup.js";
import { createLocalTarget, type Target } from "../../fleet/target.js";
import type { AuditEvent } from "../../policy/audit-event.js";
import { createPolicyConfig } from "../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../policy/engine/policy-gate.js";
import type { TransportMode } from "../../policy/tier.js";
import { FakeCommandRunner } from "../../test-support/cli-fakes.js";
import { FakeTargetRegistry, pairedTarget } from "../../test-support/gate/gate-fakes.js";
import { callToolOnce, errorOf } from "../../test-support/gate/tool-client.js";
import {
  connectExecuteWorld,
  type ExecuteWorld,
  executeScript,
} from "../../test-support/sandbox/execute-world.js";
import { ORCA_RUN_WRITE_TOOL } from "./orca-run-write.js";

/**
 * The commands that make Orca's CLI open a second runtime, called through `orca_run_write` and a
 * script's `orca.run`, the real policy gate and the real CLI backend over a fake runner. A refusal
 * comes from the backend: the gate allows the call and the audit log records one allowed decision
 * and one failed outcome.
 */

const [REVEAL_ROW, AUTOMATION_ROW, BOT_WORK_ROW] = SECOND_RUNTIME_ROWS;
const WORK = pairedTarget("work");
const LAB = pairedTarget("lab");
const DEFAULTS = { timeoutMs: 30_000, outputLimitBytes: 65_536 };
/** Real script workers start in tens of milliseconds; a whole test gets this long. */
const SCRIPT_TEST_TIMEOUT_MS = 30_000;

/** How the server is configured: its transport and its allow-list. */
interface Configuration {
  readonly mode: TransportMode;
  readonly allowedTargets?: readonly string[];
}

/** The targets the server has: `local` only over stdio, and two paired targets. */
function targetsFor(mode: TransportMode): Target[] {
  return [...(mode === "stdio" ? [createLocalTarget()] : []), LAB, WORK];
}

/** The real CLI backend over a fake runner, serving what the configuration says. */
function buildBackend(configuration: Configuration) {
  const runner = new FakeCommandRunner();
  const targets = targetsFor(configuration.mode);
  const backend = new CliBackend({
    runner,
    actsOnThisMachine: isSelfOperation,
    defaults: DEFAULTS,
    served: {
      includesLocal: configuration.mode === "stdio",
      allowedTargets: configuration.allowedTargets,
      inventory: async () => ({ targets, skipped: [] }),
    },
  });
  return { backend, runner };
}

/** The gate over a CLI backend, with the runner's invocations and the audit events. */
function buildWorld(configuration: Configuration) {
  const events: AuditEvent[] = [];
  const { backend, runner } = buildBackend(configuration);
  const gate = new AuditedPolicyGate({
    lookup: getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: "full",
      ORCA_MCP_TARGETS:
        configuration.allowedTargets === undefined ? undefined : [...configuration.allowedTargets],
      ORCA_MCP_DENY: undefined,
    }),
    router: new SurfaceBackendRouter({ cli: backend }),
    audit: { record: async (event) => void events.push(event) },
  });
  const targets = new FakeTargetRegistry(targetsFor(configuration.mode));
  return { gate, runner, events, targets };
}

/** Calls `orca_run_write` once in a world. */
async function runWrite(
  world: ReturnType<typeof buildWorld>,
  mode: TransportMode,
  args: Record<string, unknown>,
) {
  const setup = { tools: [ORCA_RUN_WRITE_TOOL], gate: world.gate, targets: world.targets, mode };
  return callToolOnce(setup, "orca_run_write", args);
}

const SWITCH = { target: "work", operation: "cli:terminal switch", flags: { terminal: "term_1" } };
const FOCUS = { target: "work", operation: "cli:terminal focus", flags: { terminal: "term_1" } };
const AUTOMATION = {
  target: "local",
  operation: "cli:automations create",
  flags: { name: "nightly", repo: "id:repo-1", prompt: "check" },
};
const BOT_WORK = { target: "work", operation: "cli:bot work list", flags: { bot: "triage" } };

describe("commands that open a second runtime, through the gate", () => {
  it.each([
    ["terminal switch over HTTP", { mode: "http" }, SWITCH, REVEAL_ROW],
    ["terminal focus (alias) over HTTP", { mode: "http" }, FOCUS, REVEAL_ROW],
    [
      "terminal switch over stdio without local",
      { mode: "stdio", allowedTargets: ["work"] },
      SWITCH,
      REVEAL_ROW,
    ],
    [
      "automations create, allow-list missing lab",
      { mode: "stdio", allowedTargets: ["local", "work"] },
      AUTOMATION,
      AUTOMATION_ROW,
    ],
    [
      "bot work list, allow-list missing lab",
      { mode: "http", allowedTargets: ["work"] },
      BOT_WORK,
      BOT_WORK_ROW,
    ],
  ] as const)(
    "refuses %s, starts nothing and audits one failure",
    async (_label, configuration, args, row) => {
      const world = buildWorld(configuration);

      const result = await runWrite(world, configuration.mode, args);

      expect(errorOf(result)).toMatchObject({ code: "not_supported", message: row?.message });
      expect(errorOf(result)).not.toHaveProperty("untrusted");
      expect(world.runner.invocations).toEqual([]);
      expect(world.events.map((event) => event.kind)).toEqual(["decision", "outcome"]);
      expect(world.events[0]).toMatchObject({ decision: { allowed: true } });
      expect(world.events[1]).toMatchObject({ outcome: "failed", errorCode: "not_supported" });
    },
  );

  it.each([
    ["terminal switch over stdio with no allow-list", { mode: "stdio" }, SWITCH],
    [
      "terminal switch over stdio with local allowed",
      { mode: "stdio", allowedTargets: ["local", "work"] },
      SWITCH,
    ],
    ["automations create with no allow-list", { mode: "stdio" }, AUTOMATION],
    [
      "automations create, allow-list naming all",
      { mode: "stdio", allowedTargets: ["local", "work", "lab"] },
      AUTOMATION,
    ],
    ["bot work list over HTTP with no allow-list", { mode: "http" }, BOT_WORK],
    [
      "bot work list, allow-list naming all",
      { mode: "http", allowedTargets: ["work", "lab"] },
      BOT_WORK,
    ],
  ] as const)("runs %s", async (_label, configuration, args) => {
    const world = buildWorld(configuration);

    const result = await runWrite(world, configuration.mode, args);

    expect(result.isError).toBeUndefined();
    expect(world.runner.invocations).toHaveLength(1);
    expect(world.events.at(-1)).toMatchObject({ outcome: "succeeded" });
  });
});

describe("commands that open a second runtime, through a script's orca.run", () => {
  const opened: ExecuteWorld[] = [];
  afterEach(async () => {
    for (const world of opened.splice(0)) {
      await world.connection.close();
    }
  });

  /** A script world whose gate routes to the real CLI backend, and the backend's runner. */
  async function connect(configuration: Configuration) {
    const { backend, runner } = buildBackend(configuration);
    const world = await connectExecuteWorld({
      mode: configuration.mode,
      targets: targetsFor(configuration.mode),
      ...(configuration.allowedTargets === undefined
        ? {}
        : { allowedTargets: configuration.allowedTargets }),
      answer: async (request) => (await backend.call(request)).data,
    });
    opened.push(world);
    return { world, runner };
  }

  it.each([
    ["terminal switch over HTTP", { mode: "http" }, SWITCH, REVEAL_ROW],
    [
      "automations create, allow-list missing lab",
      { mode: "stdio", allowedTargets: ["local", "work"] },
      AUTOMATION,
      AUTOMATION_ROW,
    ],
    [
      "bot work list, allow-list missing lab",
      { mode: "http", allowedTargets: ["work"] },
      BOT_WORK,
      BOT_WORK_ROW,
    ],
  ] as const)(
    "gives the script, its call and the audit log the same refusal for %s, and starts nothing",
    async (_label, configuration, args, row) => {
      const { world, runner } = await connect(configuration);
      const call = JSON.stringify([args.target, args.operation, { flags: args.flags }]);
      const script = `
        try { await orca.run(...${call}); }
        catch (error) { return { code: error.code, message: error.message, untrusted: error.untrusted }; }`;

      const { output } = await executeScript(world, script);

      const refusal = { code: "not_supported", message: row?.message };
      expect(output?.untrusted.result).toEqual(refusal);
      expect(output?.calls[0]?.error).toEqual(refusal);
      const outcomes = world.audit.filter((event) => event.kind === "outcome");
      expect(outcomes).toMatchObject([{ outcome: "failed", errorCode: "not_supported" }]);
      expect(runner.invocations).toEqual([]);
    },
    SCRIPT_TEST_TIMEOUT_MS,
  );
});
