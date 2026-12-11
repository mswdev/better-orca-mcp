import type { IncomingMessage } from "node:http";
import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { BEARER_CLIENT_ID, BearerAuthenticator } from "./bearer.js";

/** Obviously fake, and as long as the configuration requires. */
const FAKE_TOKEN = "fake-bearer-token-for-tests-0123456789";

const MISSING_TOKEN_CHALLENGE = {
  status: 401,
  wwwAuthenticate: 'Bearer realm="better-orca-mcp"',
  message: "Authentication required",
};

const INVALID_TOKEN_CHALLENGE = {
  status: 401,
  wwwAuthenticate: 'Bearer realm="better-orca-mcp", error="invalid_token"',
  message: "Invalid bearer token",
};

/** A request that carries only the given Authorization header. */
function requestWith(authorization?: string): IncomingMessage {
  return { headers: { authorization } } as IncomingMessage;
}

describe("BearerAuthenticator", () => {
  it("accepts the configured token as the bearer client at the server's tier", async () => {
    const authenticator = new BearerAuthenticator(FAKE_TOKEN, "message");

    const result = await authenticator.authenticate(requestWith(`Bearer ${FAKE_TOKEN}`));

    expect(result).toEqual({
      authenticated: true,
      auth: { scheme: "bearer", clientId: BEARER_CLIENT_ID, tier: "message" },
    });
  });

  it.each(["bearer", "BEARER"])("accepts the scheme written %s", async (scheme) => {
    const authenticator = new BearerAuthenticator(FAKE_TOKEN, "full");

    const result = await authenticator.authenticate(requestWith(`${scheme} ${FAKE_TOKEN}`));

    expect(result.authenticated).toBe(true);
  });

  it.each([
    ["no Authorization header", undefined],
    ["another scheme", `Basic ${FAKE_TOKEN}`],
    ["the scheme alone", "Bearer"],
    ["a token with a space inside", `Bearer ${FAKE_TOKEN} extra`],
  ])("challenges %s as a missing token", async (_label, header) => {
    const authenticator = new BearerAuthenticator(FAKE_TOKEN, "full");

    const result = await authenticator.authenticate(requestWith(header));

    expect(result).toEqual({ authenticated: false, challenge: MISSING_TOKEN_CHALLENGE });
  });

  it.each([
    ["a different token", "another-fake-token-for-tests-9876543210"],
    ["one character more", `${FAKE_TOKEN}0`],
    ["one character fewer", FAKE_TOKEN.slice(0, -1)],
    ["one character changed", `${FAKE_TOKEN.slice(0, -1)}X`],
    ["a different case", FAKE_TOKEN.toUpperCase()],
  ])("answers %s with the same invalid-token challenge", async (_label, presented) => {
    const authenticator = new BearerAuthenticator(FAKE_TOKEN, "full");

    const result = await authenticator.authenticate(requestWith(`Bearer ${presented}`));

    expect(result).toEqual({ authenticated: false, challenge: INVALID_TOKEN_CHALLENGE });
  });

  it("keeps no copy of the token", () => {
    const authenticator = new BearerAuthenticator(FAKE_TOKEN, "full");

    expect(inspect(authenticator, { depth: Number.POSITIVE_INFINITY })).not.toContain(FAKE_TOKEN);
  });
});
