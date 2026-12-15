import { isRefusedValue, type RefusedValueRule } from "./_shared/rpc-backend-handling.js";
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

/** A command the backend refuses on every call, whatever its arguments. */
export interface BackendRefusedCommand {
  /** The canonical command path, or a pre-parser entry point. */
  readonly command: string;
  /** Why, and what to use instead, as the policy gate and `orca_describe` state it. */
  readonly refusal: string;
  /** Where Orca does what makes it refused, at the pinned commit. */
  readonly source: string;
}

/** Why the backend refuses the entry points Orca runs before its argument parser. */
const PRE_PARSER_REFUSAL =
  "Orca runs this command outside its argument parser; the backend refuses it.";
/** Where Orca branches to them before parsing. */
const PRE_PARSER_SOURCE = "src/cli/index.ts:15,27; src/cli/cli-main.ts:66-73";

/**
 * Commands the backend refuses on every call. Only the command itself is refused: a longer path
 * under it, such as `pair devices` or `serve service install`, is another command with its own
 * handling.
 */
export const BACKEND_REFUSED_COMMAND_ROWS: readonly BackendRefusedCommand[] = [
  { command: "agent-teams-tmux", refusal: PRE_PARSER_REFUSAL, source: PRE_PARSER_SOURCE },
  { command: "claude-teams", refusal: PRE_PARSER_REFUSAL, source: PRE_PARSER_SOURCE },
  { command: "mcp stdio-bridge", refusal: PRE_PARSER_REFUSAL, source: PRE_PARSER_SOURCE },
  {
    command: "orchestration approve",
    refusal:
      "This server allows an approval only through orca_agent_respond, which shows the approval and checks it; refusing a worker's prompt stays possible with `cli:orchestration deny`.",
    source:
      "src/cli/specs/orchestration-worker-specs.ts:107-119; src/main/runtime/rpc/methods/orchestration/access/worker-approval-access.ts:33-60",
  },
  {
    command: "pair",
    refusal:
      "It mints a pairing offer whose code this server never shows, so the offer would stay live with nobody able to use it. Run `orca pair` on that machine itself; pair devices and pair revoke still run here.",
    source:
      "src/cli/specs/pair.ts:6-36; src/cli/server/pair.ts:87-113; src/main/runtime/rpc/methods/pairing/pairing.ts:49",
  },
  {
    command: "serve",
    refusal:
      "It starts an Orca server in the foreground, which a call with a time limit cannot keep running, and unless --no-pairing it mints a pairing offer whose link this server never shows. Run `orca serve`, and `orca serve --reclaim-stale-lock`, on that machine itself; the serve subcommands, such as serve service install, still run here.",
    source:
      "src/cli/specs/serve.ts:6,29,35-39; src/cli/runtime/commands/cli-lifecycle-handlers.ts:90-110,114,143-157; src/main/server/serve-pairing-readiness.ts:19-30",
  },
];

/** The command paths of {@link BACKEND_REFUSED_COMMAND_ROWS}. */
export const BACKEND_REFUSED_COMMANDS: readonly string[] = BACKEND_REFUSED_COMMAND_ROWS.map(
  (row) => row.command,
);

/**
 * Why the backend refuses every call of a command, and what to use instead.
 *
 * @param command - A canonical command path or pre-parser entry point.
 * @returns The refusal, or undefined when the command is not refused whole.
 */
export function findBackendRefusal(command: string): string | undefined {
  return BACKEND_REFUSED_COMMAND_ROWS.find((row) => row.command === command)?.refusal;
}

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

/** A flag value one command refuses: the policy gate refuses it first, the backend again. */
export interface CliRefusedFlagValue extends Pick<RefusedValueRule, "values" | "match"> {
  /** The canonical command path. */
  readonly command: string;
  /** The flag, without dashes. */
  readonly flag: string;
  /** The refusal as `orca_describe` states it. */
  readonly described: string;
  /** Where Orca reads the value, at the pinned commit. */
  readonly source: string;
}

/** What the browser's debugging address carries, said once for every rule that refuses it. */
const DEBUGGING_ADDRESS_REASON = "which returns the address that controls the browser";

/**
 * Flag values the server refuses, compared as `comparableValue` reads them (lower case, letters
 * and digits only), so no spelling, quoting or escaping gets past. Both return the address of the
 * browser's debugging proxy, a loopback address whose path is the token that controls the browser:
 * `get --what cdp-url`, and agent-browser's own `get cdp-url` anywhere in `exec --command`.
 */
export const CLI_REFUSED_FLAG_VALUES: readonly CliRefusedFlagValue[] = [
  {
    command: "get",
    flag: "what",
    values: ["cdpurl"],
    match: "whole",
    described: `--what cdp-url, ${DEBUGGING_ADDRESS_REASON}`,
    source:
      "src/cli/browser/browser-interact.ts:191; src/main/orcad/browser-providers/chromium/external-chromium-page-cdp.ts:44; src/main/browser/cdp/transport/cdp-ws-proxy.ts:29,183",
  },
  {
    command: "exec",
    flag: "command",
    values: ["cdpurl"],
    match: "anywhere",
    described: `--command that holds cdp-url anywhere, ${DEBUGGING_ADDRESS_REASON}`,
    source:
      "src/cli/specs/browser-advanced.ts (exec); src/main/browser/agent-browser/agent-browser-bridge.ts:259; src/main/browser/agent-browser/protocol/agent-browser-passthrough-arguments.ts:157",
  },
];

/**
 * The refused flag values one call of a command sends.
 *
 * @param command - The canonical command path.
 * @param flags - The call's flags by name; a flag's value is a string, a list or `true`.
 * @returns The rules a value of this call matches.
 */
export function findRefusedFlagValues(
  command: string,
  flags: Readonly<Record<string, unknown>>,
): CliRefusedFlagValue[] {
  return CLI_REFUSED_FLAG_VALUES.filter(
    (rule) =>
      rule.command === command &&
      stringValuesOf(flags[rule.flag]).some((value) => isRefusedValue(rule, value)),
  );
}

/** The string values of one flag: none for a switch or an absent flag. */
function stringValuesOf(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}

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
  /**
   * For a command refused on every call: why, and what to use instead. A runtime method states its
   * whole-call refusal in {@link BackendHandling.refusedArguments} instead.
   */
  readonly refusal?: string;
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
  for (const rule of CLI_REFUSED_FLAG_VALUES.filter((each) => each.command === command)) {
    refusals.push(rule.described);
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
  const refusal = findBackendRefusal(command);
  return {
    alwaysRefused: refusal !== undefined,
    ...(refusal === undefined ? {} : { refusal }),
    refusedOnPairedTargets: operationClass === ACTS_ON_THIS_MACHINE,
    refusedArguments: refusedArgumentsOf(command, hasPinnedFileFlag),
    // A refused command is never sent, so nothing is added to it.
    addedFlags: refusal === undefined ? addedFlagsOf(command) : [],
  };
}
