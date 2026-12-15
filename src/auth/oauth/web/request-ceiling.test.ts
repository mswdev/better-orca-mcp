import { describe, expect, it } from "vitest";
import {
  CEILING_WINDOW_MS,
  MAX_COUNTED_SOURCES,
  RequestCeiling,
  SourceCeiling,
} from "./request-ceiling.js";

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

describe("SourceCeiling", () => {
  const LIMITS = { perSource: 2, perServer: 3 };

  it("refuses a source past its own ceiling, and others still pass", () => {
    const ceiling = new SourceCeiling(LIMITS, () => 0);

    const stranger = [1, 2, 3].map(() => ceiling.tryTake("203.0.113.7"));
    const operator = ceiling.tryTake("192.0.2.20");

    expect(stranger).toEqual([undefined, undefined, "source"]);
    expect(operator).toBeUndefined();
  });

  it("refuses every source past the server-wide ceiling", () => {
    const ceiling = new SourceCeiling(LIMITS, () => 0);

    const taken = ["a", "a", "b", "c"].map((source) => ceiling.tryTake(source));

    expect(taken).toEqual([undefined, undefined, undefined, "server"]);
  });

  it("takes nothing server-wide for a request its source's ceiling refused", () => {
    const ceiling = new SourceCeiling(LIMITS, () => 0);
    for (let request = 0; request < 10; request += 1) {
      ceiling.tryTake("a");
    }

    expect(ceiling.tryTake("b")).toBeUndefined();
  });

  it("counts nothing for a source the server-wide ceiling refused", () => {
    let now = 0;
    const ceiling = new SourceCeiling({ perSource: 1, perServer: 1 }, () => now);
    ceiling.tryTake("a");
    ceiling.tryTake("b");
    now = CEILING_WINDOW_MS - 1;

    const later = ceiling.tryTake("b");

    expect(later).toBe("server");
  });

  it("opens a source again when its window ends", () => {
    let now = 0;
    const ceiling = new SourceCeiling(LIMITS, () => now);
    ceiling.tryTake("a");
    ceiling.tryTake("a");

    now = CEILING_WINDOW_MS;

    expect(ceiling.tryTake("a")).toBeUndefined();
  });

  describe("with its table of sources full", () => {
    /** A ceiling whose table holds {@link MAX_COUNTED_SOURCES} sources with open windows. */
    function fullCeiling(clock: { now: number }): SourceCeiling {
      const ceiling = new SourceCeiling(
        { perSource: 1, perServer: MAX_COUNTED_SOURCES * 2 },
        () => clock.now,
      );
      for (let index = 0; index < MAX_COUNTED_SOURCES; index += 1) {
        ceiling.tryTake(`source-${index}`);
      }
      return ceiling;
    }

    it("counts every new source in one shared window, which refuses sooner", () => {
      const ceiling = fullCeiling({ now: 0 });

      const first = ceiling.tryTake("new-1");
      const second = ceiling.tryTake("new-2");
      const counted = ceiling.tryTake("source-0");

      expect(first).toBeUndefined();
      expect(second).toBe("source");
      expect(counted).toBe("source");
    });

    it("makes room for a new source once old windows end", () => {
      const clock = { now: 0 };
      const ceiling = fullCeiling(clock);
      ceiling.tryTake("new-1");
      clock.now = CEILING_WINDOW_MS;

      const first = ceiling.tryTake("new-2");
      const second = ceiling.tryTake("new-3");

      expect([first, second]).toEqual([undefined, undefined]);
    });
  });

  it("uses the real clock by default", () => {
    expect(new SourceCeiling(LIMITS).tryTake("a")).toBeUndefined();
  });
});
