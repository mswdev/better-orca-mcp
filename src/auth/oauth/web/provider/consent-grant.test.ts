import type Provider from "oidc-provider";
import { describe, expect, it } from "vitest";
import { saveConsentGrant } from "./consent-grant.js";

const RESOURCE = "https://orca.example.com/mcp";

/** A grant that records what the approval did to it. */
class RecordingGrant {
  static last?: RecordingGrant;
  readonly calls: string[] = [];

  constructor(readonly properties: Record<string, unknown>) {
    RecordingGrant.last = this;
  }
  addResourceScope(resource: string, scope: string) {
    this.calls.push(`add ${resource} ${scope}`);
  }
  rejectResourceScope(resource: string, scope: string) {
    this.calls.push(`reject ${resource} ${scope}`);
  }
  addOIDCScope(scope: string) {
    this.calls.push(`add oidc ${scope}`);
  }
  rejectOIDCScope(scope: string) {
    this.calls.push(`reject oidc ${scope}`);
  }
  async save() {
    return "grant-1";
  }
}

const provider = { Grant: RecordingGrant } as unknown as Provider;

describe("saveConsentGrant", () => {
  it("grants the chosen tier and offline_access, and rejects every other requested scope", async () => {
    const requestedScope = "orca:observe orca:full offline_access openid";

    const grantId = await saveConsentGrant({
      provider,
      clientId: "client-1",
      requestedScope,
      tier: "observe",
      resource: RESOURCE,
    });

    expect(grantId).toBe("grant-1");
    expect(RecordingGrant.last?.properties).toEqual({
      accountId: "operator",
      clientId: "client-1",
    });
    expect(RecordingGrant.last?.calls).toEqual([
      `add ${RESOURCE} orca:observe`,
      `reject ${RESOURCE} orca:full offline_access openid`,
      "add oidc offline_access",
      "reject oidc orca:observe orca:full openid",
    ]);
  });

  it("records the chosen tier as rejected in the OIDC sense, so consent is not asked again", async () => {
    await saveConsentGrant({
      provider,
      clientId: "client-1",
      requestedScope: "orca:message",
      tier: "message",
      resource: RESOURCE,
    });

    expect(RecordingGrant.last?.calls).toEqual([
      `add ${RESOURCE} orca:message`,
      "reject oidc orca:message",
    ]);
  });

  it("grants only the tier when the requested scope is not text", async () => {
    await saveConsentGrant({
      provider,
      clientId: "client-1",
      requestedScope: undefined,
      tier: "message",
      resource: RESOURCE,
    });

    expect(RecordingGrant.last?.calls).toEqual([`add ${RESOURCE} orca:message`]);
  });
});
