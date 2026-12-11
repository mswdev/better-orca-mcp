import { describe, expect, it } from "vitest";
import { CEILING_WINDOW_MS, RequestCeiling } from "./request-ceiling.js";

const LIMIT = 3;

describe("RequestCeiling", () => {
  it("lets the limit through in one window and refuses the next", () => {
    const ceiling = new RequestCeiling(LIMIT, () => 0);

    const taken = [1, 2, 3, 4].map(() => ceiling.tryTake());

    expect(taken).toEqual([true, true, true, false]);
  });

  it("opens again when the window ends", () => {
    let now = 0;
    const ceiling = new RequestCeiling(LIMIT, () => now);
    for (let request = 0; request <= LIMIT; request += 1) {
      ceiling.tryTake();
    }

    now = CEILING_WINDOW_MS - 1;
    const beforeEnd = ceiling.tryTake();
    now = CEILING_WINDOW_MS;
    const afterEnd = ceiling.tryTake();

    expect(beforeEnd).toBe(false);
    expect(afterEnd).toBe(true);
  });

  it("uses the real clock by default", () => {
    expect(new RequestCeiling(1).tryTake()).toBe(true);
  });
});
