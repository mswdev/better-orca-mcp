import { describe, expect, it } from "vitest";
import { fanOutTargetsFor, LISTING_PROCESS_RESERVE } from "./cli-processes.js";

describe("fanOutTargetsFor", () => {
  it.each([
    [8, 1, 7],
    [8, 2, 3],
    [3, 1, 2],
    [3, 2, 1],
    [256, 2, 127],
  ])(
    "lets %i processes run %i call(s) per target on %i targets at once",
    (processes, calls, targets) => {
      expect(fanOutTargetsFor(processes, calls)).toBe(targets);
    },
  );

  it("never asks for more slots than ordinary calls may take", () => {
    for (const processes of [3, 4, 5, 8, 16]) {
      expect(fanOutTargetsFor(processes, 2) * 2).toBeLessThanOrEqual(
        processes - LISTING_PROCESS_RESERVE,
      );
    }
  });

  it("works on at least one target, however few the slots", () => {
    expect(fanOutTargetsFor(2, 2)).toBe(1);
  });
});
