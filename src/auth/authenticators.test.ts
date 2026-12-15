import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { type Env, loadEnv } from "../config/env.js";
import { createAuthenticators } from "./authenticators.js";
import { BearerAuthenticator } from "./bearer.js";
import { UnauthenticatedAuthenticator } from "./unauthenticated.js";

const FAKE_TOKEN = "fake-bearer-token-for-tests-0123456789";

/** The defaults, changed as the test needs. */
function envWith(overrides: Partial<Env>): Env {
  return { ...loadEnv({ variables: {} }), MCP_TRANSPORT: "http", ...overrides };
}

/** A logger that keeps every line it writes. */
function capturingLogger() {
  const lines: Record<string, unknown>[] = [];
  const logger = pino(
    { level: "trace" },
    { write: (line: string) => lines.push(JSON.parse(line)) },
  );
  return { logger, lines };
}

describe("createAuthenticators", () => {
  it("uses the bearer authenticator when a token is configured", () => {
    const { logger, lines } = capturingLogger();

    const authenticators = createAuthenticators(
      envWith({ MCP_HTTP_BEARER_TOKEN: FAKE_TOKEN }),
      logger,
    );

    expect(authenticators).toEqual([expect.any(BearerAuthenticator)]);
    expect(lines).toEqual([]);
  });

  it("ignores the unauthenticated opt-out when a token is configured, and says so", () => {
    const { logger, lines } = capturingLogger();
    const env = envWith({
      MCP_HTTP_BEARER_TOKEN: FAKE_TOKEN,
      MCP_HTTP_ALLOW_UNAUTHENTICATED: true,
    });

    const authenticators = createAuthenticators(env, logger);

    expect(authenticators).toEqual([expect.any(BearerAuthenticator)]);
    expect(lines).toMatchObject([{ level: 40, msg: expect.stringMatching(/is ignored/) }]);
  });

  it("accepts every request when only the opt-out is set, with a loud warning", () => {
    const { logger, lines } = capturingLogger();
    const env = envWith({ MCP_HTTP_ALLOW_UNAUTHENTICATED: true, MCP_HTTP_HOST: "0.0.0.0" });

    const authenticators = createAuthenticators(env, logger);

    expect(authenticators).toEqual([expect.any(UnauthenticatedAuthenticator)]);
    expect(lines).toMatchObject([
      {
        level: 40,
        tier: "full",
        execute: true,
        address: "0.0.0.0:3000",
        msg: expect.stringMatching(
          /^HTTP AUTHENTICATION IS OFF .* gets the full tier, with orca_execute on \(ORCA_MCP_EXECUTE\)/,
        ),
      },
    ]);
  });

  it("names the tier and says orca_execute is off when it is", () => {
    const { logger, lines } = capturingLogger();
    const env = envWith({
      MCP_HTTP_ALLOW_UNAUTHENTICATED: true,
      ORCA_MCP_TIER: "observe",
      ORCA_MCP_EXECUTE: false,
    });

    createAuthenticators(env, logger);

    expect(lines).toMatchObject([
      {
        tier: "observe",
        execute: false,
        msg: expect.stringContaining("gets the observe tier, with orca_execute off"),
      },
    ]);
  });

  it("puts OAuth first and the bearer token second when both are configured", () => {
    const oauth = new BearerAuthenticator("fake-oauth-stand-in-token-0123456789", "observe");
    const env = envWith({ MCP_OAUTH_ENABLED: true, MCP_HTTP_BEARER_TOKEN: FAKE_TOKEN });

    const authenticators = createAuthenticators(env, pino({ level: "silent" }), oauth);

    expect(authenticators).toHaveLength(2);
    expect(authenticators[0]).toBe(oauth);
    expect(authenticators[1]).toBeInstanceOf(BearerAuthenticator);
  });

  it("uses OAuth alone when no bearer token is configured", () => {
    const oauth = new BearerAuthenticator("fake-oauth-stand-in-token-0123456789", "observe");

    const authenticators = createAuthenticators(
      envWith({ MCP_OAUTH_ENABLED: true }),
      pino({ level: "silent" }),
      oauth,
    );

    expect(authenticators).toEqual([oauth]);
  });

  it("never adds the accept-everything authenticator to OAuth, and says the opt-out is ignored", () => {
    const { logger, lines } = capturingLogger();
    const oauth = new BearerAuthenticator("fake-oauth-stand-in-token-0123456789", "observe");
    const env = envWith({ MCP_OAUTH_ENABLED: true, MCP_HTTP_ALLOW_UNAUTHENTICATED: true });

    const authenticators = createAuthenticators(env, logger, oauth);

    expect(authenticators).toEqual([oauth]);
    expect(authenticators.some((entry) => entry instanceof UnauthenticatedAuthenticator)).toBe(
      false,
    );
    expect(lines).toMatchObject([
      {
        level: 40,
        msg: expect.stringMatching(/ALLOW_UNAUTHENTICATED=true is ignored: OAuth is on/),
      },
    ]);
  });

  it("refuses OAuth when the OAuth server's authenticator is missing", () => {
    const env = envWith({ MCP_OAUTH_ENABLED: true, MCP_HTTP_BEARER_TOKEN: FAKE_TOKEN });

    expect(() => createAuthenticators(env, pino({ level: "silent" }))).toThrow(/MCP_OAUTH_ENABLED/);
  });

  it("refuses to run with no scheme configured", () => {
    expect(() => createAuthenticators(envWith({}), pino({ level: "silent" }))).toThrow(
      /MCP_HTTP_BEARER_TOKEN/,
    );
  });

  it("never puts the token in a log line", () => {
    const { logger, lines } = capturingLogger();
    const env = envWith({
      MCP_HTTP_BEARER_TOKEN: FAKE_TOKEN,
      MCP_HTTP_ALLOW_UNAUTHENTICATED: true,
    });

    createAuthenticators(env, logger);

    expect(JSON.stringify(lines)).not.toContain(FAKE_TOKEN);
  });
});
