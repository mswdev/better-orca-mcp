import type { CliCommandEntry } from "../catalog-entry.js";

/**
 * A fact about an operation that its class, flags and backend handling do not show: a flag this
 * server refuses that the operation needs for one of its uses, a side effect on the machine running
 * this server, or a call Orca sends somewhere other than the named target. Each was checked at the
 * pinned commit (`orca-pin.json`).
 */
export interface OperationNote {
  /** One or two sentences for the person or agent deciding whether to call the operation. */
  readonly text: string;
  /** The Orca source it was checked against, relative to the Orca repository. */
  readonly source: string;
}

/** The flag that keeps a computer command's snapshot picture out of the answer, and off the disk. */
const NO_SCREENSHOT_FLAG = "no-screenshot";

const AUTOMATION_TRIGGER_NOTE: OperationNote = {
  text: "This server refuses --on, --host and --project-host-setup on every command, so an automation started by an event (--on) or placed on a chosen host cannot be created or changed here: on orchestration commands Orca reads --on as a choice of runtime, and the others choose a machine. A scheduled automation can.",
  source:
    "src/cli/automations/automation-event-triggers-cli.ts:46; src/cli/cli-main.ts:248 (runsOnCallersOrca)",
};

const MANAGED_SSH_AUTOMATION_NOTE: OperationNote = {
  text: "On the local target, when the project lives on a managed SSH host whose Orca server this machine has paired, the CLI writes the automation to that server's runtime rather than to the local one. So, unless --bot names a bot, this server refuses it on the local target when ORCA_MCP_TARGETS is set and leaves out a saved environment.",
  source: "src/cli/automations/automation-destination.ts:92 (routeAutomationCreate)",
};

const TERMINAL_REVEAL_NOTE: OperationNote = {
  text: 'On a paired target whose runtime does not confirm that it showed the terminal, the CLI asks the Orca desktop app on the machine running this server to reveal it, which can move a window on that machine\'s screen. So this server runs it on a paired target only when it also serves that Orca as the local target (stdio, with local allowed by ORCA_MCP_TARGETS); rpc:terminal.focus with navigation "host" acts on the target alone.',
  source: "src/cli/terminals/terminal.ts:61; src/cli/terminals/paired-terminal-desktop-reveal.ts:8",
};

const BOT_WORK_FLEET_NOTE: OperationNote = {
  text: "Besides the target, the CLI reads worktrees (worktree.ps) from every saved environment of this machine that the answering runtime leaves out, and the audit record names only the target of the call. So this server refuses it when ORCA_MCP_TARGETS is set and leaves out a saved environment.",
  source: "src/cli/bots/bot-work.ts:17; src/cli/workspaces/worktree-ps-fleet.ts:47,101",
};

const RECIPE_VM_WAKE_NOTE: OperationNote = {
  text: "On a paired target whose saved environment is a recipe VM, the CLI asks the Orca app on the machine running this server to wake that VM, whether or not this server serves that Orca as the local target. Where no app answers there, as in a container over HTTP, a sleeping VM is not woken and the call fails saying nothing here can wake it. When the wake fails, this server says so in its own words; any other failure on the way, such as that app not finding the environment, comes from that app, not from the target, and its text can appear in the error as untrusted text, redacted; it can name things on that machine, such as a recipe's command or a path.",
  source:
    "src/cli/runtime/connection/remote-runtime-compat-gate.ts:50-64; src/cli/runtime/pairing/recipe-vm-wake-gate.ts:33-110",
};

const BROWSER_SCREENSHOT_NOTE: OperationNote = {
  text: "The CLI saves the picture as a file in a temporary folder on the machine running this server (owner-only, kept for a day and removed only when a later screenshot sweeps the folder) and answers with its path there, not the picture.",
  source:
    "src/cli/browser/browser-format.ts:75 (saveBrowserScreenshot); src/cli/screenshots/cli-screenshot-temp-file.ts:23",
};

const COMPUTER_SCREENSHOT_NOTE: OperationNote = {
  text: "Unless --no-screenshot is passed, the CLI saves the window's picture as a file in a temporary folder on the machine running this server (owner-only, kept for a day and removed only when a later screenshot sweeps the folder) and answers with its path there, not the picture.",
  source:
    "src/cli/output/command-result-output.ts:11; src/cli/computer/computer-format.ts:48 (prepareComputerCliJsonResult); src/cli/screenshots/cli-screenshot-temp-file.ts:23",
};

/** Notes for named commands, by canonical command path. */
const NOTES_BY_COMMAND: Readonly<Record<string, readonly OperationNote[]>> = {
  "automations create": [AUTOMATION_TRIGGER_NOTE, MANAGED_SSH_AUTOMATION_NOTE],
  "automations edit": [AUTOMATION_TRIGGER_NOTE],
  "terminal switch": [TERMINAL_REVEAL_NOTE],
  "bot work list": [BOT_WORK_FLEET_NOTE],
  "worktree activate": [RECIPE_VM_WAKE_NOTE],
  screenshot: [BROWSER_SCREENSHOT_NOTE],
  "full-screenshot": [BROWSER_SCREENSHOT_NOTE],
};

/**
 * The notes for one command. A computer command whose answer can carry a snapshot picture (one
 * that takes `--no-screenshot`) gets the screenshot note.
 *
 * @param command - The command's catalog entry; undefined for a pre-parser entry point.
 * @returns Its notes, in a fixed order; empty when it has none.
 */
export function findOperationNotes(command: CliCommandEntry | undefined): OperationNote[] {
  if (command === undefined) {
    return [];
  }
  const named = NOTES_BY_COMMAND[command.name] ?? [];
  const takesSnapshotPicture = command.flags.some((flag) => flag.name === NO_SCREENSHOT_FLAG);
  return takesSnapshotPicture ? [...named, COMPUTER_SCREENSHOT_NOTE] : [...named];
}
