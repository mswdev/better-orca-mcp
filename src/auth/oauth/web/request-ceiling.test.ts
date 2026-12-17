import { describe, expect, it } from "vitest";
import {
  ClientSourceResolver,
  RequestSourceContext,
} from "../../../transport/http/client-source.js";
import { MAX_GRANTS } from "../storage-limits.js";
import {
  CEILING_WINDOW_MS,
  ceilingForCurrentSource,
  MAX_COUNTED_SOURCES,
  MAX_REFRESHES_PER_GRANT_PER_MINUTE,
  MAX_REFRESHES_PER_MINUTE,
  RequestCeiling,
  SourceCeiling,
} from "./request-ceiling.js";

const LIMIT = 3;
/** How often a client that refreshes at half a 10-minute access token's life refreshes. */
const HALF_LIFE_REFRESH_INTERVAL_MINUTES = 5;
/** How many times that pace each grant's ceiling allows in a minute, at least. */
const REFRESH_CEILING_MARGIN = 50;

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

  it("tells whether it has room without counting, until the window ends", () => {
    let now = 0;
    const ceiling = new RequestCeiling(LIMIT, () => now);
    ceiling.tryTake();
    ceiling.tryTake();

    const withOneLeft = [ceiling.hasRoom(), ceiling.hasRoom()];
    ceiling.tryTake();
    const full = ceiling.hasRoom();
    now = CEILING_WINDOW_MS;
    const afterEnd = ceiling.hasRoom();

    expect(withOneLeft).toEqual([true, true]);
    expect(full).toBe(false);
    expect(afterEnd).toBe(true);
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

  describe("taken apart", () => {
    it("counts a source's slot alone, which stays spent", () => {
      const ceiling = new SourceCeiling(LIMITS, () => 0);

      const taken = [1, 2, 3].map(() => ceiling.tryTakeSource("a"));
      const combined = ceiling.tryTake("a");

      expect(taken).toEqual([undefined, undefined, "source"]);
      expect(combined).toBe("source");
    });

    it("refuses a source's slot, counting nothing, while the server-wide window is full", () => {
      let time = 0;
      const ceiling = new SourceCeiling(LIMITS, () => time);
      [1, 2, 3].map(() => ceiling.tryTakeServer());

      const whileFull = [1, 2, 3].map(() => ceiling.tryTakeSource("a"));
      time += CEILING_WINDOW_MS;
      const afterwards = [1, 2, 3].map(() => ceiling.tryTakeSource("a"));

      expect(whileFull).toEqual(["server", "server", "server"]);
      expect(afterwards).toEqual([undefined, undefined, "source"]);
    });

    it("takes nothing server-wide for a source's slot", () => {
      const ceiling = new SourceCeiling(LIMITS, () => 0);
      ceiling.tryTakeSource("a");
      ceiling.tryTakeSource("b");

      const serverWide = [1, 2, 3, 4].map(() => ceiling.tryTakeServer());

      expect(serverWide).toEqual([true, true, true, false]);
    });

    it("shares the server-wide window with whole takes", () => {
      const ceiling = new SourceCeiling(LIMITS, () => 0);
      ceiling.tryTakeServer();
      ceiling.tryTakeServer();
      ceiling.tryTakeServer();

      expect(ceiling.tryTake("a")).toBe("server");
    });
  });

  it("uses the real clock by default", () => {
    expect(new SourceCeiling(LIMITS).tryTake("a")).toBeUndefined();
  });
});

describe("ceilingForCurrentSource", () => {
  const LIMITS = { perSource: 2, perServer: 10 };

  it("counts each take against the source the context gives", () => {
    let source = "a";
    const ceiling = ceilingForCurrentSource(new SourceCeiling(LIMITS, () => 0), () => source);

    const fromA = [1, 2, 3].map(() => ceiling.tryTake());
    source = "b";
    const fromB = ceiling.tryTake();

    expect(fromA).toEqual([true, true, false]);
    expect(fromB).toBe(true);
  });

  it("counts takes outside any request under one shared key, so they are never unlimited", () => {
    const context = new RequestSourceContext(new ClientSourceResolver());
    const ceiling = ceilingForCurrentSource(new SourceCeiling(LIMITS, () => 0), () =>
      context.sourceOfCurrentRequest(),
    );

    const taken = [1, 2, 3].map(() => ceiling.tryTake());

    expect(taken).toEqual([true, true, false]);
  });
});

describe("the ceiling on each grant's refreshes", () => {
  it("lets a client that refreshes at half its access token's life through many times over", () => {
    const honestPerMinute = 1 / HALF_LIFE_REFRESH_INTERVAL_MINUTES;

    expect(MAX_REFRESHES_PER_GRANT_PER_MINUTE).toBeGreaterThanOrEqual(
      REFRESH_CEILING_MARGIN * honestPerMinute,
    );
  });

  it("counts every grant's ceiling server-wide, each grant counted in a window of its own", () => {
    expect(MAX_REFRESHES_PER_MINUTE).toBe(MAX_GRANTS * MAX_REFRESHES_PER_GRANT_PER_MINUTE);
    expect(MAX_GRANTS).toBeLessThan(MAX_COUNTED_SOURCES);
  });
});
