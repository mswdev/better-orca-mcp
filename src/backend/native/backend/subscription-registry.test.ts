import { describe, expect, it } from "vitest";
import { parseTargetName } from "../../../fleet/target.js";
import type { BackendSubscription } from "../../backend.js";
import { SubscriptionRegistry } from "./subscription-registry.js";

const HARNESS = parseTargetName("harness");
const OTHER = parseTargetName("other");
const CONTEXT = {
  target: HARNESS,
  operation: { surface: "rpc" as const, name: "terminal.subscribe" },
};

/** A subscription that counts its closes. */
function countingSubscription(): BackendSubscription & { closes: number } {
  const subscription = {
    closes: 0,
    close: async () => {
      subscription.closes += 1;
    },
  };
  return subscription;
}

describe("SubscriptionRegistry", () => {
  it("refuses one subscription past a target's cap, and counts targets apart", () => {
    const registry = new SubscriptionRegistry(1);
    registry.reserve(HARNESS, countingSubscription(), CONTEXT);

    const overCap = () => registry.reserve(HARNESS, countingSubscription(), CONTEXT);

    expect(overCap).toThrow(
      expect.objectContaining({ code: "backend_unavailable", target: "harness" }),
    );
    expect(() => registry.reserve(OTHER, countingSubscription(), CONTEXT)).not.toThrow();
  });

  it("frees a place when a subscription is released, and ignores unknown releases", () => {
    const registry = new SubscriptionRegistry(1);
    const first = countingSubscription();
    registry.reserve(HARNESS, first, CONTEXT);

    registry.release(HARNESS, first);
    registry.release(OTHER, first);

    expect(() => registry.reserve(HARNESS, countingSubscription(), CONTEXT)).not.toThrow();
  });

  it("closes every open subscription", async () => {
    const registry = new SubscriptionRegistry(2);
    const [first, second, third] = [
      countingSubscription(),
      countingSubscription(),
      countingSubscription(),
    ];
    registry.reserve(HARNESS, first, CONTEXT);
    registry.reserve(HARNESS, second, CONTEXT);
    registry.reserve(OTHER, third, CONTEXT);

    await registry.closeAll();

    expect([first.closes, second.closes, third.closes]).toEqual([1, 1, 1]);
  });
});
