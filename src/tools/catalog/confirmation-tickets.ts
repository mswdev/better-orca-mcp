/**
 * Single-use tickets that carry a pending confirmation through the client.
 *
 * When `orca_run_write` asks the person to confirm, the client calls the tool again with the
 * answer and an opaque `requestState` the server chose. That value passes through the client, so
 * it is attacker-controlled: a ticket is sealed with the SDK's HMAC codec
 * (`createRequestStateCodec`), expires, names the exact call it was issued for (a digest of the
 * call, never its arguments) and can be redeemed once. A forged, expired, reused or mismatched
 * ticket is no answer at all.
 */
import { randomBytes } from "node:crypto";
import {
  createRequestStateCodec,
  type RequestStateCodec,
  type ServerContext,
} from "@modelcontextprotocol/server";
import { z } from "zod";

/** How long a person has to answer a confirmation prompt, in seconds. */
export const CONFIRMATION_TICKET_TTL_SECONDS = 600;
/** Bytes of the HMAC key; the codec needs at least 32. */
const KEY_BYTES = 32;
/** Random bytes in a ticket's one-time number. */
const NONCE_BYTES = 16;
/** Milliseconds in a second. */
const MILLISECONDS_PER_SECOND = 1000;
/**
 * How long a spent number is kept after its ticket's lifetime, in seconds. The codec stores
 * expiry in whole seconds and still accepts a ticket during its last second, so a number kept
 * exactly one lifetime could be forgotten while its ticket is still valid.
 */
const SPENT_MARGIN_SECONDS = 1;
/** How long a spent number is kept, in milliseconds. */
const SPENT_RETENTION_MS =
  (CONFIRMATION_TICKET_TTL_SECONDS + SPENT_MARGIN_SECONDS) * MILLISECONDS_PER_SECOND;

/** What a ticket holds: the digest of the call it confirms and its one-time number. */
const TicketPayloadSchema = z.strictObject({ subject: z.string(), nonce: z.string() });

/** What a ticket holds. */
type TicketPayload = z.infer<typeof TicketPayloadSchema>;

/** Where a ticket ledger gets its key. */
export interface ConfirmationTicketOptions {
  /** The HMAC key, at least 32 bytes; random by default. */
  readonly key?: Uint8Array;
}

/**
 * Issues and redeems confirmation tickets. One ledger serves the whole process: over HTTP every
 * request has its own server instance, and the retry that carries the answer may reach another.
 * A restart forgets every ticket, so a pending confirmation is then asked again.
 */
export class ConfirmationTickets {
  private readonly codec: RequestStateCodec<TicketPayload>;
  /** Redeemed one-time numbers, each kept until its ticket has surely expired. */
  private readonly spent = new Map<string, number>();

  /**
   * @param options - The key; random by default.
   */
  constructor(options: ConfirmationTicketOptions = {}) {
    const key = options.key ?? randomBytes(KEY_BYTES);
    this.codec = createRequestStateCodec<TicketPayload>({
      key,
      ttlSeconds: CONFIRMATION_TICKET_TTL_SECONDS,
    });
  }

  /**
   * Seals a new ticket for one call.
   *
   * @param subject - The digest of the call it confirms (`confirmationSubject`).
   * @returns The opaque `requestState` to send with the prompt.
   */
  issue(subject: string): Promise<string> {
    const nonce = randomBytes(NONCE_BYTES).toString("base64url");
    return this.codec.mint({ subject, nonce });
  }

  /**
   * Redeems a ticket the client echoed, once.
   *
   * @param ticket - The `requestState` as the client sent it; untrusted.
   * @param subject - The digest of the call being answered now.
   * @param context - The SDK's context of the call.
   * @returns True when the ticket is genuine, unexpired, unused and for this very call; it is then
   *   spent. False otherwise, and nothing is spent.
   */
  async redeem(ticket: string, subject: string, context: ServerContext): Promise<boolean> {
    const payload = await this.open(ticket, context);
    this.forgetExpired();
    if (payload === undefined || payload.subject !== subject || this.spent.has(payload.nonce)) {
      return false;
    }
    // The codec's own clock: a number is forgotten only once its ticket has surely expired.
    this.spent.set(payload.nonce, Date.now() + SPENT_RETENTION_MS);
    return true;
  }

  /** The ticket's payload, or undefined for a forged, expired or malformed ticket. */
  private async open(ticket: string, context: ServerContext): Promise<TicketPayload | undefined> {
    try {
      const parsed = TicketPayloadSchema.safeParse(await this.codec.verify(ticket, context));
      return parsed.success ? parsed.data : undefined;
    } catch {
      return undefined;
    }
  }

  /** Drops spent numbers whose tickets have expired, so the ledger stays small. */
  private forgetExpired(): void {
    const now = Date.now();
    for (const [nonce, keepUntil] of this.spent) {
      if (keepUntil < now) {
        this.spent.delete(nonce);
      }
    }
  }
}
