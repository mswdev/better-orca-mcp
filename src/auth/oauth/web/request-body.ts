import type { IncomingMessage, ServerResponse } from "node:http";

/**
 * Request bodies on the OAuth routes are small forms and JSON documents. Each is bounded before
 * it is read whole: the library's own reader reads only bodies whose declared length is within
 * the bound, and the server's own forms are read by a reader that stops at the bound.
 */

const BYTES_PER_KIBIBYTE = 1024;

/**
 * The largest request body any OAuth route reads, in bytes. A token request, a revocation, a
 * client registration or the login form is well under 4 KiB; the library's own limit (56 KiB)
 * is higher, so this one acts first.
 */
export const MAX_OAUTH_REQUEST_BODY_BYTES = 16 * BYTES_PER_KIBIBYTE;

/** Why an OAuth request is refused before the library sees it. */
export interface OAuthRefusal {
  /** HTTP status, such as `411` without a declared length or `413` over the bound. */
  readonly status: number;
  /** The OAuth error description, safe to show. */
  readonly description: string;
}

/** The refusals, by reason. */
export const BODY_REFUSALS = {
  lengthRequired: { status: 411, description: "A request body needs a Content-Length header" },
  tooLarge: {
    status: 413,
    description: `A request body may be at most ${MAX_OAUTH_REQUEST_BODY_BYTES} bytes`,
  },
} as const satisfies Record<string, OAuthRefusal>;

/**
 * Checks the declared length of a body the OAuth library will read. The library reads exactly
 * the declared length and refuses a body that differs from it, so a declared length within the
 * bound bounds what it reads. A chunked body declares no length and is refused.
 *
 * @param request - A request to a route whose body the library reads.
 * @returns The refusal, or `undefined` when the body may be read.
 */
export function findBodyRefusal(request: IncomingMessage): OAuthRefusal | undefined {
  const declared = request.headers["content-length"];
  if (declared === undefined || request.headers["transfer-encoding"] !== undefined) {
    return BODY_REFUSALS.lengthRequired;
  }
  return Number(declared) > MAX_OAUTH_REQUEST_BODY_BYTES ? BODY_REFUSALS.tooLarge : undefined;
}

/**
 * Reads a body, stopping as soon as it passes the bound, chunked or not. What is left unread
 * stays in the connection, which the refusal closes.
 *
 * @param request - The request whose body to read.
 * @returns The body, or `undefined` when it is longer than {@link MAX_OAUTH_REQUEST_BODY_BYTES}.
 */
export async function readBoundedBody(request: IncomingMessage): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  let received = 0;
  // destroyOnReturn: false keeps the socket open, so the refusal can still be written.
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const buffer = chunk as Buffer;
    received += buffer.length;
    if (received > MAX_OAUTH_REQUEST_BODY_BYTES) {
      return undefined;
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks, received);
}

/**
 * Answers a refused request with an OAuth error (RFC 6749 section 5.2) and closes the connection,
 * so the rest of any body is never read.
 *
 * @param response - The response to write; it must not have started.
 * @param refusal - The refusal.
 */
export function writeOAuthRefusal(response: ServerResponse, refusal: OAuthRefusal): void {
  response.writeHead(refusal.status, {
    "content-type": "application/json",
    "cache-control": "no-store",
    connection: "close",
  });
  response.end(
    JSON.stringify({ error: "invalid_request", error_description: refusal.description }),
  );
}
