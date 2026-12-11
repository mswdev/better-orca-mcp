import { describe, expect, it } from "vitest";
import { UNAUTHENTICATED_CLIENT_ID, UnauthenticatedAuthenticator } from "./unauthenticated.js";

describe("UnauthenticatedAuthenticator", () => {
  it("accepts every request as scheme none at the server's tier", async () => {
    const authenticator = new UnauthenticatedAuthenticator("observe");

    const result = await authenticator.authenticate();

    expect(result).toEqual({
      authenticated: true,
      auth: { scheme: "none", clientId: UNAUTHENTICATED_CLIENT_ID, tier: "observe" },
    });
  });
});
