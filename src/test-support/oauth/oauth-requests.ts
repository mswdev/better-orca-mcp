import { createHash, randomBytes } from "node:crypto";
import { LOCAL_CLIENT_ID } from "./client-metadata-documents.js";
import type { DriveResult, OAuthBrowser, OperatorInput } from "./oauth-browser.js";

/**
 * TEST SUPPORT ONLY: OAuth requests made by hand, as a client would make them, for the cases
 * the SDK client never produces (no scope, a replayed refresh token, a DPoP header, …).
 */

/** The loopback callback the local client listens on, at a fixed port. */
export const LOCAL_REDIRECT_URI = "http://localhost:43210/callback";

/** A PKCE verifier and its S256 challenge. */
export interface PkcePair {
  readonly verifier: string;
  readonly challenge: string;
}

/** The token endpoint's answer. */
export interface TokenResponse {
  readonly access_token?: string;
  readonly refresh_token?: string;
  readonly token_type?: string;
  readonly scope?: string;
  readonly error?: string;
}

const VERIFIER_BYTES = 32;

/** A fresh PKCE pair. */
export function pkcePair(): PkcePair {
  const verifier = randomBytes(VERIFIER_BYTES).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

/**
 * An authorization URL for the local client with PKCE S256, changed by `params`; a parameter
 * set to `undefined` is left out.
 *
 * @param origin - The server's origin.
 * @param pkce - The PKCE pair.
 * @param params - Parameters to add, change or (with `undefined`) remove.
 * @returns The URL.
 */
export function authorizationUrl(
  origin: string,
  pkce: PkcePair,
  params: Record<string, string | undefined> = {},
): URL {
  const all: Record<string, string | undefined> = {
    client_id: LOCAL_CLIENT_ID,
    redirect_uri: LOCAL_REDIRECT_URI,
    response_type: "code",
    state: "state-1",
    code_challenge: pkce.challenge,
    code_challenge_method: "S256",
    ...params,
  };
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(all)) {
    if (value !== undefined) {
      query.append(name, value);
    }
  }
  return new URL(`${origin}/oauth/authorize?${query.toString()}`);
}

/**
 * Posts a form.
 *
 * @param url - Where to.
 * @param fields - The fields.
 * @param headers - Extra headers.
 * @returns The response.
 */
export async function postForm(
  url: string,
  fields: Record<string, string>,
  headers: Record<string, string> = {},
): Promise<Response> {
  const body = new URLSearchParams(fields).toString();
  const formHeaders = { "content-type": "application/x-www-form-urlencoded", ...headers };
  return await fetch(url, { method: "POST", headers: formHeaders, body });
}

/** A completed manual sign-in. */
export interface ManualSignIn extends DriveResult {
  /** The token endpoint's answer, when a code came back. */
  readonly tokens?: TokenResponse;
}

/**
 * Signs in by hand: drives the authorization URL in the browser and exchanges the code.
 *
 * @param origin - The server's origin.
 * @param browser - The operator's browser.
 * @param request - What the operator does, and parameters to change in the authorization URL.
 * @returns The pages, the callback and the tokens.
 */
export async function signInManually(
  origin: string,
  browser: OAuthBrowser,
  request: { readonly input: OperatorInput; readonly params?: Record<string, string | undefined> },
): Promise<ManualSignIn> {
  const pkce = pkcePair();
  const result = await browser.drive(authorizationUrl(origin, pkce, request.params), request.input);
  const code = result.callback?.searchParams.get("code");
  if (code === null || code === undefined) {
    return result;
  }
  const clientId = request.params?.client_id ?? LOCAL_CLIENT_ID;
  const response = await postForm(`${origin}/oauth/token`, {
    grant_type: "authorization_code",
    code,
    code_verifier: pkce.verifier,
    redirect_uri: request.params?.redirect_uri ?? LOCAL_REDIRECT_URI,
    client_id: clientId,
  });
  return { ...result, tokens: (await response.json()) as TokenResponse };
}

/**
 * Asks for new tokens with a refresh token.
 *
 * @param origin - The server's origin.
 * @param refreshToken - The refresh token.
 * @param clientId - The client.
 * @returns The response.
 */
export async function refreshTokens(
  origin: string,
  refreshToken: string,
  clientId = LOCAL_CLIENT_ID,
) {
  return await postForm(`${origin}/oauth/token`, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: clientId,
  });
}

/** A `2026-07-28` `tools/list` request. */
const TOOLS_LIST = {
  headers: {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": "2026-07-28",
    "mcp-method": "tools/list",
  },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/list",
    params: {
      _meta: {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": {},
        "io.modelcontextprotocol/clientInfo": { name: "raw-test", version: "0.0.0" },
      },
    },
  }),
};

/**
 * Lists tools on `/mcp` with a bearer token, or none.
 *
 * @param mcpUrl - The server's `/mcp`.
 * @param accessToken - The token, if any.
 * @returns The response.
 */
export async function listTools(mcpUrl: URL, accessToken?: string): Promise<Response> {
  const authorization = accessToken === undefined ? {} : { authorization: `Bearer ${accessToken}` };
  return await fetch(mcpUrl, {
    method: "POST",
    headers: { ...TOOLS_LIST.headers, ...authorization },
    body: TOOLS_LIST.body,
  });
}
