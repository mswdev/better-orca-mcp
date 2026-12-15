import { describe, expect, it } from "vitest";
import type { OperationAddress } from "../../../catalog/operation.js";
import type { ExecutionHost } from "../../../fleet/execution-host.js";
import { createLocalTarget, createPairedTarget, type Target } from "../../../fleet/target.js";
import { parseLikeOrca } from "../../../test-support/orca-argument-parser.js";
import { isOrcaBackendError } from "../../errors.js";
import type { CliArgs, CliFlags } from "../../request.js";
import { type ActsOnThisMachine, type CliCall, planCliCall } from "./call-plan.js";

const PAIRED = createPairedTarget({ name: "harness", environmentName: "Harness Server" });
const LOCAL = createLocalTarget();

/** A fake of the catalog's predicate: these commands act on this machine. */
const ACTS_ON_THIS_MACHINE: ActsOnThisMachine = (operation: OperationAddress) =>
  ["environment", "environment list", "host list", "agent-context"].includes(operation.name);

/** A routed call. */
function call(name: string, args: Partial<CliArgs> = {}, target: Target = PAIRED): CliCall {
  return {
    target,
    operation: { surface: "cli", name },
    args: { kind: "cli", positionals: [], flags: {}, ...args },
  };
}

/** The error code planning throws. */
function refusal(planned: CliCall): string | undefined {
  try {
    planCliCall(planned, ACTS_ON_THIS_MACHINE);
    return undefined;
  } catch (error) {
    return isOrcaBackendError(error) ? error.code : "unexpected";
  }
}

describe("planCliCall", () => {
  it("renders command, positionals, flags, --json and the paired routing flag in order", () => {
    const planned = call("terminal send", {
      positionals: ["extra"],
      flags: { terminal: "term_1", text: "hi" },
    });

    const plan = planCliCall(planned, ACTS_ON_THIS_MACHINE);

    expect(plan.argv).toEqual([
      "terminal",
      "send",
      "extra",
      "--terminal=term_1",
      "--text=hi",
      "--json",
      "--environment=Harness Server",
    ]);
    expect(plan.queueKey).toBe("harness");
    expect(plan.context).toEqual({ target: "harness", operation: planned.operation });
  });

  it("marks a call that waits on purpose, by its command, its positionals or its flags", () => {
    const plans = [
      call("agent wait"),
      call("agent", { positionals: ["wait"] }),
      call("orchestration check", { flags: { wait: true } }),
      call("worktree list"),
    ].map((planned) => planCliCall(planned, ACTS_ON_THIS_MACHINE));

    expect(plans.map((plan) => plan.isLongWait)).toEqual([true, true, true, false]);
  });

  it("pins the local target to the local runtime", () => {
    const plan = planCliCall(call("worktree list", {}, LOCAL), ACTS_ON_THIS_MACHINE);

    expect(plan.argv).toEqual(["worktree", "list", "--json", "--environment=local"]);
    expect(plan.queueKey).toBe("local");
  });

  it("refuses operations that act on this machine for a paired target, before running", () => {
    expect(refusal(call("environment list"))).toBe("not_supported");
    expect(refusal(call("host list"))).toBe("not_supported");
    expect(refusal(call("environment", { positionals: ["list"] }))).toBe("not_supported");
  });

  it("checks the predicate against command words reached through positionals", () => {
    expect(refusal(call("host", { positionals: ["list"] }))).toBe("not_supported");
  });

  it("never adds a routing flag to the environment family on the local target", () => {
    const list = planCliCall(call("environment list", {}, LOCAL), ACTS_ON_THIS_MACHINE);
    const show = planCliCall(call("environment show", {}, LOCAL), () => false);

    expect(list.argv).toEqual(["environment", "list", "--json"]);
    expect(show.argv).toEqual(["environment", "show", "--json"]);
  });

  it("adds no routing flag to other local commands that act on this machine", () => {
    const plan = planCliCall(call("host list", {}, LOCAL), ACTS_ON_THIS_MACHINE);

    expect(plan.argv).toEqual(["host", "list", "--json"]);
  });

  it("appends pinned tokens", () => {
    const plan = planCliCall(
      call("worktree create", { flags: { name: "x" } }),
      ACTS_ON_THIS_MACHINE,
    );

    expect(plan.argv).toContain("--no-parent");
  });

  it.each<[string, ExecutionHost]>([
    ["--host=local", { kind: "local" }],
    ["--host=ssh:ssh-1700000000000-abc123", { kind: "ssh", id: "ssh-1700000000000-abc123" }],
  ])("renders %s only from the typed execution host", (token, executionHost) => {
    const plan = planCliCall(call("worktree list", { executionHost }), ACTS_ON_THIS_MACHINE);

    expect(plan.argv.at(-1)).toBe(token);
  });

  it("refuses an execution host that formatExecutionHostFlag rejects", () => {
    const runtimeHost = { kind: "runtime", id: "other" } as unknown as ExecutionHost;
    const ownedHost: ExecutionHost = { kind: "ssh", id: "runtime-ssh-1" };

    expect(refusal(call("worktree list", { executionHost: runtimeHost }))).toBe(
      "invalid_arguments",
    );
    expect(refusal(call("worktree list", { executionHost: ownedHost }))).toBe("invalid_arguments");
  });

  it.each(["https://orca.example.com", "orca://pair?code=fake"])(
    "refuses a call whose whole command is the lone link %s",
    (link) => {
      expect(refusal(call(link))).toBe("invalid_arguments");
    },
  );

  it("allows a link as one argument among others", () => {
    const plan = planCliCall(
      call("terminal send", { flags: { text: "https://orca.example.com" } }),
      ACTS_ON_THIS_MACHINE,
    );

    expect(plan.argv).toContain("--text=https://orca.example.com");
  });

  it("refuses selection flags smuggled in by a cast", () => {
    const flags = { environment: "other" } as unknown as CliFlags;

    expect(refusal(call("worktree list", { flags }))).toBe("target_selection_rejected");
  });

  it("refuses a selection flag on a command the catalog does not have", () => {
    const flags = { environment: "other" } as unknown as CliFlags;

    expect(refusal(call("not-a-command", { flags }, createLocalTarget()))).toBe(
      "target_selection_rejected",
    );
  });
});

describe("planCliCall: what Orca's parser reads back", () => {
  it.each([
    ["a value starting --environment", "--environment=never-paired"],
    ["a value with a space", "--environment never-paired"],
    ["a pairing link as a value", "orca://pair?code=fake"],
  ])("routes %s only to the chosen environment", (_label, text) => {
    const plan = planCliCall(call("terminal send", { flags: { text } }), ACTS_ON_THIS_MACHINE);

    const parsed = parseLikeOrca(plan.argv);

    expect(parsed.flags.get("environment")).toBe("Harness Server");
    expect(parsed.flags.get("text")).toBe(text);
    expect(parsed.flags.has("pairing-code")).toBe(false);
    expect(parsed.commandPath).toEqual(["terminal", "send"]);
  });

  it("refuses a positional that Orca would read as a selection flag", () => {
    expect(refusal(call("terminal send", { positionals: ["--environment=other"] }))).toBe(
      "invalid_arguments",
    );
  });

  it("keeps the routing flag last, so it wins even if a caller value were read as a flag", () => {
    const plan = planCliCall(
      call("terminal send", { flags: { enter: true } }),
      ACTS_ON_THIS_MACHINE,
    );

    const parsed = parseLikeOrca(plan.argv, new Set(["enter"]));

    expect(parsed.flags.get("enter")).toBe(true);
    expect(parsed.flags.get("json")).toBe(true);
    expect(parsed.flags.get("environment")).toBe("Harness Server");
  });

  it("never lets the local target's argv name another environment", () => {
    const plan = planCliCall(
      call("terminal send", { flags: { text: "--environment=harness" } }, LOCAL),
      ACTS_ON_THIS_MACHINE,
    );

    expect(parseLikeOrca(plan.argv).flags.get("environment")).toBe("local");
  });
});
