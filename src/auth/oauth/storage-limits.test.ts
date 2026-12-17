import { describe, expect, it } from "vitest";
import {
  FULL_CADENCE_REFRESHES_PER_GRANT,
  isStoredModel,
  MAX_ACCESS_TOKENS_PER_GRANT,
  MAX_CONSUMED_REFRESH_TOKENS,
  MAX_CONSUMED_REFRESH_TOKENS_PER_GRANT,
  MAX_GRANTS,
  MAX_REFRESH_TOKENS_PER_GRANT,
  MAX_TOTAL_PAYLOAD_BYTES,
  MODEL_STORAGE_RULES,
  OAuthStorageLimitError,
} from "./storage-limits.js";

describe("MODEL_STORAGE_RULES", () => {
  it("keeps every model's rows times its payload limit within the total", () => {
    const rules = Object.values(MODEL_STORAGE_RULES);

    const total = rules.reduce((sum, rule) => sum + rule.maxRows * rule.maxPayloadBytes, 0);

    expect(total).toBeLessThanOrEqual(MAX_TOTAL_PAYLOAD_BYTES);
  });

  it("lets every grant hold its full share of tokens", () => {
    expect(MODEL_STORAGE_RULES.AccessToken.maxRows).toBe(MAX_GRANTS * MAX_ACCESS_TOKENS_PER_GRANT);
    expect(MODEL_STORAGE_RULES.RefreshToken.maxRows).toBe(
      MAX_GRANTS * MAX_REFRESH_TOKENS_PER_GRANT,
    );
  });

  it("evicts only in the models anyone can write, and refuses in the rest", () => {
    const evicting = Object.entries(MODEL_STORAGE_RULES)
      .filter(([, rule]) => rule.whenFull === "evictOldest")
      .map(([model]) => model)
      .sort();

    expect(evicting).toEqual(["Client", "Interaction", "Session"]);
  });

  it("hashes the id of every model whose id a client or browser presents", () => {
    const hashed = Object.entries(MODEL_STORAGE_RULES)
      .filter(([, rule]) => rule.credentialId)
      .map(([model]) => model)
      .sort();

    expect(hashed).toEqual([
      "AccessToken",
      "AuthorizationCode",
      "Interaction",
      "RefreshToken",
      "Session",
    ]);
  });
});

describe("the bounds on used refresh tokens", () => {
  it("let a client that refreshes at half its access token's life keep its grant", () => {
    const halfLifeRefreshes = 2 * FULL_CADENCE_REFRESHES_PER_GRANT;

    expect(MAX_CONSUMED_REFRESH_TOKENS_PER_GRANT).toBeGreaterThan(halfLifeRefreshes);
  });

  it("let every grant the store keeps refresh at full cadence for its whole life", () => {
    expect(MAX_CONSUMED_REFRESH_TOKENS).toBeGreaterThanOrEqual(
      MAX_GRANTS * FULL_CADENCE_REFRESHES_PER_GRANT,
    );
    expect(MAX_CONSUMED_REFRESH_TOKENS).toBeGreaterThan(MAX_CONSUMED_REFRESH_TOKENS_PER_GRANT);
  });
});

describe("isStoredModel", () => {
  it("accepts a model the store keeps", () => {
    expect(isStoredModel("RefreshToken")).toBe(true);
  });

  it.each(["ReplayDetection", "DeviceCode", "RegistrationAccessToken", "toString", "__proto__"])(
    "refuses %s",
    (name) => {
      expect(isStoredModel(name)).toBe(false);
    },
  );
});

describe("OAuthStorageLimitError", () => {
  it("is an Error with its own name", () => {
    const error = new OAuthStorageLimitError("full");

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("OAuthStorageLimitError");
  });
});
