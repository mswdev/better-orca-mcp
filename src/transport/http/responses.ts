import type { ServerResponse } from "node:http";
import type { AuthenticationChallenge } from "../authenticator.js";

/** HTTP statuses the transport answers with itself. */
export const HTTP_STATUS = {
  unauthorized: 401,
  forbidden: 403,
  notFound: 404,
  methodNotAllowed: 405,
  payloadTooLarge: 413,
  internalServerError: 500,
} as const;

/** JSON-RPC's implementation-defined server error, which the MCP SDK uses for transport refusals. */
const JSON_RPC_SERVER_ERROR = -32000;
/** JSON-RPC's internal error. */
const JSON_RPC_INTERNAL_ERROR = -32603;

/** One refusal the transport writes itself, before the MCP handler sees the request. */
export interface HttpRefusal {
  /** HTTP status. */
  readonly status: number;
  /** Explanation safe to show to the client. */
  readonly message: string;
  /** Extra response headers. */
  readonly headers?: Readonly<Record<string, string>>;
  /** JSON-RPC error code; the server error code when omitted. */
  readonly code?: number;
}

/**
 * Answers with a JSON-RPC error body, the shape the MCP SDK uses for its own HTTP refusals, so a
 * client parses every refusal the same way. The request id is unknown at this point, so it is
 * `null`.
 *
 * @param response - The response to write; it must not have started.
 * @param refusal - Status, message and headers.
 */
export function writeRefusal(response: ServerResponse, refusal: HttpRefusal): void {
  response.writeHead(refusal.status, { ...refusal.headers, "content-type": "application/json" });
  response.end(refusalBody(refusal));
}

/**
 * The JSON-RPC error body of a refusal, as {@link writeRefusal} writes it.
 *
 * @param refusal - The message and JSON-RPC code.
 * @returns The body.
 */
export function refusalBody(refusal: HttpRefusal): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    error: { code: refusal.code ?? JSON_RPC_SERVER_ERROR, message: refusal.message },
    id: null,
  });
}

/**
 * Answers an authentication challenge: `401` with `WWW-Authenticate` when the challenge has one,
 * or `403`. The message comes from the authenticator and never echoes the credential.
 *
 * @param response - The response to write.
 * @param challenge - The challenge the authenticator chain chose.
 */
export function writeChallenge(response: ServerResponse, challenge: AuthenticationChallenge): void {
  const headers =
    challenge.wwwAuthenticate === undefined
      ? undefined
      : { "www-authenticate": challenge.wwwAuthenticate };
  writeRefusal(response, { status: challenge.status, message: challenge.message, headers });
}

/**
 * Answers an unexpected failure. When the response has already started (a streamed answer), the
 * connection is ended instead, because a status can no longer be sent.
 *
 * @param response - The response of the failed request.
 */
export function writeInternalError(response: ServerResponse): void {
  if (response.headersSent) {
    response.end();
    return;
  }
  writeRefusal(response, {
    status: HTTP_STATUS.internalServerError,
    message: "Internal server error",
    code: JSON_RPC_INTERNAL_ERROR,
  });
}
