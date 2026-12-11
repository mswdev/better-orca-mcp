import { findLocalPathFlags } from "./local-path-flags.js";
import type { OperationClass } from "./operation.js";

/**
 * How the CLI backend treats each command, copied from `src/backend/` because the catalog sits
 * below the backend in the layer order and cannot import it. `backend-handling.test.ts` runs the
 * backend's own `planCliCall` over every command at the pin and fails when the two disagree.
 *
 * Sources: `PINNING_ROWS` and `ORCHESTRATION_SENDER_LABEL` in `src/backend/cli/routed/command-pinning.ts`, `planCliCall` in
 * `src/backend/cli/routed/call-plan.ts`, `TARGET_SELECTION_FLAGS` in `src/backend/request.ts` and
 * `BACKEND_OWNED_FLAGS` in `src/backend/cli/argument-rendering.ts`.
 */

/** Commands the backend always refuses: Orca runs them before its argument parser. */
export const BACKEND_REFUSED_COMMANDS: readonly string[] = [
  "agent-teams-tmux",
  "claude-teams",
  "mcp stdio-bridge",
];

/** Flags only the backend chooses: they pick a runtime, a profile or an execution host. */
export const TARGET_SELECTION_FLAG_NAMES: readonly string[] = [
  "environment",
  "pairing-code",
  "host",
  "project-host-setup",
  "parent-environment",
  "include-remote",
  "on",
  "on-client",
];

/** Flags the backend sets itself on every call, or that change the answer it parses. */
export const BACKEND_OWNED_FLAG_NAMES: readonly string[] = ["json", "help", "full"];

/**
 * Flags the backend sets itself on one command and refuses from a caller: `--from` on
 * `orchestration send`, so the server sends mail as itself (`ORCHESTRATION_SENDER_LABEL` in
 * `src/backend/cli/routed/command-pinning.ts`).
 */
export const COMMAND_OWNED_FLAG_NAMES: Readonly<Record<string, readonly string[]>> = {
  "orchestration send": ["from"],
};

/**
 * Whether the backend sets a flag itself for a command and refuses it from a caller.
 *
 * @param command - A canonical command path.
 * @param flag - A flag name, without dashes.
 * @returns True for a flag the backend owns on every command, or on this one.
 */
export function isBackendOwnedFlag(command: string, flag: string): boolean {
  return (
    BACKEND_OWNED_FLAG_NAMES.includes(flag) ||
    (COMMAND_OWNED_FLAG_NAMES[command] ?? []).includes(flag)
  );
}

/** The class that the backend refuses on a paired target. */
const ACTS_ON_THIS_MACHINE: OperationClass = "self";
/** Commands under this word get `--full` from the backend. */
const FULL_RECORD_FAMILY = "orchestration";
/** Commands whose parent the backend pins. */
const PARENT_PINNED_COMMANDS: readonly string[] = ["worktree create", "worktree set"];

/** What the backend does with one command. */
export interface BackendHandling {
  /** True when every call is refused. */
  readonly alwaysRefused: boolean;
  /** True when calls to a paired target are refused, because the command acts on this machine. */
  readonly refusedOnPairedTargets: boolean;
  /** Arguments the backend refuses for this command, in words. */
  readonly refusedArguments: readonly string[];
  /** Flags the backend adds to every call of this command, besides `--json` and routing. */
  readonly addedFlags: readonly string[];
}

/** The argument refusals that apply to one command. */
function refusedArgumentsOf(command: string, hasPinnedFileFlag: boolean): string[] {
  const refusals: string[] = [];
  if (command === "worktree ps") {
    refusals.push("--since, which lists other targets too");
  }
  if (command === "get") {
    refusals.push("--what cdp-url, which returns the address that controls the browser");
  }
  if (PARENT_PINNED_COMMANDS.includes(command)) {
    refusals.push("--parent-worktree that is empty, active or current");
  }
  if (hasPinnedFileFlag) {
    refusals.push("--file and --<name>-file on a paired target");
  }
  const localPathFlags = findLocalPathFlags(command).map((row) => `--${row.flag}`);
  if (localPathFlags.length > 0) {
    refusals.push(
      `on a paired target, the flags that open a path on this server, also as positionals: ${localPathFlags.join(", ")}`,
    );
  }
  for (const flag of COMMAND_OWNED_FLAG_NAMES[command] ?? []) {
    refusals.push(`--${flag}, which the server sets itself`);
  }
  return refusals;
}

/** The flags the backend adds to one command. */
function addedFlagsOf(command: string): string[] {
  if (command === "worktree create") {
    return ["--no-parent, when no parent is named"];
  }
  const owned = (COMMAND_OWNED_FLAG_NAMES[command] ?? []).map(
    (flag) => `--${flag} with the server's own value`,
  );
  return command.split(" ")[0] === FULL_RECORD_FAMILY ? [...owned, "--full"] : owned;
}

/**
 * Describes how the backend treats a command.
 *
 * @param command - A canonical command path or pre-parser entry point.
 * @param operationClass - Its class, or undefined when unclassified.
 * @param hasPinnedFileFlag - Whether it accepts `--file` or a `--<name>-file` flag.
 * @returns The backend's handling.
 */
export function describeBackendHandling(
  command: string,
  operationClass: OperationClass | undefined,
  hasPinnedFileFlag: boolean,
): BackendHandling {
  return {
    alwaysRefused: BACKEND_REFUSED_COMMANDS.includes(command),
    refusedOnPairedTargets: operationClass === ACTS_ON_THIS_MACHINE,
    refusedArguments: refusedArgumentsOf(command, hasPinnedFileFlag),
    addedFlags: addedFlagsOf(command),
  };
}
