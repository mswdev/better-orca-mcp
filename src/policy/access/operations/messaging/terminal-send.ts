/**
 * `orca terminal send`: input to one live terminal, by its handle. A curated operation (see the
 * developer note at the top of `curated-operation.ts`); `orca_agent_respond` calls it to answer
 * a prompt a terminal agent shows. Typing into a terminal can run any command, so this is `exec`.
 *
 * `--terminal` is always passed: without it the CLI picks the server's focused or first terminal
 * (`getTerminalHandle` in `src/cli/terminals/terminal-selector.ts`). Two forms are used:
 * - `--text=<text>` alone: written to the terminal as is, with no Enter.
 * - `--enter` alone: one Enter (`\r`), written as is.
 * Text and Enter together make Orca treat the input as a new prompt for the agent, which it
 * refuses at a permission prompt (`agent_prompt_blocked`); `--interrupt`, `--wait-submit` and
 * `--retry-request` are not allowed.
 *
 * Orca can refuse input without an error: the answer is then `send.accepted: false` with
 * `bytesWritten: 0` (`refusedSend` in `src/main/runtime/rpc/methods/terminal/terminal-send-method.ts`),
 * and the CLI exits 1 with `ok: true`.
 *
 * Orca reference (pinned commit): `RuntimeTerminalSend` in
 * `src/shared/terminal/runtime/runtime-terminal-send-contract.ts`.
 */
import { z } from "zod";
import { parseOperationAddress } from "../../../../catalog/operation.js";
import type { CuratedOperation } from "../../curated-operation.js";
import { FREE_TEXT_PATTERN } from "../flag-patterns.js";
import { TERMINAL_HANDLE_PATTERN } from "../orca-identifiers.js";

/** The part of `terminal send --json` the tools read. */
export const TerminalSendAnswerSchema = z.object({
  send: z.object({
    accepted: z.boolean(),
    bytesWritten: z.number(),
    /** `no-agent`, `permission` or `approval-unseen`, when Orca says why it refused. */
    refusedReason: z.string().optional(),
  }),
});

/** A parsed `terminal send` answer. */
export type TerminalSendAnswer = z.infer<typeof TerminalSendAnswerSchema>;

/** `terminal send --terminal=<handle>` with `--text=<text>` or `--enter`. */
export const TERMINAL_SEND_OPERATION: CuratedOperation<TerminalSendAnswer> = {
  address: parseOperationAddress("cli:terminal send"),
  positionals: [],
  flags: {
    terminal: { kind: "value", pattern: TERMINAL_HANDLE_PATTERN },
    text: { kind: "value", pattern: FREE_TEXT_PATTERN },
    enter: { kind: "switch" },
  },
  answer: TerminalSendAnswerSchema,
};
