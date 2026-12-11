/**
 * TEST SUPPORT ONLY: orchestration mail to a stub agent's terminal, sent under the product's
 * sender label, and the pointer line Orca types into the recipient instead of the message body.
 */

import { waitFor } from "../_shared/wait-for.js";
import { type HarnessAnswer, onHarness, resultOf } from "./harness-client.js";

/** The sender label better-orca-mcp uses for orchestration mail. */
export const MAIL_SENDER = "better-orca-mcp";

/** The parts of an `orchestration send` result the tests read. */
export interface MailSendResult {
  message: { id: string; subject: string; delivered_at: string | null };
  warnings: Array<{ code: string; message?: string }>;
}

/** One row of `orchestration inbox`. */
export interface InboxMessage {
  id: string;
  subject: string;
  delivered_at: string | null;
}

/**
 * The text Orca types into a terminal agent for new mail, before it presses Enter.
 * Orca reference (pinned commit): the plain form of the pointer in
 * `src/main/runtime/orchestration/mailbox/formatting/message-formatting.ts`.
 *
 * @param handle - The recipient's terminal handle.
 * @returns For one message: a newline, `You have 1 orchestration message. Run …`, a newline.
 */
export function pointerLine(handle: string): string {
  return `\nYou have 1 orchestration message. Run \`orca orchestration check --terminal ${handle}\`.\n`;
}

/**
 * Sends one message to a terminal under {@link MAIL_SENDER}.
 *
 * @param handle - The recipient's terminal handle.
 * @param mail - Subject and body.
 * @returns The CLI answer.
 */
export function sendMail(
  handle: string,
  mail: { subject: string; body: string },
): Promise<HarnessAnswer<MailSendResult>> {
  return onHarness<MailSendResult>([
    "orchestration",
    "send",
    `--to=${handle}`,
    `--from=${MAIL_SENDER}`,
    `--subject=${mail.subject}`,
    `--body=${mail.body}`,
    "--full",
  ]);
}

/**
 * Reads a terminal's inbox.
 *
 * @param handle - The recipient's terminal handle.
 * @returns The CLI answer.
 */
export function readInbox(handle: string): Promise<HarnessAnswer<{ messages: InboxMessage[] }>> {
  return onHarness<{ messages: InboxMessage[] }>([
    "orchestration",
    "inbox",
    `--terminal=${handle}`,
    "--full",
  ]);
}

/**
 * Waits until the inbox shows the message with this subject as delivered.
 *
 * @param handle - The recipient's terminal handle.
 * @param subject - The message's subject, unique to the test.
 * @returns The inbox row.
 */
export function waitForDelivery(handle: string, subject: string): Promise<InboxMessage> {
  return waitFor(
    async () => {
      const inbox = await resultOf<{ messages: InboxMessage[] }>([
        "orchestration",
        "inbox",
        `--terminal=${handle}`,
        "--full",
      ]);
      const message = inbox.messages.find((row) => row.subject === subject);
      return message?.delivered_at ? message : undefined;
    },
    { waitingFor: `the inbox of ${handle} to show "${subject}" delivered` },
  );
}
