import type { CliFlags, CliFlagValue } from "../request.js";

/**
 * Calls that wait on purpose: they hold their CLI slot until something happens on the target or
 * their own timeout ends, which can be minutes. They may hold at most all but one of a target's
 * slots (see {@link longWaitSlotsFor}), so a target always keeps a slot for ordinary calls.
 *
 * The list is read from Orca's CLI at the pinned commit: the commands that block on the runtime
 * (`resolveMethodTimeoutMs` in `src/cli/runtime/client.ts` gives them a longer transport timeout)
 * and the commands that wait for a person to sign in. A test fails when the catalog gains a
 * command with a waiting flag that is in neither list.
 */

/**
 * Commands that wait whatever their flags, with where Orca makes each one wait.
 *
 * - `agent wait`: `agent.wait`, up to 600 seconds (`src/cli/agents/agent-send-wait.ts`).
 * - `terminal wait`: `terminal.wait` (`src/cli/runtime/client.ts`, `resolveMethodTimeoutMs`).
 * - `computer wait` and `wait` (the browser's): until a condition or `--timeout`
 *   (`src/cli/specs/computer.ts`, `src/cli/specs/browser-basic.ts`).
 * - `orchestration worker-start`: until the worker is ready (`resolveMethodTimeoutMs`).
 * - `orchestration ask`: a worker that already finished waits for the answer, with or without
 *   `--wait`, and `--resume` waits too (`src/cli/specs/orchestration.ts`).
 * - `plugin dev watch`: streams until stopped; `plugin dev request`: up to 120 seconds
 *   (`src/cli/specs/plugin.ts`, `src/cli/specs/plugin-dev-request.ts`).
 * - `auth login`, `google connect`, `bot tools connect`: wait for a person to sign in
 *   (`driveHostSignIn` in `src/cli/accounts/auth.ts`, `src/cli/google/google.ts`,
 *   `src/cli/bots/bot-tools.ts`); `account add` runs an agent's own login and waits for it.
 */
export const LONG_WAIT_COMMANDS: ReadonlySet<string> = new Set([
  "account add",
  "agent wait",
  "auth login",
  "bot tools connect",
  "computer wait",
  "google connect",
  "orchestration ask",
  "orchestration worker-start",
  "plugin dev request",
  "plugin dev watch",
  "terminal wait",
  "wait",
]);

/**
 * Flags that make any command wait: `orchestration check --wait` blocks until mail arrives
 * (`isWaitingCheck` in `src/cli/runtime/connection/runtime-request-timeout.ts`), and
 * `terminal send --wait-submit` watches the prompt for the seconds given
 * (`src/cli/specs/terminal-send.ts`).
 */
export const LONG_WAIT_FLAGS: ReadonlySet<string> = new Set(["wait", "wait-submit"]);

/** A command that waits only when one of its flags has a value of a certain form. */
export interface LongWaitForm {
  /** The command. */
  readonly command: string;
  /** The flag whose value decides. */
  readonly flag: string;
  /** The start of a value that makes the call wait. */
  readonly valuePrefix: string;
}

/**
 * Commands that wait in one form only. `orchestration send --to dispatch:<id>` to a worker that
 * has finished starts its follow-up and waits as `worker-start` does (`resolveMethodTimeoutMs`
 * and `src/cli/specs/orchestration-send-spec.ts`); mail to a terminal handle, as
 * `orca_agent_send` sends it, returns at once and stays an ordinary call.
 */
export const LONG_WAIT_FORMS: readonly LongWaitForm[] = [
  { command: "orchestration send", flag: "to", valuePrefix: "dispatch:" },
];

/**
 * Whether a call waits on purpose. A command matches when any of the paths Orca might dispatch
 * for it is a long-wait command; a flag matches by its presence, whatever its value; and a
 * command of {@link LONG_WAIT_FORMS} matches in its waiting form.
 *
 * @param candidates - The command paths Orca might dispatch, as `commandCandidates` gives them.
 * @param flags - The caller's flags.
 * @returns True for a long wait.
 */
export function isLongWait(candidates: readonly string[], flags: CliFlags): boolean {
  const hasWaitingCommand = candidates.some((name) => LONG_WAIT_COMMANDS.has(name));
  const hasWaitingFlag = Object.keys(flags).some((name) => LONG_WAIT_FLAGS.has(name));
  return hasWaitingCommand || hasWaitingFlag || isWaitingForm(candidates, flags);
}

/** Whether the call is the waiting form of a command that waits in one form only. */
function isWaitingForm(candidates: readonly string[], flags: CliFlags): boolean {
  return LONG_WAIT_FORMS.some(
    (form) =>
      candidates.includes(form.command) && hasValueStarting(flags[form.flag], form.valuePrefix),
  );
}

/** Whether a flag's value, or any of its values, starts with the prefix. */
function hasValueStarting(value: CliFlagValue | undefined, prefix: string): boolean {
  const values = typeof value === "string" ? [value] : Array.isArray(value) ? value : [];
  return values.some((each) => each.startsWith(prefix));
}

/**
 * How many of a target's CLI slots long waits may hold at once: all but one, so an ordinary call
 * always finds a slot that no wait holds. With one slot in all, a wait may still take it.
 *
 * @param concurrency - `ORCA_MCP_CLI_CONCURRENCY`, the slots per target.
 * @returns The slots long waits may hold, at least 1.
 */
export function longWaitSlotsFor(concurrency: number): number {
  return Math.max(1, concurrency - 1);
}
