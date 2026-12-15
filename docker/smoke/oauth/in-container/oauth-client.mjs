// Runs in a throwaway container that shares the server container's network namespace (`docker
// run --network container:<server>`), piped to `node --input-type=module -`. It plays an OAuth
// client and the operator's browser against the server at http://127.0.0.1:3000, with fake
// values, and prints one JSON line: the checks it made, and the client's state for the next step.
// The harness treats every value in that state as a secret and never prints it; no check detail
// holds a token, code or password.
//
// SMOKE_OAUTH_MODE picks the step:
//   anonymous       the metadata documents and the 401 challenge, with no token
//   lock            wrong passwords until sign-in from this address locks (SMOKE_OAUTH_ATTEMPTS
//                   of them), opening a new sign-in each time one ends
//   sign-in         register, authorize, consent at SMOKE_OAUTH_TIER, exchange the code, call a
//                   tool, refresh; prints the state
//   revoke          the client revokes its access token (SMOKE_OAUTH_STATE: one state)
//   check-revoked   each state's access token is refused and its refresh token too
//                   (SMOKE_OAUTH_STATE: an array of states)
//
// SMOKE_OAUTH_SOURCE, when set, is sent as X-Forwarded-For on every request: the server trusts
// its own loopback address as a proxy, so each step can come from an address of its own.

const ORIGIN = "http://127.0.0.1:3000";
const MCP_URL = `${ORIGIN}/mcp`;
const RESOURCE_METADATA_URL = `${ORIGIN}/.well-known/oauth-protected-resource/mcp`;
const SERVER_METADATA_URL = `${ORIGIN}/.well-known/oauth-authorization-server`;
/** A loopback callback on the server's default redirect allow-list; nothing listens there. */
const REDIRECT_URI = "http://127.0.0.1/callback";
const MAX_REDIRECTS = 10;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
/** A 2025-era revision the server answers statelessly, so no session is needed. */
const PROTOCOL_VERSION = "2025-11-25";
const STATUS_OK = 200;
const STATUS_BAD_REQUEST = 400;
const STATUS_UNAUTHORIZED = 401;
const STATUS_TOO_MANY_REQUESTS = 429;
/** The address a trusted proxy would forward for this step; none when unset. */
const SOURCE_HEADERS = process.env.SMOKE_OAUTH_SOURCE
  ? { "x-forwarded-for": process.env.SMOKE_OAUTH_SOURCE }
  : {};
const VERIFIER_BYTES = 32;
/** Shorter values are flags and names, not credentials; matching them would flag every log. */
const MIN_SECRET_LENGTH = 16;
const FORM_PATTERN = /<form[^>]*action="([^"]*)"[^>]*>([\s\S]*?)<\/form>/;
const HIDDEN_INPUT_PATTERN = /<input type="hidden" name="([^"]+)" value="([^"]*)">/g;
const TIER_INPUT_PATTERN = /name="tier" value="([^"]+)"/g;

/** @type {{ name: string, ok: boolean, detail: string }[]} */
const checks = [];
/** Every code, token and cookie value seen, for the harness to look for in the server's log. */
const secrets = new Set();

/** A failure this script describes itself; other errors are reported by name only. */
class StepFailure extends Error {}

/**
 * Keeps a secret value for the harness's log scan.
 *
 * @param {unknown} value - A code, token or cookie value; ignored unless a string of at least
 *   MIN_SECRET_LENGTH characters.
 * @returns {unknown} The value.
 */
function keep(value) {
  if (typeof value === "string" && value.length >= MIN_SECRET_LENGTH) {
    secrets.add(value);
  }
  return value;
}

/**
 * Records one check.
 *
 * @param {string} name - What was checked.
 * @param {boolean} ok - Whether it held.
 * @param {string} detail - What was seen; never a secret.
 */
function record(name, ok, detail) {
  checks.push({ name, ok, detail });
}

/**
 * Sends a request without following redirects, keeping the cookies a browser would.
 *
 * @param {URL | string} url - Where to send it.
 * @param {RequestInit} init - Method, headers and body.
 * @param {Map<string, string>} [jar] - Cookies, read and updated.
 * @returns {Promise<Response>} The answer.
 */
async function send(url, init, jar = new Map()) {
  const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
  const headers = { ...SOURCE_HEADERS, ...init.headers, ...(cookie === "" ? {} : { cookie }) };
  const response = await fetch(url, { ...init, headers, redirect: "manual" });
  for (const line of response.headers.getSetCookie()) {
    const [pair] = line.split(";");
    const separator = pair.indexOf("=");
    jar.set(pair.slice(0, separator), keep(pair.slice(separator + 1)));
  }
  return response;
}

/**
 * Follows redirects on the server, as a browser would, until a page or the client's callback.
 *
 * @param {Response} first - A response from the server.
 * @param {Map<string, string>} jar - The browser's cookies.
 * @returns {Promise<{ page?: { status: number, html: string }, callback?: URL }>} Where it stopped.
 */
async function follow(first, jar) {
  let response = first;
  for (let step = 0; step < MAX_REDIRECTS; step += 1) {
    const location = response.headers.get("location");
    if (!REDIRECT_STATUSES.has(response.status) || location === null) {
      return { page: { status: response.status, html: await response.text() } };
    }
    const next = new URL(location, ORIGIN);
    if (next.origin !== ORIGIN) {
      return { callback: next };
    }
    response = await send(next, { method: "GET" }, jar);
  }
  throw new StepFailure("too many redirects");
}

/**
 * Posts a form body.
 *
 * @param {string} url - Where to post it.
 * @param {Record<string, string>} fields - The fields.
 * @param {Map<string, string>} [jar] - Cookies, for a browser form.
 * @returns {Promise<Response>} The answer.
 */
async function postForm(url, fields, jar) {
  const headers = {
    "content-type": "application/x-www-form-urlencoded",
    "sec-fetch-site": "same-origin",
  };
  return await send(url, { method: "POST", headers, body: new URLSearchParams(fields) }, jar);
}

/**
 * A PKCE verifier and its S256 challenge.
 *
 * @returns {Promise<{ verifier: string, challenge: string }>} The pair.
 */
async function pkcePair() {
  const verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(VERIFIER_BYTES))).toString(
    "base64url",
  );
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: Buffer.from(digest).toString("base64url") };
}

/**
 * Reads the endpoints from the authorization server's metadata.
 *
 * @returns {Promise<Record<string, string>>} The metadata document.
 */
async function serverMetadata() {
  return await (await fetch(SERVER_METADATA_URL)).json();
}

/**
 * Registers a public client that uses the loopback callback.
 *
 * @param {Record<string, string>} metadata - The server's metadata.
 * @returns {Promise<string>} The client id the server gave.
 */
async function register(metadata) {
  const response = await fetch(metadata.registration_endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Image smoke client",
      redirect_uris: [REDIRECT_URI],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  });
  record("the client registers itself", response.status === 201, `${response.status}`);
  return (await response.json()).client_id;
}

/**
 * Opens the authorization request in a new browser and follows it to the consent page.
 *
 * @param {{ metadata: Record<string, string>, clientId: string, challenge: string }} request - What to ask for.
 * @returns {Promise<{ jar: Map<string, string>, html: string, status: number }>} The page.
 */
async function openConsentPage(request) {
  const url = new URL(request.metadata.authorization_endpoint);
  url.search = new URLSearchParams({
    client_id: request.clientId,
    redirect_uri: REDIRECT_URI,
    response_type: "code",
    state: "smoke-state",
    code_challenge: request.challenge,
    code_challenge_method: "S256",
    resource: MCP_URL,
  }).toString();
  const jar = new Map();
  const stop = await follow(await send(url, { method: "GET" }, jar), jar);
  return { jar, html: stop.page?.html ?? "", status: stop.page?.status ?? 0 };
}

/**
 * Submits the consent form on a page.
 *
 * @param {{ jar: Map<string, string>, html: string }} page - The page and the browser's cookies.
 * @param {Record<string, string>} input - What the operator types and chooses.
 * @returns {Promise<{ page?: { status: number, html: string }, callback?: URL }>} Where it stopped.
 */
async function submitConsent(page, input) {
  const form = FORM_PATTERN.exec(page.html);
  if (form === null) {
    throw new StepFailure("the page has no form");
  }
  const fields = {};
  for (const [, name, value] of form[2].matchAll(HIDDEN_INPUT_PATTERN)) {
    fields[name] = value.replaceAll("&amp;", "&");
  }
  const response = await postForm(new URL(form[1], ORIGIN), { ...fields, ...input }, page.jar);
  return await follow(response, page.jar);
}

/** The metadata documents and the 401 challenge, with no token. */
async function checkAnonymous() {
  const resource = await (await fetch(RESOURCE_METADATA_URL)).json();
  record(
    "the protected-resource metadata names /mcp and this server on the public origin",
    resource.resource === MCP_URL && resource.authorization_servers?.includes(ORIGIN),
    `resource ${resource.resource}`,
  );
  const metadata = await serverMetadata();
  record(
    "the authorization server metadata has the public origin as its issuer",
    metadata.issuer === ORIGIN && metadata.authorization_response_iss_parameter_supported === true,
    `issuer ${metadata.issuer}`,
  );
  const response = await fetch(MCP_URL, { method: "POST", body: "{}" });
  const challenge = response.headers.get("www-authenticate") ?? "";
  record(
    "POST /mcp without a token answers 401 pointing at the metadata",
    response.status === STATUS_UNAUTHORIZED && challenge.includes(RESOURCE_METADATA_URL),
    `${response.status}`,
  );
}

/**
 * Wrong passwords until sign-in from this address locks. One sign-in accepts only a few, so a
 * new one is opened each time one ends, as a stranger with no credential can.
 */
async function checkLock() {
  const metadata = await serverMetadata();
  const clientId = await register(metadata);
  const request = { metadata, clientId, challenge: (await pkcePair()).challenge };
  const attempts = Number(process.env.SMOKE_OAUTH_ATTEMPTS);
  const wrong = `${process.env.MCP_OAUTH_OPERATOR_PASSWORD}-wrong`;
  let page = await openConsentPage(request);
  let signIns = 1;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (page.html.includes("Sign-in ended")) {
      page = await openConsentPage(request);
      signIns += 1;
    }
    const stop = await submitConsent(page, { password: wrong, tier: "observe", decision: "allow" });
    page = { jar: page.jar, html: stop.page?.html ?? "", status: stop.page?.status ?? 0 };
  }
  record(
    `${attempts} wrong passwords, over ${signIns} sign-ins, lock sign-in from this address`,
    page.status === STATUS_TOO_MANY_REQUESTS && page.html.includes("from your address"),
    `${page.status}`,
  );
}

/**
 * Exchanges the code at the token endpoint.
 *
 * @param {Record<string, string>} metadata - The server's metadata.
 * @param {Record<string, string>} fields - The grant's fields.
 * @returns {Promise<{ status: number, tokens: Record<string, string> }>} The answer.
 */
async function requestTokens(metadata, fields) {
  const response = await postForm(metadata.token_endpoint, { ...fields, resource: MCP_URL });
  const tokens = await response.json();
  keep(tokens.access_token);
  keep(tokens.refresh_token);
  return { status: response.status, tokens };
}

/**
 * Sends one JSON-RPC request to /mcp with a token.
 *
 * @param {string} token - The access token.
 * @param {string} method - The JSON-RPC method.
 * @param {Record<string, unknown>} params - Its parameters.
 * @returns {Promise<{ status: number, message?: Record<string, unknown> }>} The answer.
 */
async function callMcp(token, method, params) {
  const response = await fetch(MCP_URL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": PROTOCOL_VERSION,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await response.text();
  const data = body.split("\n").find((line) => line.startsWith("data:"));
  const text = data === undefined ? body : data.slice("data:".length);
  return { status: response.status, message: response.ok ? JSON.parse(text) : undefined };
}

/**
 * Consents at the tier on the page and reads the code from the callback.
 *
 * @param {{ jar: Map<string, string>, html: string }} page - The consent page.
 * @param {string} tier - The tier to choose.
 * @returns {Promise<string>} The authorization code.
 */
async function consentForCode(page, tier) {
  const offered = [...page.html.matchAll(TIER_INPUT_PATTERN)].map((match) => match[1]);
  record(
    "the consent page offers tiers up to the server tier",
    offered.length > 0,
    offered.join(", "),
  );
  const password = process.env.MCP_OAUTH_OPERATOR_PASSWORD ?? "";
  const stop = await submitConsent(page, { password, tier, decision: "allow" });
  const callback = stop.callback;
  const isReturned =
    callback?.origin === new URL(REDIRECT_URI).origin &&
    callback.searchParams.get("iss") === ORIGIN &&
    callback.searchParams.get("state") === "smoke-state";
  record("the approval returns a code with iss and state to the callback", isReturned, "callback");
  return keep(callback?.searchParams.get("code")) ?? "";
}

/** The full sign-in, a tool call, and a refresh. */
async function signIn() {
  const tier = process.env.SMOKE_OAUTH_TIER ?? "";
  const metadata = await serverMetadata();
  const clientId = await register(metadata);
  const pkce = await pkcePair();
  const page = await openConsentPage({ metadata, clientId, challenge: pkce.challenge });
  const code = await consentForCode(page, tier);
  const exchange = await requestTokens(metadata, {
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT_URI,
    code_verifier: pkce.verifier,
    client_id: clientId,
  });
  record(
    `the code exchange issues tokens scoped to the ${tier} tier`,
    exchange.status === STATUS_OK && exchange.tokens.scope?.split(" ").includes(`orca:${tier}`),
    `${exchange.status}, scope ${exchange.tokens.scope}`,
  );
  await checkToolCall(exchange.tokens.access_token);
  return await refresh(metadata, clientId, exchange.tokens.refresh_token);
}

/**
 * Initializes, lists the tools and calls one with the access token.
 *
 * @param {string} accessToken - The token to present.
 */
async function checkToolCall(accessToken) {
  const initialize = await callMcp(accessToken, "initialize", {
    protocolVersion: PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: "better-orca-mcp-image-smoke", version: "0.0.0" },
  });
  record(
    "MCP initialize succeeds with the access token",
    initialize.status === STATUS_OK,
    `${initialize.status}`,
  );
  const call = await callMcp(accessToken, "tools/call", {
    name: "orca_targets",
    arguments: { checkHealth: false },
  });
  const result = call.message?.result;
  record(
    "a tools/call of orca_targets succeeds with the access token",
    call.status === STATUS_OK && result !== undefined && result.isError !== true,
    `${call.status}`,
  );
}

/**
 * Refreshes the tokens and uses the new access token.
 *
 * @param {Record<string, string>} metadata - The server's metadata.
 * @param {string} clientId - The client.
 * @param {string} refreshToken - The refresh token to use.
 * @returns {Promise<{ clientId: string, accessToken: string, refreshToken: string }>} The state.
 */
async function refresh(metadata, clientId, refreshToken) {
  const fields = { grant_type: "refresh_token", refresh_token: refreshToken, client_id: clientId };
  const { status, tokens } = await requestTokens(metadata, fields);
  const rotated = tokens.refresh_token !== undefined && tokens.refresh_token !== refreshToken;
  record(
    "a refresh issues new tokens and rotates the refresh token",
    status === STATUS_OK && rotated,
    `${status}`,
  );
  const listing = await callMcp(tokens.access_token, "tools/list", {});
  record(
    "the refreshed access token lists the tools",
    listing.status === STATUS_OK,
    `${listing.status}`,
  );
  return { clientId, accessToken: tokens.access_token, refreshToken: tokens.refresh_token };
}

/** The client revokes its access token, and with it the grant. */
async function revoke() {
  const state = JSON.parse(process.env.SMOKE_OAUTH_STATE ?? "{}");
  const metadata = await serverMetadata();
  const response = await postForm(metadata.revocation_endpoint, {
    token: state.accessToken,
    client_id: state.clientId,
  });
  record(
    "the client revokes its access token",
    response.status === STATUS_OK,
    `${response.status}`,
  );
}

/** Each revoked grant's tokens are refused. */
async function checkRevoked() {
  const states = JSON.parse(process.env.SMOKE_OAUTH_STATE ?? "[]");
  const metadata = await serverMetadata();
  for (const [index, state] of states.entries()) {
    const call = await callMcp(state.accessToken, "tools/list", {});
    const fields = {
      grant_type: "refresh_token",
      refresh_token: state.refreshToken,
      client_id: state.clientId,
    };
    const { status } = await requestTokens(metadata, fields);
    record(
      `revoked grant ${index + 1}: its access token answers 401 and its refresh token is refused`,
      call.status === STATUS_UNAUTHORIZED && status === STATUS_BAD_REQUEST,
      `${call.status}, ${status}`,
    );
  }
}

const STEPS = {
  anonymous: checkAnonymous,
  lock: checkLock,
  "sign-in": signIn,
  revoke,
  "check-revoked": checkRevoked,
};

/** Runs the step the harness asked for and prints the outcome as one JSON line. */
async function main() {
  const step = STEPS[process.env.SMOKE_OAUTH_MODE ?? ""];
  let state;
  try {
    state = step === undefined ? undefined : await step();
    if (step === undefined) {
      record("the step is known", false, "unknown SMOKE_OAUTH_MODE");
    }
  } catch (error) {
    const detail = error instanceof StepFailure ? error.message : `${error?.name ?? "error"}`;
    record("the client ran to the end", false, detail);
  }
  process.stdout.write(`${JSON.stringify({ checks, state, secrets: [...secrets] })}\n`);
}

await main();
