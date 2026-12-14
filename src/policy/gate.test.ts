import { describe, expect, it } from "vitest";
import { POLICY_DENIAL_REASONS } from "./gate.js";

describe("POLICY_DENIAL_REASONS", () => {
  it("includes every reason the contract names", () => {
    expect(POLICY_DENIAL_REASONS).toEqual(
      expect.arrayContaining([
        "tier",
        "self_over_http",
        "unclassified",
        "denied_by_pattern",
        "target_not_allowed",
        "confirmation_declined",
        "confirmation_unavailable",
        "confirmation_pending",
        "sandbox_destructive",
        "arguments_refused",
        "uncatalogued_over_http",
        "streaming_method",
        "local_path_over_http",
        "class_limit",
      ]),
    );
  });
});
