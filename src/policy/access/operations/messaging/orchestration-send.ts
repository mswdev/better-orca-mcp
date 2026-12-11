/**
 * `orca orchestration send` to a terminal agent's mailbox. A curated operation (see the developer
 * note at the top of `curated-operation.ts`); `orca_agent_send` calls it for a terminal agent.
 *
 * Orca stores the message and types only its own fixed pointer line into the terminal (`You have
 * N orchestration message(s). Run ...`), never the subject or body
 * (`src/main/runtime/orchestration/mailbox/formatting/message-formatting.ts`). It types even that
 * only once the agent's status shows it takes input; until then the send answers with the warning
 * `recipient_delivery_held`.
 *
 * Every flag but `--body` is fixed by this server:
 * - `--to` is a terminal handle from the agent inventory, never a group, Run, Dispatch or bot.
 * - `--from` is always the fixed label {@link MAIL_SENDER_LABEL}. The server has no terminal of
 *   its own, so it never names one: naming a real terminal would impersonate it and route replies
 *   into it, and omitting `--from` lets the CLI speak as the server's only terminal
 *   (`resolveOrchestrationTerminalHandle` in `src/cli/orchestration/identity/terminal-identity.ts`).
 * - `--subject` is the fixed {@link MAIL_SUBJECT}.
 * The backend adds `--full`, the only form that carries warning codes and `delivered_at`.
 * `--on`, `--on-client`, `--type`, `--payload` and every other flag are not allowed.
 *
 * Orca reference (pinned commit): `OrchestrationSendResult` in
 * `src/cli/orchestration/messages/send-interrupt-options.ts`; `SendRecipientWarning` in
 * `src/main/runtime/rpc/methods/orchestration/messaging/send-recipient-warning.ts`.
 */
import { z } from "zod";
import { parseOperationAddress } from "../../../../catalog/operation.js";
import type { CuratedOperation } from "../../curated-operation.js";
import { FREE_TEXT_PATTERN } from "../flag-patterns.js";
import { TERMINAL_HANDLE_PATTERN } from "../orca-identifiers.js";

/** The sender label on every message this server sends. It starts with no Orca address prefix. */
export const MAIL_SENDER_LABEL = "better-orca-mcp";

/** The subject of every message this server sends; the body is the caller's message. */
export const MAIL_SUBJECT = "Message from better-orca-mcp";

/** Escapes a literal for use inside a pattern. */
function literalPattern(value: string): RegExp {
  return new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
}

/** One warning Orca attached to the send. */
const SendWarningSchema = z.object({
  /** For example `legacy_terminal_recipient` or `recipient_delivery_held`. */
  code: z.string(),
  /** Orca's explanation; names the recipient's handle, never the body. */
  message: z.string().optional(),
});

/** The stored message, when the send stored exactly one. */
const SentMessageSchema = z.object({
  id: z.string(),
  /** When Orca stored it, as an ISO 8601 time on the target's clock. */
  created_at: z.string().optional(),
  /** Always `null` in the send's own answer at the pinned release: the pointer is typed later. */
  delivered_at: z.string().nullable().optional(),
});

/**
 * The part of `orchestration send --full --json` the tools read. Both fields are optional: a send
 * that Orca redirects to the Run or Dispatch the terminal now belongs to may answer in another of
 * the result's shapes, and a success is still a success.
 */
export const OrchestrationSendAnswerSchema = z.object({
  message: SentMessageSchema.optional(),
  warnings: z.array(SendWarningSchema).optional(),
});

/** A parsed `orchestration send` answer. */
export type OrchestrationSendAnswer = z.infer<typeof OrchestrationSendAnswerSchema>;

/** `orchestration send --to=<handle> --from=better-orca-mcp --subject=<fixed> --body=<message>`. */
export const ORCHESTRATION_SEND_OPERATION: CuratedOperation<OrchestrationSendAnswer> = {
  address: parseOperationAddress("cli:orchestration send"),
  positionals: [],
  flags: {
    to: { kind: "value", pattern: TERMINAL_HANDLE_PATTERN },
    from: { kind: "value", pattern: literalPattern(MAIL_SENDER_LABEL) },
    subject: { kind: "value", pattern: literalPattern(MAIL_SUBJECT) },
    body: { kind: "value", pattern: FREE_TEXT_PATTERN },
  },
  answer: OrchestrationSendAnswerSchema,
};
