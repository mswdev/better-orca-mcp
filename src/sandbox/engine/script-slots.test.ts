import { describe, expect, it } from "vitest";
import { MAX_CONCURRENT_SCRIPTS } from "../limits.js";
import { ScriptSlots, SERVER_SCRIPT_SLOTS } from "./script-slots.js";

describe("ScriptSlots", () => {
  it("gives out slots up to its capacity and takes them back", () => {
    const slots = new ScriptSlots(2);

    expect([slots.tryAcquire(), slots.tryAcquire(), slots.tryAcquire()]).toEqual([
      true,
      true,
      false,
    ]);
    slots.release();
    expect(slots.tryAcquire()).toBe(true);
    expect(slots.runningCount).toBe(2);
  });

  it("never counts below zero", () => {
    const slots = new ScriptSlots(1);

    slots.release();

    expect(slots.runningCount).toBe(0);
    expect(slots.tryAcquire()).toBe(true);
  });

  it("holds the server's limit of scripts at once", () => {
    const taken = Array.from({ length: MAX_CONCURRENT_SCRIPTS + 1 }, () =>
      SERVER_SCRIPT_SLOTS.tryAcquire(),
    );
    for (const isTaken of taken) {
      if (isTaken) {
        SERVER_SCRIPT_SLOTS.release();
      }
    }

    expect(taken.filter(Boolean)).toHaveLength(MAX_CONCURRENT_SCRIPTS);
  });
});
