import type { CliCommandEntry } from "../catalog-entry.js";
import type { OperationNote } from "./operation-notes.js";

/**
 * Notes on `--from`, the flag that names who an orchestration command is made as. Through this
 * server no agent session or terminal handle reaches the CLI (`src/backend/ambient-variables.ts`),
 * so `--from`, when given, is the caller Orca sees. The backend sets it only on
 * `orchestration send` (`ORCHESTRATION_SENDER_LABEL` in `src/backend/cli/routed/command-pinning.ts`)
 * and refuses `orchestration approve` whole; `orchestration coordinator-start` is retired by Orca
 * (`src/cli/orchestration/dispatches/dispatch-handlers.ts:86-92`). Every other orchestration
 * command that takes `--from` gets a note here. Each was checked at the pinned commit
 * (`orca-pin.json`).
 */

const SENDER_NOTE: OperationNote = {
  text: "--from names the party this call is made as, by its terminal handle. Orca's CLI passes it on as given, and Orca takes it as the caller: it looks that terminal up itself and does not check that the call comes from it (it refuses only a paired Orca's coordinator address). This server does not check that the caller is that party either, so a client can act here as any party it names.",
  source:
    "src/cli/orchestration/identity/terminal-identity.ts:16-31 (resolveOrchestrationTerminalHandle); src/main/runtime/orchestration/workers/reports/reminted-worker-reporter.ts:264-267; src/main/runtime/rpc/methods/orchestration/access/orchestration-method-access.ts:83-87; src/main/runtime/rpc/methods/orchestration/access/peer-run-access.ts:161-169",
};

const RUN_SCOPED_LIST_NOTE: OperationNote = {
  text: "With --run, Orca's CLI reads --from only inside a chat session, so through this server it drops --from there and the list is not narrowed to that party.",
  source:
    "src/cli/orchestration/identity/terminal-identity.ts:164-168 (runScopedSessionCaller); src/cli/orchestration/gates/gate-handlers.ts:53-58; src/cli/orchestration/tasks/task-handlers.ts:64-69",
};

const PREVIEW_NOTE: OperationNote = {
  text: "--from only fills in who the preamble's preview names, and only with --preamble: Orca reads it as no caller, so it makes this call as no party.",
  source: "src/cli/orchestration/dispatches/dispatch-handlers.ts:44-51",
};

/** The orchestration commands whose `--from` names the caller, with no other effect noted. */
const SENDER_COMMANDS: readonly string[] = [
  "orchestration ask",
  "orchestration deny",
  "orchestration dispatch",
  "orchestration gate-create",
  "orchestration gate-resolve",
  "orchestration reply",
  "orchestration run-create",
  "orchestration run-current",
  "orchestration run-use",
  "orchestration task-create",
  "orchestration task-update",
  "orchestration worker-start",
];

/** The notes on each orchestration command whose `--from` the backend leaves to the caller. */
const NOTES_BY_COMMAND: ReadonlyMap<string, readonly OperationNote[]> = new Map<
  string,
  readonly OperationNote[]
>([
  ...SENDER_COMMANDS.map((name): [string, readonly OperationNote[]] => [name, [SENDER_NOTE]]),
  ["orchestration gate-list", [SENDER_NOTE, RUN_SCOPED_LIST_NOTE]],
  ["orchestration task-list", [SENDER_NOTE, RUN_SCOPED_LIST_NOTE]],
  ["orchestration dispatch-show", [PREVIEW_NOTE]],
]);

/**
 * The notes on what `--from` means for one orchestration command run through this server.
 *
 * @param command - The command's catalog entry; undefined for a pre-parser entry point.
 * @returns Its notes, in a fixed order; empty for a command they do not apply to.
 */
export function findSenderNotes(command: CliCommandEntry | undefined): OperationNote[] {
  const notes = command === undefined ? undefined : NOTES_BY_COMMAND.get(command.name);
  return notes === undefined ? [] : [...notes];
}
