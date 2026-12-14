import { describe, expect, it } from "vitest";
import { OrcaBackendError } from "../../backend/errors.js";
import type { Target } from "../../fleet/target.js";
import type { TargetRegistry } from "../../fleet/target-registry.js";
import type { GatedCaller } from "../../policy/access/gated-call.js";
import type { PolicyCall } from "../../policy/gate.js";
import type { HostCallContext } from "../../sandbox/host.js";
import {
  FakePolicyGate,
  FakeTargetRegistry,
  pairedTarget,
  stdioAuth,
  succeeded,
} from "../../test-support/gate/gate-fakes.js";
import { ExecuteHost } from "./execute-host.js";
import {
  FAILURE_WORDS,
  INVALID_OPERATION_WORDS,
  INVALID_RUN_ARGUMENTS_WORDS,
  UNKNOWN_TARGET_WORDS,
} from "./failure-words.js";

const CALL_TIMEOUT_MS = 30_000;

/** A registry that counts how often it is listed, and fails the first listings when told to. */
class CountingRegistry implements TargetRegistry {
  listings = 0;

  constructor(
    private readonly targets: readonly Target[],
    private failuresLeft = 0,
  ) {}

  async list(): Promise<readonly Target[]> {
    this.listings += 1;
    if (this.failuresLeft > 0) {
      this.failuresLeft -= 1;
      // What the saved-target registry throws when Orca's CLI cannot list environments.
      throw new OrcaBackendError({
        code: "backend_unavailable",
        message: "spawn /path/to/orca ENOENT",
      });
    }
    return this.targets;
  }

  async get(): Promise<Target | undefined> {
    throw new Error("not used");
  }
}

function contextWith(remainingMs: number): HostCallContext {
  return { signal: new AbortController().signal, remainingMs };
}

function hostWith(gate: FakePolicyGate, targets: TargetRegistry): ExecuteHost {
  const caller: GatedCaller = { gate, auth: stdioAuth(), mode: "stdio", tool: "orca_execute" };
  return new ExecuteHost({ caller, targets, callTimeoutMs: CALL_TIMEOUT_MS });
}

const ANSWERS = (call: PolicyCall) => succeeded(call, { ran: call.operation.name });

describe("ExecuteHost.targets", () => {
  it("lists the caller's targets by name and kind", async () => {
    const host = hostWith(
      new FakePolicyGate(ANSWERS),
      new FakeTargetRegistry([pairedTarget("alpha")]),
    );

    expect(await host.targets()).toEqual({
      status: "succeeded",
      value: [{ name: "alpha", kind: "paired" }],
    });
  });

  it("words a listing that failed in fixed words, and lists again on the next call", async () => {
    const registry = new CountingRegistry([pairedTarget("alpha")], 1);
    const host = hostWith(new FakePolicyGate(ANSWERS), registry);

    const first = await host.targets();
    const second = await host.targets();

    expect(first).toEqual({
      status: "failed",
      code: "backend_unavailable",
      message: FAILURE_WORDS.backend_unavailable,
    });
    expect(JSON.stringify(first)).not.toContain("/path/to");
    expect(second).toMatchObject({ status: "succeeded" });
    expect(registry.listings).toBe(2);
  });

  it("words any other listing error as internal", async () => {
    const registry = new FakeTargetRegistry([], new Error("/path/to/data"));
    const host = hostWith(new FakePolicyGate(ANSWERS), registry);

    expect(await host.targets()).toEqual({
      status: "failed",
      code: "internal",
      message: FAILURE_WORDS.internal,
    });
  });
});

describe("ExecuteHost.run", () => {
  it("runs through the gate as the sandbox, with the arguments, signal and a timeout within the deadline", async () => {
    const gate = new FakePolicyGate(ANSWERS);
    const host = hostWith(gate, new FakeTargetRegistry([pairedTarget("alpha")]));
    const context = contextWith(1_234);

    const answer = await host.run(
      {
        target: "alpha",
        operation: "cli:worktree list",
        args: { positionals: ["p"], flags: { repo: "r" } },
      },
      context,
    );

    expect(answer).toMatchObject({ status: "succeeded", value: { ran: "worktree list" } });
    expect(gate.calls).toHaveLength(1);
    expect(gate.calls[0]).toMatchObject({
      origin: "sandbox",
      tool: "orca_execute",
      target: { name: "alpha" },
      args: { kind: "cli", positionals: ["p"], flags: { repo: "r" } },
      options: { timeoutMs: 1_234 },
    });
    expect(gate.calls[0]?.options?.signal).toBe(context.signal);
    expect(gate.calls[0]).not.toHaveProperty("confirm");
  });

  it("gives a call no longer than the configured call timeout, and at least a millisecond", async () => {
    const gate = new FakePolicyGate(ANSWERS);
    const host = hostWith(gate, new FakeTargetRegistry([pairedTarget("alpha")]));
    const request = { target: "alpha", operation: "cli:worktree list" };

    await host.run(request, contextWith(CALL_TIMEOUT_MS * 2));
    await host.run(request, contextWith(0));

    expect(gate.calls.map((call) => call.options?.timeoutMs)).toEqual([CALL_TIMEOUT_MS, 1]);
  });

  it("lists the targets once for every call of a script", async () => {
    const registry = new CountingRegistry([pairedTarget("alpha")]);
    const host = hostWith(new FakePolicyGate(ANSWERS), registry);
    const request = { target: "alpha", operation: "cli:worktree list" };

    await Promise.all([
      host.run(request, contextWith(1_000)),
      host.run(request, contextWith(1_000)),
    ]);
    await host.targets();

    expect(registry.listings).toBe(1);
  });

  it.each([
    [
      "an operation that does not parse",
      { operation: "worktree list" },
      "invalid_operation",
      INVALID_OPERATION_WORDS,
    ],
    [
      "arguments of the wrong shape",
      { args: ["p"] },
      "invalid_arguments",
      INVALID_RUN_ARGUMENTS_WORDS,
    ],
    ["a target the caller may not use", { target: "beta" }, "unknown_target", UNKNOWN_TARGET_WORDS],
  ])("refuses %s before the gate", async (_case, change, code, message) => {
    const gate = new FakePolicyGate(ANSWERS);
    const host = hostWith(gate, new FakeTargetRegistry([pairedTarget("alpha")]));

    const answer = await host.run(
      { target: "alpha", operation: "cli:worktree list", ...change },
      contextWith(1_000),
    );

    expect(answer).toEqual({ status: "refused", code, message });
    expect(gate.calls).toEqual([]);
  });

  it("answers a failed listing in fixed words", async () => {
    const host = hostWith(new FakePolicyGate(ANSWERS), new CountingRegistry([], 1));

    const answer = await host.run(
      { target: "alpha", operation: "cli:worktree list" },
      contextWith(1),
    );

    expect(answer).toMatchObject({ status: "failed", code: "backend_unavailable" });
  });
});

describe("ExecuteHost.search and describe", () => {
  it("answer from the catalog without the gate", async () => {
    const gate = new FakePolicyGate(ANSWERS);
    const host = hostWith(gate, new FakeTargetRegistry([]));

    const search = await host.search({ query: "list worktrees", options: { limit: 1 } });
    const described = await host.describe({ operation: "cli:worktree list" });

    expect(search).toMatchObject({
      status: "succeeded",
      value: [{ operation: "cli:worktree list" }],
    });
    expect(described).toMatchObject({
      status: "succeeded",
      value: { address: "cli:worktree list" },
    });
    expect(gate.calls).toEqual([]);
  });
});
