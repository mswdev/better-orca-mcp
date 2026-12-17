import { describe, expect, it } from "vitest";
import type { AuthContext } from "./auth-context.js";
import {
  AUTH_CONTEXT_EXTRA_KEY,
  readAuthContext,
  writeAuthContext,
} from "./auth-context-transfer.js";
import { TIERS } from "./tier.js";

const BEARER_CALLER: AuthContext = { scheme: "bearer", clientId: "bearer", tier: "full" };

/** A carrier whose context has one field replaced. */
function carrierWith(field: string, value: unknown): Record<string, unknown> {
  return { [AUTH_CONTEXT_EXTRA_KEY]: { ...BEARER_CALLER, [field]: value } };
}

describe("writeAuthContext and readAuthContext", () => {
  it("round-trips a context", () => {
    const caller: AuthContext = {
      ...BEARER_CALLER,
      scheme: "oauth",
      clientName: "Claude",
      grantId: "grant-1",
    };

    const read = readAuthContext(writeAuthContext(caller), "full");

    expect(read).toEqual(caller);
  });

  it("copies the context, so changing the carrier cannot change the caller's object", () => {
    const caller: AuthContext = { ...BEARER_CALLER };
    const carrier = writeAuthContext(caller);

    (carrier[AUTH_CONTEXT_EXTRA_KEY] as { tier: string }).tier = "observe";

    expect(caller.tier).toBe("full");
  });

  it.each(TIERS)("never raises a tier above the %s ceiling", (ceiling) => {
    const read = readAuthContext(writeAuthContext(BEARER_CALLER), ceiling);

    expect(read?.tier).toBe(ceiling);
  });

  it("keeps a tier that is already below the ceiling", () => {
    const caller: AuthContext = { ...BEARER_CALLER, tier: "message" };

    expect(readAuthContext(writeAuthContext(caller), "full")?.tier).toBe("message");
  });
});

describe("readAuthContext fails closed", () => {
  it.each([
    ["no carrier", undefined],
    ["an empty carrier", {}],
    ["a context that is not an object", { [AUTH_CONTEXT_EXTRA_KEY]: "bearer" }],
    ["an unknown tier", carrierWith("tier", "admin")],
    ["an unknown scheme", carrierWith("scheme", "basic")],
    ["an empty client id", carrierWith("clientId", "")],
    ["a client id that is not text", carrierWith("clientId", 7)],
    ["an overlong client name", carrierWith("clientName", "x".repeat(2049))],
    ["an empty grant id", carrierWith("grantId", "")],
    ["an overlong grant id", carrierWith("grantId", "x".repeat(2049))],
    ["an unexpected field", carrierWith("grantedBy", "someone")],
  ])("on %s", (_case, carrier) => {
    expect(readAuthContext(carrier, "full")).toBeUndefined();
  });

  it("on a context without a tier", () => {
    const { tier: _tier, ...withoutTier } = BEARER_CALLER;

    expect(readAuthContext({ [AUTH_CONTEXT_EXTRA_KEY]: withoutTier }, "full")).toBeUndefined();
  });
});
