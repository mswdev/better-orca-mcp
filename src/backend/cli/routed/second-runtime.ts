import type { TargetInventory } from "../../../fleet/saved-target-registry.js";
import { LOCAL_TARGET_NAME, type TargetKind } from "../../../fleet/target.js";
import { type CallContext, callError } from "../../_shared/error-shaping.js";
import type { CliFlags } from "../../request.js";

/**
 * Commands that make Orca's CLI open a client to a second runtime besides the chosen target
 * (pinned commit). Each one runs only when every runtime it can reach is one this server serves;
 * otherwise the backend refuses it before the command is started.
 *
 * These refusals depend on configuration (the transport, `ORCA_MCP_TARGETS` and the saved
 * environments), so they live here alone: the policy gate allows the call, and the audit log
 * records it as one failed call. Every other runtime client the CLI builds is listed, with the
 * reason it needs no row, in `scripts/build-catalog/runtime-clients.ts`, which fails the catalog
 * check when Orca adds or removes one.
 */

/** What decides whether a second runtime is one this server serves. Built in `createOrcaAccess`. */
export interface ServedRuntimes {
  /**
   * Whether this machine's own Orca can be a target: in stdio mode only, as the registry's
   * `includeLocal`. Over HTTP the server's machine is a container, never one of the operator's.
   */
  readonly includesLocal: boolean;
  /** The operator's allow-list (`ORCA_MCP_TARGETS`); undefined allows every target. */
  readonly allowedTargets: readonly string[] | undefined;
  /**
   * The registry's inventory. Read only for a command that needs it, and only when an allow-list
   * is set: it starts `orca environment list`, which reads this machine's saved pairings.
   */
  readonly inventory: () => Promise<TargetInventory>;
}

/** What every runtime a command can reach must be for it to run. */
type SecondRuntimeNeed =
  /** This machine's own Orca, served and allowed as the `local` target. */
  | "local-served"
  /** Any saved environment: every one must have an allowed target. */
  | "every-environment-allowed";

/** One command that opens a second runtime. */
export interface SecondRuntimeRow {
  /** The command paths Orca dispatches to it, aliases included. */
  readonly commands: readonly string[];
  /** The kind of target on which it opens a second runtime; every kind when absent. */
  readonly targetKind?: TargetKind;
  /** A flag that keeps the command on the chosen target when every value it renders is non-blank. */
  readonly unlessFlag?: string;
  /** What the second runtime must be. */
  readonly need: SecondRuntimeNeed;
  /** Orca reference (pinned commit). */
  readonly source: string;
  /** This server's own refusal, with what to use instead. */
  readonly message: string;
}

/** The rows, one per command. */
export const SECOND_RUNTIME_ROWS: readonly SecondRuntimeRow[] = [
  {
    commands: ["terminal switch", "terminal focus"],
    targetKind: "paired",
    need: "local-served",
    source:
      "src/cli/terminals/terminal.ts:61-70,229; src/cli/terminals/paired-terminal-desktop-reveal.ts:8-30",
    // When the paired runtime does not confirm it showed the terminal, the CLI asks this
    // machine's own Orca to reveal it (terminal.reveal), which can move a window on its screen.
    message:
      "This server refuses terminal focus and terminal switch on a paired target unless it also serves this machine's Orca as the local target, because the Orca CLI can then move that Orca's window. Use rpc:terminal.focus with navigation \"host\", which acts on the target alone. Nothing was started.",
  },
  {
    commands: ["automations create"],
    targetKind: "local",
    // A bot's automation is written by the runtime the CLI chose (createBotAutomation). Orca
    // reads an empty --bot, or an empty last one, as no bot (getOptionalStringFlag in
    // src/cli/arguments/flags.ts:70-77; automation-bot-create.ts:211-228), so only non-blank
    // values exempt the call.
    unlessFlag: "bot",
    need: "every-environment-allowed",
    source:
      "src/cli/automations/automations.ts:131-171; src/cli/automations/automation-destination.ts:92-125",
    // For a project on a managed SSH host, the CLI writes the automation to that host's paired
    // Orca server instead of the local runtime.
    message:
      "This server refuses automations create on the local target unless ORCA_MCP_TARGETS allows every saved environment, because the Orca CLI can write the automation to a paired Orca server instead. The command was not started.",
  },
  {
    commands: ["bot work list"],
    need: "every-environment-allowed",
    source:
      "src/cli/bots/bot-work.ts:12-19,33-41; src/cli/workspaces/worktree-ps-fleet.ts:36-48,101-115",
    // The CLI also reads worktree.ps from each saved environment the answering runtime omits.
    message:
      "This server refuses bot work list unless ORCA_MCP_TARGETS allows every saved environment, because the Orca CLI also reads worktrees from saved environments other than the target. The command was not started.",
  },
];

/** The refusal when the saved environments cannot be listed. */
const UNCHECKED_MESSAGE =
  "This server could not list the saved environments to check this command against ORCA_MCP_TARGETS, so it refused it. The command was not started.";

/** What the rows need to know about a call. */
export interface SecondRuntimeInput {
  /** Every command path Orca might dispatch (see `commandCandidates`). */
  readonly candidates: readonly string[];
  /** The caller's flags. */
  readonly flags: CliFlags;
  /** Whether the call goes to the local runtime or a paired one. */
  readonly targetKind: TargetKind;
}

/**
 * The row a call matches: one of its commands is a candidate, the target is of the row's kind,
 * and the flag that keeps it on the target is not given a non-blank value.
 *
 * @param input - The call's candidate commands, flags and target kind.
 * @returns The row, or undefined when the call opens no second runtime.
 */
export function findSecondRuntimeRow(input: SecondRuntimeInput): SecondRuntimeRow | undefined {
  return SECOND_RUNTIME_ROWS.find(
    (row) =>
      row.commands.some((command) => input.candidates.includes(command)) &&
      (row.targetKind === undefined || row.targetKind === input.targetKind) &&
      (row.unlessFlag === undefined || !hasOnlyNonBlankValues(input.flags, row.unlessFlag)),
  );
}

/**
 * True when the flag renders at least one value and every value is a non-blank string. A bare
 * flag, an empty list (which renders nothing) and a blank value all count as absent, so the row
 * still matches: the stricter reading.
 */
function hasOnlyNonBlankValues(flags: CliFlags, name: string): boolean {
  const value = flags[name];
  const values = value === undefined ? [] : typeof value === "object" ? value : [value];
  return values.length > 0 && values.every((item) => item !== true && item.trim() !== "");
}

/**
 * Refuses a call whose second runtime is not one this server serves. A call that matches no row
 * passes without reading anything.
 *
 * @param row - The call's row (`findSecondRuntimeRow`), or undefined.
 * @param served - The transport, the allow-list and the registry's inventory.
 * @param context - The call, for errors.
 * @throws OrcaBackendError `not_supported` with the row's message, or `backend_unavailable` when
 *   the saved environments cannot be listed.
 */
export async function assertSecondRuntimeServed(
  row: SecondRuntimeRow | undefined,
  served: ServedRuntimes,
  context: CallContext,
): Promise<void> {
  if (row === undefined) {
    return;
  }
  const isServed =
    row.need === "local-served"
      ? isLocalServed(served)
      : await isEveryEnvironmentAllowed(served, context);
  if (!isServed) {
    throw callError(context, "not_supported", row.message);
  }
}

/** True when this machine's Orca is the `local` target and the allow-list allows it. */
function isLocalServed(served: ServedRuntimes): boolean {
  const allowed = served.allowedTargets;
  return served.includesLocal && (allowed === undefined || allowed.includes(LOCAL_TARGET_NAME));
}

/**
 * True when no allow-list is set, or when every saved environment has a target the allow-list
 * names. A saved environment the registry skips has no target name, so no allow-list names it.
 */
async function isEveryEnvironmentAllowed(
  served: ServedRuntimes,
  context: CallContext,
): Promise<boolean> {
  const allowed = served.allowedTargets;
  if (allowed === undefined) {
    return true;
  }
  const inventory = await readInventory(served, context);
  const paired = inventory.targets.filter((target) => target.kind === "paired");
  return inventory.skipped.length === 0 && paired.every((target) => allowed.includes(target.name));
}

/** The registry's inventory; a failure refuses the call with this server's own words. */
async function readInventory(
  served: ServedRuntimes,
  context: CallContext,
): Promise<TargetInventory> {
  try {
    return await served.inventory();
  } catch {
    throw callError(context, "backend_unavailable", UNCHECKED_MESSAGE);
  }
}
