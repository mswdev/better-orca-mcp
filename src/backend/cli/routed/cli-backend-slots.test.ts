import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getClassificationLookup } from "../../../catalog/classification-lookup.js";
import { parseOperationAddress } from "../../../catalog/operation.js";
import { loadEnv } from "../../../config/env.js";
import { createLocalTarget, createPairedTarget, type Target } from "../../../fleet/target.js";
import {
  type CatalogCallOutcome,
  callCatalogOperation,
} from "../../../policy/access/catalog-call.js";
import type { GatedCaller } from "../../../policy/access/gated-call.js";
import { createPolicyConfig } from "../../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../../policy/engine/policy-gate.js";
import { EVERY_RUNTIME_SERVED } from "../../../test-support/cli-fakes.js";
import { FakeBackend, stdioAuth } from "../../../test-support/gate/gate-fakes.js";
import { type StandInOrca, writeStandInOrca } from "../../../test-support/gate/stand-in-orca.js";
import { AnswerSlots } from "../../_shared/answer-slots.js";
import { AnswerTurns } from "../../_shared/answer-turns.js";
import { OutputPageStore } from "../../_shared/output-pages.js";
import { SurfaceBackendRouter } from "../../backend-router.js";
import { createCliInvoker } from "../cli-invocation.js";
import { CliBackend } from "./cli-backend.js";

/**
 * Through the gate, as a tool calls: a `cli:` call keeps its target's slot until its run closes,
 * so a target's next process starts only once an answer already read has run its steps, whatever
 * the answer's size. The queue's hops are driven by hand, so a run stays open, its answer waiting
 * for a turn, until the test lets it go on.
 */

/** Processes one target may run at once. */
const SETTING = 2;
/** The deadline of a call; long enough for a stand-in process to start and answer. */
const TIMEOUT_MS = 20_000;
/** How often the test looks for the stand-in's runs. */
const POLL_MS = 10;
const LOCAL = createLocalTarget();
const OTHER = createPairedTarget({ name: "other", environmentName: "other" });
const READ = parseOperationAddress("cli:worktree ps");
const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

/** A gate over the CLI backend and a stand-in CLI, whose queue hops only when the test says. */
function composition() {
  const directory = mkdtempSync(join(tmpdir(), "cli-slots-"));
  directories.push(directory);
  const orca = writeStandInOrca(directory);
  const hops: (() => void)[] = [];
  const turns = new AnswerTurns({ hop: (callback) => hops.push(callback) });
  const answerSlots = new AnswerSlots();
  const runner = createCliInvoker({ cliPath: orca.path, concurrency: SETTING, turns, answerSlots });
  const cli = new CliBackend({
    runner,
    pages: new OutputPageStore(),
    turns,
    actsOnThisMachine: () => false,
    defaults: { timeoutMs: TIMEOUT_MS, outputLimitBytes: 65_536 },
    served: EVERY_RUNTIME_SERVED,
  });
  const env = loadEnv({ variables: { MCP_TRANSPORT: "stdio", ORCA_MCP_TIER: "observe" } });
  const gate = new AuditedPolicyGate({
    turns,
    lookup: getClassificationLookup(),
    config: createPolicyConfig(env),
    router: new SurfaceBackendRouter({ cli, rpc: new FakeBackend(() => ({})) }),
    audit: { record: async () => undefined },
  });
  const caller: GatedCaller = {
    gate,
    auth: stdioAuth("observe"),
    mode: "stdio",
    tool: "orca_run_read",
  };
  return { hops, orca, caller };
}

/** Lets the loop run a few turns, without running any of the queue's hops. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** Runs the queue's hops until every call has settled, giving each process time to answer. */
async function runHopsUntil(
  hops: (() => void)[],
  calls: readonly Promise<unknown>[],
): Promise<void> {
  let isSettled = false;
  void Promise.allSettled(calls).then(() => {
    isSettled = true;
  });
  while (!isSettled) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    for (let next = hops.shift(); next !== undefined; next = hops.shift()) {
      next();
      await settle();
    }
  }
}

/** Waits until the stand-in has logged `count` runs of the read on a target. */
async function readsStarted(orca: StandInOrca, target: Target, count: number): Promise<void> {
  while (readsOn(orca, target) < count) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

/** The reads the stand-in ran on a target. */
function readsOn(orca: StandInOrca, target: Target): number {
  const flag = `--environment=${target.kind === "paired" ? target.environmentName : "local"}`;
  return orca.runs().filter((run) => run.argv[0] === "worktree" && run.argv.includes(flag)).length;
}

/** One read through the gate, as a tool makes it. */
function read(caller: GatedCaller, target: Target): Promise<CatalogCallOutcome> {
  return callCatalogOperation(caller, { target, operation: READ });
}

describe("a cli: call keeps its target's slot until its run closes", () => {
  it("starts no more processes on a target than the setting until a run closes", async () => {
    const world = composition();

    const calls = Array.from({ length: 5 }, () => read(world.caller, LOCAL));
    await readsStarted(world.orca, LOCAL, SETTING);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS * 10));
    const startedWhileHeld = readsOn(world.orca, LOCAL);
    await runHopsUntil(world.hops, calls);
    const outcomes = await Promise.all(calls);

    expect(startedWhileHeld).toBe(SETTING);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(Array(5).fill("succeeded"));
    expect(readsOn(world.orca, LOCAL)).toBe(5);
  });

  it("starts a call on another target while the first target's slots are all held", async () => {
    const world = composition();

    const held = Array.from({ length: SETTING + 1 }, () => read(world.caller, LOCAL));
    const elsewhere = read(world.caller, OTHER);
    await readsStarted(world.orca, LOCAL, SETTING);
    await readsStarted(world.orca, OTHER, 1);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS * 10));
    const startedOnFirst = readsOn(world.orca, LOCAL);
    await runHopsUntil(world.hops, [...held, elsewhere]);

    expect(startedOnFirst).toBe(SETTING);
    expect(readsOn(world.orca, OTHER)).toBe(1);
  });

  it("starts no process for a call still waiting for a slot, and cancels it as before", async () => {
    const world = composition();
    const cancel = new AbortController();

    const holding = Array.from({ length: SETTING }, () => read(world.caller, LOCAL));
    await readsStarted(world.orca, LOCAL, SETTING);
    const waiting = read({ ...world.caller, signal: cancel.signal }, LOCAL);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS * 10));
    cancel.abort();
    const outcome = await waiting;
    const started = readsOn(world.orca, LOCAL);
    await runHopsUntil(world.hops, holding);

    expect(outcome).toMatchObject({ status: "failed", failure: { code: "cancelled" } });
    expect(JSON.stringify(outcome)).not.toContain("Orca ran the call");
    expect(started).toBe(SETTING);
  });

  it("frees each slot once: after calls end, exactly the setting's worth start at once", async () => {
    const world = composition();
    const first = Array.from({ length: SETTING }, () => read(world.caller, LOCAL));
    await runHopsUntil(world.hops, first);
    await runHopsUntil(world.hops, [settle()]);

    const after = Array.from({ length: SETTING + 1 }, () => read(world.caller, LOCAL));
    await readsStarted(world.orca, LOCAL, 2 * SETTING);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS * 10));
    const started = readsOn(world.orca, LOCAL);
    await runHopsUntil(world.hops, after);

    expect(started).toBe(2 * SETTING);
    expect(readsOn(world.orca, LOCAL)).toBe(2 * SETTING + 1);
  });
});
