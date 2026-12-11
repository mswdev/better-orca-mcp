import type {
  IncomingHttpHeaders,
  IncomingMessage,
  OutgoingHttpHeaders,
  ServerResponse,
} from "node:http";
import { Readable } from "node:stream";

/**
 * TEST SUPPORT ONLY: a hand-written request and response for handlers tested without a socket.
 */

/** A response that records what was written. */
export class FakeResponse {
  /** The status written. */
  statusCode = 0;
  /** The headers written. */
  headers: OutgoingHttpHeaders = {};
  /** The body written. */
  body = "";

  /** Records the status and headers. */
  writeHead(status: number, headers: OutgoingHttpHeaders = {}): this {
    this.statusCode = status;
    this.headers = { ...this.headers, ...headers };
    return this;
  }

  /** Records the body. */
  end(body: string | Buffer = ""): this {
    this.body = body.toString();
    return this;
  }

  /** This fake, as the type handlers take. */
  asServerResponse(): ServerResponse {
    return this as unknown as ServerResponse;
  }
}

/**
 * A request with headers and, optionally, a body to read.
 *
 * @param url - Its target.
 * @param headers - Its headers.
 * @param body - Its body.
 * @returns The request.
 */
export function fakeRequest(
  url: string,
  headers: IncomingHttpHeaders = {},
  body?: string,
): IncomingMessage {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(body)]);
  return Object.assign(stream, {
    url,
    headers,
    method: body === undefined ? "GET" : "POST",
  }) as unknown as IncomingMessage;
}
