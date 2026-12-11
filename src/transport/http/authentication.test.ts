import type { IncomingMessage } from "node:http";
import { describe, expect, it } from "vitest";
import type { AuthContext } from "../../policy/auth-context.js";
import { readAuthContext } from "../../policy/auth-context-transfer.js";
import type {
  AuthenticationChallenge,
  AuthenticationResult,
  RequestAuthenticator,
} from "../authenticator.js";
import { authenticateRequest, toAuthInfo } from "./authentication.js";

const REQUEST = { headers: {} } as IncomingMessage;

const CALLER: AuthContext = { scheme: "bearer", clientId: "bearer", tier: "full" };
const OTHER_CALLER: AuthContext = { scheme: "oauth", clientId: "client-1", tier: "observe" };

const MISSING: AuthenticationChallenge = { status: 401, wwwAuthenticate: "Bearer", message: "a" };
const ALSO_MISSING: AuthenticationChallenge = { status: 401, message: "b" };
const FORBIDDEN: AuthenticationChallenge = { status: 403, message: "c" };
const ALSO_FORBIDDEN: AuthenticationChallenge = { status: 403, message: "d" };

/** An authenticator that always answers the same and counts its calls. */
class FixedAuthenticator implements RequestAuthenticator {
  calls = 0;

  constructor(private readonly result: AuthenticationResult) {}

  async authenticate(): Promise<AuthenticationResult> {
    this.calls += 1;
    return this.result;
  }
}

const accepts = (auth: AuthContext) => new FixedAuthenticator({ authenticated: true, auth });
const refuses = (challenge: AuthenticationChallenge) =>
  new FixedAuthenticator({ authenticated: false, challenge });

describe("authenticateRequest", () => {
  it("returns the first success and stops there", async () => {
    const later = accepts(OTHER_CALLER);

    const result = await authenticateRequest([refuses(MISSING), accepts(CALLER), later], REQUEST);

    expect(result).toEqual({ authenticated: true, auth: CALLER });
    expect(later.calls).toBe(0);
  });

  it("answers the first 403 over any 401", async () => {
    const chain = [refuses(MISSING), refuses(FORBIDDEN), refuses(ALSO_FORBIDDEN)];

    const result = await authenticateRequest(chain, REQUEST);

    expect(result).toEqual({ authenticated: false, challenge: FORBIDDEN });
  });

  it("answers the first authenticator's 401 when every one answers 401", async () => {
    const result = await authenticateRequest([refuses(MISSING), refuses(ALSO_MISSING)], REQUEST);

    expect(result).toEqual({ authenticated: false, challenge: MISSING });
  });

  it("answers a generic 401 with no authenticators", async () => {
    const result = await authenticateRequest([], REQUEST);

    expect(result).toEqual({
      authenticated: false,
      challenge: { status: 401, message: "Authentication required" },
    });
  });

  it("fails when an authenticator throws", async () => {
    const broken: RequestAuthenticator = {
      authenticate: async () => {
        throw new Error("store unavailable");
      },
    };

    await expect(authenticateRequest([broken, accepts(CALLER)], REQUEST)).rejects.toThrow(
      "store unavailable",
    );
  });
});

describe("toAuthInfo", () => {
  it("carries the caller's context in extra, where the factory reads it", () => {
    const info = toAuthInfo(CALLER);

    expect(readAuthContext(info.extra, "full")).toEqual(CALLER);
  });

  it("never carries a credential", () => {
    const info = toAuthInfo(CALLER);

    expect(info).toMatchObject({ token: "", clientId: "bearer", scopes: [] });
  });
});
