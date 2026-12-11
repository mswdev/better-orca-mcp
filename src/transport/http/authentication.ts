import type { IncomingMessage } from "node:http";
import type { AuthInfo } from "@modelcontextprotocol/server";
import type { AuthContext } from "../../policy/auth-context.js";
import { writeAuthContext } from "../../policy/auth-context-transfer.js";
import type {
  AuthenticationChallenge,
  AuthenticationResult,
  RequestAuthenticator,
} from "../authenticator.js";
import { HTTP_STATUS } from "./responses.js";

/** Answered when no authenticator is configured; the transport refuses to start that way anyway. */
const NO_AUTHENTICATOR_CHALLENGE: AuthenticationChallenge = {
  status: HTTP_STATUS.unauthorized,
  message: "Authentication required",
};

/**
 * Authenticates a request with the configured authenticators, using the chain rule documented on
 * {@link RequestAuthenticator}: they run in order and the first success wins; when none succeeds
 * the answer is the first `403` challenge, otherwise the first authenticator's `401` challenge.
 * An authenticator that throws ends the chain with that error: the request is not authenticated.
 *
 * @param authenticators - The configured authenticators, in order.
 * @param request - The request; authenticators read its headers only.
 * @returns The first success, or the challenge to answer with.
 */
export async function authenticateRequest(
  authenticators: readonly RequestAuthenticator[],
  request: IncomingMessage,
): Promise<AuthenticationResult> {
  const challenges: AuthenticationChallenge[] = [];
  for (const authenticator of authenticators) {
    // In order on purpose: a later authenticator runs only when the earlier ones refused.
    const result = await authenticator.authenticate(request);
    if (result.authenticated) {
      return result;
    }
    challenges.push(result.challenge);
  }
  return { authenticated: false, challenge: chooseChallenge(challenges) };
}

/** The first `403`, else the first challenge, else a generic `401`. */
function chooseChallenge(challenges: readonly AuthenticationChallenge[]): AuthenticationChallenge {
  const forbidden = challenges.find((challenge) => challenge.status === HTTP_STATUS.forbidden);
  return forbidden ?? challenges[0] ?? NO_AUTHENTICATOR_CHALLENGE;
}

/**
 * Wraps a caller's context in the MCP SDK's `AuthInfo`, which `toNodeHandler` reads from
 * `request.auth` and passes to the server factory as `authInfo` (`@modelcontextprotocol/node`
 * `NodeIncomingMessageLike.auth`). The context travels in `extra`; `token` stays empty, so the
 * presented credential never reaches a tool handler through `ctx.http.authInfo`.
 *
 * @param auth - The authenticated caller.
 * @returns The SDK's pass-through authentication record.
 */
export function toAuthInfo(auth: AuthContext): AuthInfo {
  return { token: "", clientId: auth.clientId, scopes: [], extra: writeAuthContext(auth) };
}
