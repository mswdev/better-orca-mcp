/**
 * `orca terminal read --screen`: the terminal's current rendered screen, one frame. A curated
 * operation (see the developer note at the top of `curated-operation.ts`) for reading a terminal
 * agent that has no conversation to read yet, or when a caller asks for its screen.
 *
 * Only `--terminal` and `--screen` are allowed: a screen has no cursor, and the handle always
 * comes from `resolveAgent`, never from a caller.
 *
 * Orca reference (pinned commit): the `terminal read` handler in `src/cli/terminals/terminal.ts`
 * (an older host that ignores `--screen` answers `incompatible_runtime`) and `RuntimeTerminalRead`
 * in `src/shared/terminal/runtime/runtime-terminal-contracts.ts`.
 */

import { z } from "zod";
import { parseOperationAddress } from "../../../catalog/operation.js";
import type { CuratedOperation } from "../curated-operation.js";
import { TERMINAL_HANDLE_PATTERN } from "./orca-identifiers.js";

/** The part of `terminal read --screen --json` the tools read. */
export const TerminalScreenAnswerSchema = z.object({
  terminal: z.object({
    /** `running`, `exited` or `unknown`. */
    status: z.string(),
    /** The screen's lines, top first. */
    tail: z.array(z.string()),
    truncated: z.boolean(),
    /** `screen`, or `screen-unavailable` when the host could not render one. */
    source: z.string().optional(),
  }),
});

/** A parsed `terminal read --screen` answer. */
export type TerminalScreenAnswer = z.infer<typeof TerminalScreenAnswerSchema>;

/** `terminal read --terminal=<handle> --screen`. */
export const TERMINAL_SCREEN_OPERATION: CuratedOperation<TerminalScreenAnswer> = {
  address: parseOperationAddress("cli:terminal read"),
  positionals: [],
  flags: {
    terminal: { kind: "value", pattern: TERMINAL_HANDLE_PATTERN },
    screen: { kind: "switch" },
  },
  answer: TerminalScreenAnswerSchema,
};
