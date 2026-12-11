import { describe, expect, it } from "vitest";
import { HarnessWaitError, waitFor } from "./wait-for.js";

/** Short enough to keep the unit tests fast. */
const TEST_TIMEOUT_MS = 50;
const TEST_INTERVAL_MS = 1;
const READY_AFTER_LOOKS = 3;

describe("waitFor", () => {
  it("returns the first value the probe finds", async () => {
    let looks = 0;
    const probe = async () => {
      looks += 1;
      return looks >= READY_AFTER_LOOKS ? "ready" : undefined;
    };

    const value = await waitFor(probe, { waitingFor: "the probe", intervalMs: TEST_INTERVAL_MS });

    expect(value).toBe("ready");
    expect(looks).toBe(READY_AFTER_LOOKS);
  });

  it("names what it waited for when the deadline passes", async () => {
    const wait = waitFor(async () => undefined, {
      waitingFor: "a row that never comes",
      timeoutMs: TEST_TIMEOUT_MS,
      intervalMs: TEST_INTERVAL_MS,
    });

    await expect(wait).rejects.toThrow(HarnessWaitError);
    await expect(wait).rejects.toThrow(/a row that never comes/);
  });

  it("stops at once when the probe throws", async () => {
    const wait = waitFor(
      async () => {
        throw new Error("probe broke");
      },
      { waitingFor: "anything" },
    );

    await expect(wait).rejects.toThrow("probe broke");
  });
});
