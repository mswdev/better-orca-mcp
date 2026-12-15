import type { IncomingMessage, ServerResponse } from "node:http";
import { MAX_REQUEST_BODY_BYTES } from "./http-limits.js";
import { HTTP_STATUS, refusalBody } from "./responses.js";

/**
 * The `413` for a request to `/mcp` whose declared body is over the cap, answered so that a client
 * still sending its body receives it. Closing a connection while the client's bytes sit unread
 * makes the operating system reset it, and a reset can reach the client before the answer does,
 * which it then never reads. So the answer is written whole first, the body is read and thrown
 * away while it keeps arriving, and only then is the connection closed. What is read is bounded:
 * the declared length, at most {@link MAX_DRAINED_BODY_BYTES}, which Node's parser never reads
 * past, and the time `oversizedBodyDrainMs` gives. A body declared longer than that is not read
 * at all: the answer is written and the connection closed at once, and such a client may see a
 * reset. A body sent without a declared length (chunked) is left to the SDK's own `413`, which it
 * gives once the body passes the cap, also closing at once.
 */

/**
 * The longest declared body read and thrown away so that its sender sees the `413`: four times the
 * cap, so a client that went a little over it is told why.
 */
export const MAX_DRAINED_BODY_BYTES = 4 * MAX_REQUEST_BODY_BYTES;

/**
 * Whether a request declares a body longer than a cap. A request with no declared length
 * (chunked) declares none.
 *
 * @param request - The request.
 * @param maxBytes - The cap.
 * @returns True when its `Content-Length` is over the cap.
 */
export function isDeclaredOver(request: IncomingMessage, maxBytes: number): boolean {
  return declaredLength(request) > maxBytes;
}

/** What answering an oversized body needs. */
export interface OversizedBodyRefusal {
  /** The cap the body is over, named in the answer. */
  readonly maxBytes: number;
  /** How long the body may be read before the connection is closed anyway. */
  readonly drainMs: number;
}

/**
 * Answers `413` with the SDK's own body and `Connection: close`, then closes the connection once
 * the client has sent its body, within the bounds above.
 *
 * @param request - A request whose declared body is over the cap; nothing of it has been read.
 * @param response - Its response, not yet started.
 * @param refusal - The cap and the drain time.
 */
export function refuseOversizedBody(
  request: IncomingMessage,
  response: ServerResponse,
  refusal: OversizedBodyRefusal,
): void {
  const message = `Payload Too Large: Request body must not exceed ${refusal.maxBytes} bytes`;
  const body = refusalBody({ status: HTTP_STATUS.payloadTooLarge, message });
  response.writeHead(HTTP_STATUS.payloadTooLarge, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body),
    connection: "close",
  });
  response.write(body);
  if (declaredLength(request) > MAX_DRAINED_BODY_BYTES) {
    response.end();
    return;
  }
  endOnceDrained(request, response, refusal.drainMs);
}

/** Reads the body away, then ends the response, which closes the connection; bounded in time. */
function endOnceDrained(request: IncomingMessage, response: ServerResponse, drainMs: number): void {
  const finish = () => {
    clearTimeout(timer);
    request.off("end", finish);
    request.off("close", finish);
    response.end();
  };
  const timer = setTimeout(finish, drainMs);
  request.once("end", finish);
  request.once("close", finish);
  request.resume();
}

/** The request's declared body length; `NaN` when it declares none. */
function declaredLength(request: IncomingMessage): number {
  return Number(request.headers["content-length"]);
}
