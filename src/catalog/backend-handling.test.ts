import { describe, expect, it } from "vitest";
import { BACKEND_OWNED_FLAGS } from "../backend/cli/argument-rendering.js";
import { planCliCall } from "../backend/cli/routed/call-plan.js";
import { ORCHESTRATION_SENDER_LABEL } from "../backend/cli/routed/command-pinning.js";
import type { CliFlags } from "../backend/request.js";
import { TARGET_SELECTION_FLAGS } from "../backend/request.js";
import { createLocalTarget, createPairedTarget, type Target } from "../fleet/target.js";
import {
  BACKEND_OWNED_FLAG_NAMES,
  BACKEND_REFUSED_COMMANDS,
  COMMAND_OWNED_FLAG_NAMES,
  describeBackendHandling,
  isBackendOwnedFlag,
  TARGET_SELECTION_FLAG_NAMES,
} from "./backend-handling.js";
import { getClassificationLookup, isSelfOperation } from "./classification-lookup.js";
import { getCliCatalog } from "./cli-catalog.js";
import { isBackendPinnedFileFlag } from "./local-path-flags.js";

const LOCAL = createLocalTarget();
const PAIRED = createPairedTarget({ name: "paired", environmentName: "Paired Server" });
const catalog = getCliCatalog();
const lookup = getClassificationLookup();
const NAMES = [
  ...catalog.commands.map((command) => command.name),
  ...catalog.document.cli.preParserEntryPoints.map((point) => point.name),
];

/** The argument list the backend plans, or undefined when it refuses the call. */
function plan(
  target: Target,
  command: string,
  flags: CliFlags = {},
): readonly string[] | undefined {
  try {
    const args = { kind: "cli", positionals: [], flags } as const;
    return planCliCall(
      { target, operation: { surface: "cli", name: command }, args },
      isSelfOperation,
    ).argv;
  } catch {
    return undefined;
  }
}

/** The catalog's description of a command. */
function handlingOf(command: string) {
  const flags = catalog.findCommand(command)?.flags ?? [];
  return describeBackendHandling(
    command,
    lookup.lookup({ surface: "cli", name: command }),
    flags.some((flag) => isBackendPinnedFileFlag(flag.name)),
  );
}

describe("describeBackendHandling", () => {
  it("matches the backend's refusals for every command with no arguments", () => {
    const mismatched = NAMES.filter((name) => {
      const handling = handlingOf(name);
      const refusedHere = plan(LOCAL, name) === undefined;
      const refusedPaired = plan(PAIRED, name) === undefined;
      return (
        refusedHere !== handling.alwaysRefused ||
        refusedPaired !== (handling.alwaysRefused || handling.refusedOnPairedTargets)
      );
    });

    expect(mismatched).toEqual([]);
  });

  it("matches the flags the backend adds to every command", () => {
    const mismatched = NAMES.filter((name) => {
      const argv = plan(LOCAL, name) ?? [];
      const added = handlingOf(name).addedFlags;
      return (
        argv.includes("--full") !== added.includes("--full") ||
        argv.includes("--no-parent") !== added.some((flag) => flag.startsWith("--no-parent")) ||
        argv.some((token) => token.startsWith("--from=")) !==
          added.some((flag) => flag.startsWith("--from"))
      );
    });

    expect(mismatched).toEqual([]);
  });

  it("matches the backend's argument refusals", () => {
    expect(plan(LOCAL, "worktree ps", { since: "1h" })).toBeUndefined();
    expect(plan(LOCAL, "worktree create", { "parent-worktree": "current" })).toBeUndefined();
    expect(plan(LOCAL, "worktree set", { "parent-worktree": "active" })).toBeUndefined();
    expect(plan(PAIRED, "jira create", { "body-file": "notes.md" })).toBeUndefined();
    expect(plan(LOCAL, "jira create", { "body-file": "notes.md" })).toBeDefined();
    expect(handlingOf("worktree ps").refusedArguments).toEqual([
      "--since, which lists other targets too",
    ]);
    expect(handlingOf("worktree set").refusedArguments).toEqual([
      "--parent-worktree that is empty, active or current",
    ]);
    expect(handlingOf("jira create").refusedArguments).toEqual([
      "--file and --<name>-file on a paired target",
      "on a paired target, the flags that open a path on this server, also as positionals: --body-file",
    ]);
    expect(plan(LOCAL, "get", { what: "cdp-url" })).toBeUndefined();
    expect(plan(LOCAL, "get", { what: "url" })).toBeDefined();
    expect(handlingOf("get").refusedArguments).toEqual([
      "--what cdp-url, which returns the address that controls the browser",
    ]);
    expect(plan(LOCAL, "exec", { command: "get cdp-url" })).toBeUndefined();
    expect(plan(LOCAL, "exec", { command: "get url" })).toBeDefined();
    expect(handlingOf("exec").refusedArguments).toEqual([
      "--command that holds cdp-url anywhere, which returns the address that controls the browser",
    ]);
    expect(handlingOf("status").refusedArguments).toEqual([]);
  });

  it("matches the backend on which commands take a caller's --from", () => {
    // A command refused on every call is refused with or without --from.
    const takingFrom = NAMES.filter(
      (name) =>
        !BACKEND_REFUSED_COMMANDS.includes(name) &&
        catalog.findCommand(name)?.flags.some((flag) => flag.name === "from"),
    );

    const mismatched = takingFrom.filter(
      (name) =>
        (plan(LOCAL, name, { from: "term_x" }) === undefined) !== isBackendOwnedFlag(name, "from"),
    );

    expect(takingFrom.length).toBeGreaterThan(1);
    expect(mismatched).toEqual([]);
    expect(plan(LOCAL, "orchestration send", { to: "term_x" })).toContain(
      `--from=${ORCHESTRATION_SENDER_LABEL}`,
    );
    expect(handlingOf("orchestration send").refusedArguments).toContain(
      "--from, which the server sets itself",
    );
  });

  it("names only commands and flags of the catalog as command-owned", () => {
    const unknown = Object.entries(COMMAND_OWNED_FLAG_NAMES).filter(
      ([command, flags]) =>
        !flags.every((flag) => catalog.findCommand(command)?.flags.some((f) => f.name === flag)),
    );

    expect(unknown).toEqual([]);
  });

  it("keeps its flag lists equal to the backend's", () => {
    expect([...TARGET_SELECTION_FLAG_NAMES].sort()).toEqual([...TARGET_SELECTION_FLAGS].sort());
    expect([...BACKEND_OWNED_FLAG_NAMES].sort()).toEqual([...BACKEND_OWNED_FLAGS].sort());
    expect(BACKEND_REFUSED_COMMANDS.every((name) => plan(LOCAL, name) === undefined)).toBe(true);
  });
});
