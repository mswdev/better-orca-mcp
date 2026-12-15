import { describe, expect, it } from "vitest";
import { MIN_REGISTERED_SECRET_LENGTH, registerSecretValues } from "../redaction.js";
import { MIN_BEARER_TOKEN_LENGTH, MIN_OPERATOR_PASSWORD_LENGTH } from "./env-schema.js";

describe("the secrets start-up registers", () => {
  it.each([
    ["MCP_HTTP_BEARER_TOKEN", MIN_BEARER_TOKEN_LENGTH],
    ["MCP_OAUTH_OPERATOR_PASSWORD", MIN_OPERATOR_PASSWORD_LENGTH],
  ])("%s's minimum is at or above the registry's floor", (_name, minimum) => {
    expect(minimum).toBeGreaterThanOrEqual(MIN_REGISTERED_SECRET_LENGTH);
  });

  it("are all registered at their minimum length", () => {
    const token = "t".repeat(MIN_BEARER_TOKEN_LENGTH);
    const password = "p".repeat(MIN_OPERATOR_PASSWORD_LENGTH);

    const refused = registerSecretValues([token, password]);

    expect(refused).toBe(0);
  });
});
