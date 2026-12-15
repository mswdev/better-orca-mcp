import type { CliCommandEntry } from "../catalog-entry.js";
import type { OperationNote } from "./operation-notes.js";

/**
 * Notes on commands whose Orca CLI reaches, by itself, a runtime besides the target, on the
 * machine running this server or in another saved environment. The backend refuses some of them
 * unless it serves that runtime (`SECOND_RUNTIME_ROWS` in `src/backend/cli/routed/second-runtime.ts`)
 * and lets the rest run; each note says which, and when. `terminal switch` and `automations create`
 * carry theirs in `operation-notes.ts`, in the notes that already describe that reach. Each was
 * checked at the pinned commit (`orca-pin.json`).
 */

const BOT_WORK_FLEET_NOTE: OperationNote = {
  text: "Besides the target, the CLI reads worktrees (worktree.ps) from every saved environment of this machine that the answering runtime leaves out, and the audit record names only the target of the call. So this server refuses it when ORCA_MCP_TARGETS is set and leaves out a saved environment.",
  source: "src/cli/bots/bot-work.ts:17; src/cli/workspaces/worktree-ps-fleet.ts:47,101",
};

const RECIPE_VM_WAKE_NOTE: OperationNote = {
  text: "On a paired target whose saved environment is a recipe VM, the CLI asks the Orca app on the machine running this server to wake that VM, whether or not this server serves that Orca as the local target. Where no app answers there, as in a container over HTTP, a sleeping VM is not woken and the call fails saying nothing here can wake it. When the wake fails, the error (code target_unreachable, Orca's code runtime_environment_wake_failed) holds none of that app's text. Any other failure on the way, such as that app not finding the environment, comes from that app, not from the target, and its text can appear in the error as untrusted text, redacted; it can name things on that machine, such as one of its SSH hosts or a file path.",
  source:
    "src/cli/runtime/connection/remote-runtime-compat-gate.ts:50-64; src/cli/runtime/pairing/recipe-vm-wake-gate.ts:33-110",
};

/** The note on each command, by catalog name. */
const NOTE_BY_COMMAND: ReadonlyMap<string, OperationNote> = new Map([
  ["bot work list", BOT_WORK_FLEET_NOTE],
  ["worktree activate", RECIPE_VM_WAKE_NOTE],
]);

/**
 * The note on a command whose Orca CLI reaches a second runtime by itself, beyond those in
 * `operation-notes.ts`.
 *
 * @param command - The command's catalog entry; undefined for a pre-parser entry point.
 * @returns The note, or none for any other command.
 */
export function findSecondRuntimeNotes(command: CliCommandEntry | undefined): OperationNote[] {
  const note = command === undefined ? undefined : NOTE_BY_COMMAND.get(command.name);
  return note === undefined ? [] : [note];
}
