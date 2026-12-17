import { findLocalPathUses } from "../../../catalog/arguments/local-path-uses.js";
import { resolveDispatchedCommand } from "../../../catalog/arguments/positional-resolution.js";
import {
  CLI_REFUSED_FLAG_VALUES,
  type CliRefusedFlagValue,
  findRefusedFlagValues,
} from "../../../catalog/backend-handling.js";
import { getCliCatalog } from "../../../catalog/cli-catalog.js";
import type { TargetKind } from "../../../fleet/target.js";
import { type CallContext, callError } from "../../_shared/error-shaping.js";
import type { OrcaBackendErrorCode } from "../../errors.js";
import type { CliFlags } from "../../request.js";
import { renderFlag } from "../argument-rendering.js";
import { REFUSED_COMMANDS } from "./refused-commands.js";

/**
 * The per-command pinning table: command options that would reach past the chosen target, or
 * that the CLI's output depends on, fixed per command. Each row names the Orca source (pinned
 * commit) that makes it necessary.
 *
 * Checked and needing no row: `worktree create --project` alone cannot place work on another
 * runtime. The CLI picks its connection only from `--environment`, `--pairing-code` and `--host`
 * (`src/cli/cli-main.ts`); `--project` resolves a setup through that same connection
 * (`resolveProjectCreateTarget` in `src/cli/workspaces/worktree-project-target.ts`), and the
 * target refuses a setup on another runtime (`ExecutionHostNotDispatchableError`,
 * `src/main/runtime/workspaces/creation/workspace-creation.ts:164-166`). `--agent` launches take
 * the same path (`src/main/runtime/rpc/methods/agent-launch/agent-launch-worktree-creation.ts:80`).
 */

/**
 * The sender label on all mail this server sends with `orchestration send`. The backend sets
 * `--from` to it on every send and refuses a caller's own `--from`, so the server always sends mail
 * as itself and never as another agent. The label carries no Orca address prefix, so it names no
 * terminal, chat or bot.
 */
export const ORCHESTRATION_SENDER_LABEL = "better-orca-mcp";

/** What the table needs to know about a call. */
export interface PinningInput {
  /** Every command path Orca might dispatch (see `commandCandidates`). */
  readonly candidates: readonly string[];
  /** The operation's words followed by the caller's positionals, as Orca reads them. */
  readonly words: readonly string[];
  /** The caller's flags. */
  readonly flags: CliFlags;
  /** Whether the call goes to the local runtime or a paired one. */
  readonly targetKind: TargetKind;
}

/** What a row does to a call. */
type PinningEffect =
  | { readonly kind: "keep" }
  | { readonly kind: "add"; readonly tokens: readonly string[] }
  | { readonly kind: "refuse"; readonly code: OrcaBackendErrorCode; readonly message: string };

/** One row. */
interface PinningRow {
  /** The command path the row applies to, or {@link EVERY_COMMAND}. */
  readonly command: string;
  /** Orca reference (pinned commit). */
  readonly source: string;
  readonly pin: (input: PinningInput) => PinningEffect;
}

/** A row's `command` that matches every call. */
const EVERY_COMMAND = "*";
const KEEP: PinningEffect = { kind: "keep" };
/** `--parent-worktree` values that mean "the caller's own workspace", always on this machine. */
const CALLER_RELATIVE_PARENTS: ReadonlySet<string> = new Set(["active", "current"]);
/** Flags that read a file from the machine running the CLI. */
const FILE_FLAG_NAME = "file";
const FILE_FLAG_SUFFIX = "-file";

/** A row that refuses a call. */
function refuse(code: OrcaBackendErrorCode, message: string): PinningEffect {
  return { kind: "refuse", code, message };
}

/**
 * Every value a flag renders as: a list gives one token per item and none for an empty list.
 * Orca keeps the last occurrence of a non-repeatable flag, so every item is checked, not one.
 */
function flagValues(flags: CliFlags, name: string): ReadonlyArray<string | true> {
  const value = flags[name];
  if (value === undefined) {
    return [];
  }
  return typeof value === "object" ? value : [value];
}

/** True for a `--parent-worktree` value that names no workspace of the target. */
function isUnusableParent(value: string | true): boolean {
  if (value === true) {
    return true;
  }
  const parent = value.trim().toLowerCase();
  return parent === "" || CALLER_RELATIVE_PARENTS.has(parent);
}

/**
 * Refuses a caller-relative, empty or valueless parent: `active` and `current` always resolve
 * on this machine's own Orca, and a parent Orca reads as missing would be inferred here too.
 */
function refuseUnusableParent(input: PinningInput): PinningEffect {
  return flagValues(input.flags, "parent-worktree").some(isUnusableParent)
    ? refuse("invalid_arguments", "--parent-worktree must name a workspace of the target.")
    : KEEP;
}

/** True when the rendered flags name no parent and do not already pass `--no-parent`. */
function needsNoParent(flags: CliFlags): boolean {
  return (
    flagValues(flags, "parent-worktree").length === 0 &&
    !flagValues(flags, "no-parent").includes(true)
  );
}

/** True for a flag that reads a local file (`--file`, `--body-file`, `--text-file`, ...). */
function isFileFlag(name: string): boolean {
  return name === FILE_FLAG_NAME || name.endsWith(FILE_FLAG_SUFFIX);
}

/** Separates the words of a command path. */
const WORD_SEPARATOR = " ";

/**
 * Refuses a flag value the catalog's `CLI_REFUSED_FLAG_VALUES` names for the row's command: today
 * the browser's debugging address, asked for by `get --what cdp-url` or by `get cdp-url` anywhere
 * in `exec --command`. The policy gate refuses the same values first; this keeps the backend safe
 * for any caller. A repeated flag is refused if any of its values matches.
 */
function refuseFlagValue(rule: CliRefusedFlagValue, input: PinningInput): PinningEffect {
  return findRefusedFlagValues(rule.command, input.flags).includes(rule)
    ? refuse(
        "not_supported",
        "This server does not hand out browser-control addresses; drive the browser through Orca's browser commands.",
      )
    : KEEP;
}

/**
 * The local-path flags (`LOCAL_PATH_FLAGS` in the catalog) a call would use if Orca dispatched one
 * candidate: the flags it passes, and the ones the words after the candidate's path fill as
 * positionals. A candidate the catalog does not have uses none.
 */
function localPathUsesOf(candidate: string, input: PinningInput): string[] {
  const command = getCliCatalog().findCommand(candidate);
  if (command === undefined) {
    return [];
  }
  const positionals = input.words.slice(candidate.split(WORD_SEPARATOR).length);
  return findLocalPathUses(command, { positionals, flags: input.flags });
}

/**
 * Refuses, on a paired target, a call that makes the CLI open a path on this machine: every flag
 * of the catalog's local-path list, and every positional that fills one, checked against each
 * command Orca might dispatch. The policy gate refuses the same calls first; this keeps the
 * backend safe for any caller.
 */
function refuseLocalPathsOnPaired(input: PinningInput): PinningEffect {
  if (input.targetKind !== "paired") {
    return KEEP;
  }
  const opensLocalPath = input.candidates.some(
    (candidate) => localPathUsesOf(candidate, input).length > 0,
  );
  return opensLocalPath
    ? refuse("invalid_arguments", "This call opens a file on this server, not on the target.")
    : KEEP;
}

const PINNING_ROWS: readonly PinningRow[] = [
  ...["mcp stdio-bridge", "agent-teams-tmux", "claude-teams"].map((command) => ({
    command,
    source: "src/cli/index.ts:15,27; src/cli/cli-main.ts:66-73",
    // These run before Orca's parser: no --json envelope and no --environment routing.
    pin: () => refuse("not_supported", "This command bypasses Orca's command parser."),
  })),
  // Refused whole, but only when Orca would dispatch the command itself: a longer path under it,
  // such as `serve service install`, shares its candidates and is not refused here.
  ...REFUSED_COMMANDS.map((row) => ({
    command: row.command,
    source: row.source,
    pin: (input: PinningInput) =>
      resolveDispatchedCommand(input.words)?.command.name === row.command
        ? refuse("not_supported", row.message)
        : KEEP,
  })),
  // The debugging address carries the token that controls the browser.
  ...CLI_REFUSED_FLAG_VALUES.map((rule) => ({
    command: rule.command,
    source: rule.source,
    pin: (input: PinningInput) => refuseFlagValue(rule, input),
  })),
  {
    command: "worktree ps",
    source: "src/cli/workspaces/worktree-ps.ts:24-35; src/cli/workspaces/worktree-ps-fleet.ts:1-3",
    // --since also lists every other saved environment, so it would reach other targets.
    pin: (input) =>
      input.flags.since === undefined
        ? KEEP
        : refuse("invalid_arguments", "--since lists other targets too; list each target."),
  },
  {
    command: "worktree create",
    source:
      "src/cli/workspaces/worktree-parent-environment.ts:27-28,102; src/cli/workspaces/worktree-create-parent-selector.ts:27-33",
    pin: refuseUnusableParent,
  },
  {
    command: "worktree set",
    source:
      "src/cli/workspaces/worktree-parent-environment.ts:27-28,102; src/cli/specs/worktree-set.ts",
    pin: refuseUnusableParent,
  },
  {
    command: "worktree create",
    source:
      "src/cli/workspaces/worktree-parent-fields.ts:69-79; src/cli/specs/worktree-create.ts:41",
    // With no parent named, a paired call dials this machine's own Orca to infer one. Decided on
    // the rendered values: an empty list renders nothing. `--no-parent=<value>` is refused by
    // Orca's parser before dispatch (src/cli/arguments/args.ts:273-275), and a trailing bare
    // `--no-parent` wins over it anyway.
    pin: (input) =>
      needsNoParent(input.flags) ? { kind: "add", tokens: [renderFlag("no-parent", true)] } : KEEP,
  },
  {
    command: "orchestration send",
    source:
      "src/cli/specs/orchestration-send-spec.ts:12; src/main/runtime/rpc/methods/orchestration/messaging/send-methods.ts:45-51; src/main/runtime/rpc/methods/orchestration/runs/run-scope.ts (assertCallerHandleMatchesEvidence)",
    // The runtime takes the sender from --from and checks it only against caller evidence, which
    // the CLI builds from ambient variables this backend withholds: a caller's --from would send as
    // any agent, for example a worker's worker_done. The server sends as itself instead.
    pin: (input) =>
      input.flags.from === undefined
        ? { kind: "add", tokens: [renderFlag("from", ORCHESTRATION_SENDER_LABEL)] }
        : refuse("invalid_arguments", "--from is set by this server, which sends mail as itself."),
  },
  {
    command: "orchestration",
    source: "src/cli/specs/index.ts:67; src/cli/specs/orchestration-full-record-flag.ts",
    // Without --full, orchestration prints a reduced envelope.
    pin: () => ({ kind: "add", tokens: [renderFlag("full", true)] }),
  },
  {
    command: EVERY_COMMAND,
    source:
      "readTextOrFileFlag in src/cli/arguments/command-body-input.ts; src/cli/arguments/caller-file-path.ts",
    // A file flag reads the file on the machine running the CLI, not on the paired target.
    pin: (input) =>
      input.targetKind === "paired" && Object.keys(input.flags).some(isFileFlag)
        ? refuse("invalid_arguments", "File flags read this server's files; pass the text instead.")
        : KEEP,
  },
  {
    command: EVERY_COMMAND,
    source:
      "LOCAL_PATH_FLAGS in src/catalog/local-path-flags.ts (each row's own source); normalizeCommandPositionals in src/cli/arguments/args.ts",
    // Download, out, attach, path and dir flags open a path where the CLI runs, by flag or by
    // the positional Orca maps onto them.
    pin: refuseLocalPathsOnPaired,
  },
];

/**
 * Applies the pinning table to a call.
 *
 * @param input - The call's candidate commands, flags and target kind.
 * @param context - The call, for errors.
 * @returns Extra tokens to append, such as `--no-parent` or `--full`.
 * @throws OrcaBackendError when a row refuses the call.
 */
export function applyCommandPinning(input: PinningInput, context: CallContext): string[] {
  const tokens: string[] = [];
  const rows = PINNING_ROWS.filter(
    (row) => row.command === EVERY_COMMAND || input.candidates.includes(row.command),
  );
  for (const row of rows) {
    const effect = row.pin(input);
    if (effect.kind === "refuse") {
      throw callError(context, effect.code, effect.message);
    }
    if (effect.kind === "add") {
      tokens.push(...effect.tokens);
    }
  }
  return tokens;
}
