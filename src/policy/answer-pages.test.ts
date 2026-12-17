import { describe, expect, it } from "vitest";
import { AnswerBudget } from "../backend/_shared/answer-budget.js";
import { parseTargetName } from "../fleet/target.js";
import {
  AnswerPageStore,
  CURSOR_LENGTH,
  clientKeyOf,
  MAX_REMAINDER_BYTES,
  MAX_REMAINDER_BYTES_PER_CLIENT,
  MAX_REMAINDERS,
  MAX_REMAINDERS_PER_CLIENT,
  type PageOwner,
  pageEnd,
  REMAINDER_TTL_MS,
  type RemainderFacts,
} from "./answer-pages.js";
import type { AuthContext } from "./auth-context.js";

const MIB = 1024 * 1024;
const OPERATION = { surface: "cli", name: "worktree list" } as const;
const FACTS: RemainderFacts = {
  target: parseTargetName("harness"),
  operation: OPERATION,
  operationClass: "read",
  confirmedByHuman: false,
  backend: "cli",
  commandPaths: [OPERATION],
  callId: "call-1",
};

/** An owner: one client, for the facts' target and operation. */
function owner(clientKey: string): PageOwner {
  return { clientKey, target: "harness", operation: OPERATION };
}

const ALICE = owner("alice");
const BOB = owner("bob");

/** A store on a budget of its own, with a clock, numbered cursors and a timer the test fires. */
function storeWithClock(budget = new AnswerBudget()) {
  const clock = { now: 0 };
  const timers: Array<{ delayMs: number; callback: () => void }> = [];
  let next = 0;
  const store = new AnswerPageStore({
    budget,
    now: () => clock.now,
    createCursor: () => {
      next += 1;
      return `cursor-${next}`;
    },
    schedule: (delayMs, callback) => timers.push({ delayMs, callback }),
  });
  return { store, clock, timers, budget };
}

/** Text of `bytes` one-byte characters. */
function text(bytes: number): string {
  return "x".repeat(bytes);
}

describe("clientKeyOf", () => {
  it.each<[string, AuthContext]>([
    ["the stdio client", { scheme: "stdio", clientId: "stdio", tier: "full" }],
    ["the bearer principal", { scheme: "bearer", clientId: "bearer", tier: "full" }],
    ["an OAuth grant", { scheme: "oauth", clientId: "c", grantId: "g", tier: "full" }],
  ])("keys %s", (_label, auth) => {
    expect(clientKeyOf(auth)).toEqual(expect.any(String));
  });

  it("keys two grants of one OAuth client apart, and a token's tier changes nothing", () => {
    const grant = { scheme: "oauth", clientId: "c", grantId: "g1", tier: "full" } as const;

    expect(clientKeyOf(grant)).not.toBe(clientKeyOf({ ...grant, grantId: "g2" }));
    expect(clientKeyOf(grant)).toBe(clientKeyOf({ ...grant, tier: "observe" }));
  });

  it.each<[string, AuthContext]>([
    ["an unauthenticated caller", { scheme: "none", clientId: "unauthenticated", tier: "full" }],
    ["an OAuth caller without its grant", { scheme: "oauth", clientId: "c", tier: "full" }],
  ])("keys nothing for %s", (_label, auth) => {
    expect(clientKeyOf(auth)).toBeUndefined();
  });
});

describe("pageEnd", () => {
  it("keeps the fitted length inside the text", () => {
    expect([pageEnd("abc", 2), pageEnd("abc", 9), pageEnd("abc", 1.7)]).toEqual([2, 3, 1]);
  });

  it("never ends between the halves of a surrogate pair", () => {
    expect(pageEnd("a😀b", 2)).toBe(1);
    expect(pageEnd("a😀b", 3)).toBe(3);
  });

  it("shows at least one character, a whole pair when the text starts with one", () => {
    expect([pageEnd("abc", 0), pageEnd("abc", -4), pageEnd("😀b", 0), pageEnd("😀b", 1)]).toEqual([
      1, 1, 2, 2,
    ]);
  });

  it("shows nothing of an empty text", () => {
    expect(pageEnd("", 5)).toBe(0);
  });

  it("shows a lone high surrogate at the end, the only character there is", () => {
    expect(pageEnd("\ud83d", 0)).toBe(1);
  });
});

describe("AnswerPageStore: one remainder", () => {
  it("is read in windows through one-use cursors, never cut inside a character", () => {
    const { store } = storeWithClock();
    const first = store.keep(ALICE, FACTS, "ab😀cd") as string;

    const claim = store.claim(first, ALICE);
    const window = claim?.window(4);
    const next = claim?.advance(window?.text ?? "");

    expect(window).toEqual({ text: "ab", isRest: false });
    expect(store.claim(first, ALICE)).toBeUndefined();
    const rest = store.claim(next as string, ALICE);
    expect(rest?.remainingBytes).toBe(6);
    expect(rest?.window(64)).toEqual({ text: "😀cd", isRest: true });
    expect(rest?.advance("😀cd")).toBeUndefined();
    expect(store.size).toBe(0);
  });

  it("is unknown to anyone else, and their claim changes nothing", () => {
    const { store } = storeWithClock();
    const cursor = store.keep(ALICE, FACTS, "abc") as string;

    const claims = [
      store.claim(cursor, BOB),
      store.claim(cursor, { ...ALICE, target: "elsewhere" }),
      store.claim(cursor, { ...ALICE, operation: { surface: "rpc", name: "worktree.list" } }),
      store.claim("cursor-404", ALICE),
    ];

    expect(claims).toEqual([undefined, undefined, undefined, undefined]);
    expect(store.claim(cursor, ALICE)?.facts).toEqual(FACTS);
  });

  it("is put back under the same cursor after a refused read", () => {
    const { store } = storeWithClock();
    const cursor = store.keep(ALICE, FACTS, "abc") as string;

    store.claim(cursor, ALICE)?.putBack();

    expect(store.claim(cursor, ALICE)).toBeDefined();
  });

  it("is dropped, not put back, when it expired while it was claimed", () => {
    const { store, clock } = storeWithClock();
    const claim = store.claim(store.keep(ALICE, FACTS, "abc") as string, ALICE);
    clock.now += REMAINDER_TTL_MS;

    claim?.putBack();

    expect(store.size).toBe(0);
  });

  it("gives no cursor to the rest when it expired during the read", () => {
    const { store, clock } = storeWithClock();
    const claim = store.claim(store.keep(ALICE, FACTS, "abcdef") as string, ALICE);
    clock.now += REMAINDER_TTL_MS;

    expect(claim?.advance("abc")).toBeUndefined();
    expect(store.size).toBe(0);
  });

  it("gives no cursor to the rest when it was pushed out during the read", () => {
    const { store } = storeWithClock();
    const claim = store.claim(store.keep(ALICE, FACTS, "abcdef") as string, ALICE);
    for (let index = 0; index < MAX_REMAINDERS_PER_CLIENT; index += 1) {
      store.keep(ALICE, FACTS, "x");
    }

    expect(claim?.advance("abc")).toBeUndefined();
    claim?.putBack();
    expect(store.size).toBe(MAX_REMAINDERS_PER_CLIENT);
  });

  it("expires for every cursor of its chain at once, however recent the cursor", () => {
    const { store, clock } = storeWithClock();
    const claim = store.claim(store.keep(ALICE, FACTS, "abcdef") as string, ALICE);
    clock.now += REMAINDER_TTL_MS - 1;
    const next = claim?.advance("ab") as string;
    clock.now += 1;

    expect(store.claim(next, ALICE)).toBeUndefined();
  });
});

describe("AnswerPageStore: bounds", () => {
  it("pushes out a client's own oldest past its count, and no one else's", () => {
    const { store } = storeWithClock();
    const bobs = store.keep(BOB, FACTS, "b") as string;
    const alices = Array.from({ length: MAX_REMAINDERS_PER_CLIENT + 1 }, () =>
      store.keep(ALICE, FACTS, "a"),
    );

    expect(store.claim(alices[0] as string, ALICE)).toBeUndefined();
    expect(store.claim(alices.at(-1) as string, ALICE)).toBeDefined();
    expect(store.claim(bobs, BOB)).toBeDefined();
  });

  it("pushes out a client's own oldest past its bytes", () => {
    const { store } = storeWithClock();
    const half = MAX_REMAINDER_BYTES_PER_CLIENT / 2;
    const first = store.keep(ALICE, FACTS, text(half)) as string;
    const second = store.keep(ALICE, FACTS, text(half)) as string;

    const third = store.keep(ALICE, FACTS, text(1));

    expect(store.claim(first, ALICE)).toBeUndefined();
    expect(store.claim(second, ALICE)).toBeDefined();
    expect(third).toEqual(expect.any(String));
  });

  it("keeps no remainder larger than a client may keep, by characters or by bytes", () => {
    const { store } = storeWithClock();

    const long = store.keep(ALICE, FACTS, text(MAX_REMAINDER_BYTES_PER_CLIENT + 1));
    const wide = store.keep(ALICE, FACTS, "é".repeat(MAX_REMAINDER_BYTES_PER_CLIENT / 2 + 1));

    expect([long, wide]).toEqual([undefined, undefined]);
    expect(store.bytes).toBe(0);
  });

  it("keeps nothing for a client when the server's count is full of other clients'", () => {
    const { store } = storeWithClock();
    for (let index = 0; index < MAX_REMAINDERS; index += 1) {
      store.keep(owner(`client-${index}`), FACTS, "x");
    }

    expect(store.keep(ALICE, FACTS, "a")).toBeUndefined();
    expect(store.size).toBe(MAX_REMAINDERS);
  });

  it("keeps nothing for a client when the server's bytes are full of other clients'", () => {
    const { store } = storeWithClock();
    const clients = MAX_REMAINDER_BYTES / MAX_REMAINDER_BYTES_PER_CLIENT;
    for (let index = 0; index < clients; index += 1) {
      store.keep(owner(`client-${index}`), FACTS, text(MAX_REMAINDER_BYTES_PER_CLIENT));
    }

    expect(store.keep(ALICE, FACTS, "a")).toBeUndefined();
    expect(store.bytes).toBe(MAX_REMAINDER_BYTES);
  });

  it("holds a client that keeps asking to its own bounds, beside another's remainder", () => {
    const { store } = storeWithClock();
    const bobs = store.keep(BOB, FACTS, text(MIB)) as string;
    for (let index = 0; index < 500; index += 1) {
      store.keep(ALICE, FACTS, text(MIB / 4));
    }

    expect(store.size).toBe(MAX_REMAINDERS_PER_CLIENT + 1);
    expect(store.bytes).toBe(MAX_REMAINDER_BYTES_PER_CLIENT + MIB);
    expect(store.claim(bobs, BOB)).toBeDefined();
  });

  it("keeps nothing when the budget has no room, and pushes out none of the client's own", () => {
    const budget = new AnswerBudget(2 * MIB);
    const { store } = storeWithClock(budget);
    const kept = store.keep(ALICE, FACTS, text(MIB)) as string;
    budget.holdKept(MIB);

    const refused = store.keep(ALICE, FACTS, text(MIB));

    expect(refused).toBeUndefined();
    expect(store.claim(kept, ALICE)).toBeDefined();
  });
});

describe("AnswerPageStore: memory held against the budget", () => {
  it("holds a kept remainder's bytes, and gives them back once it is read to the end", () => {
    const { store, budget } = storeWithClock();
    const cursor = store.keep(ALICE, FACTS, "é".repeat(10)) as string;
    const held = budget.heldCharacters;

    store.claim(cursor, ALICE)?.advance("é".repeat(10));

    expect(held).toBe(20);
    expect(budget.heldCharacters).toBe(0);
  });

  it("gives back a pushed-out remainder's bytes", () => {
    const { store, budget } = storeWithClock();
    for (let index = 0; index <= MAX_REMAINDERS_PER_CLIENT; index += 1) {
      store.keep(ALICE, FACTS, text(10));
    }

    expect(budget.heldCharacters).toBe(10 * MAX_REMAINDERS_PER_CLIENT);
  });

  it("gives back an expired remainder's bytes at the next use of the store", () => {
    const { store, budget, clock } = storeWithClock();
    store.keep(ALICE, FACTS, text(10));
    clock.now += REMAINDER_TTL_MS;

    store.claim("cursor-404", BOB);

    expect(budget.heldCharacters).toBe(0);
  });

  it("gives back a gone client's bytes on its timer, with no other use of the store", () => {
    const { store, budget, clock, timers } = storeWithClock();
    store.keep(ALICE, FACTS, text(10));
    clock.now += REMAINDER_TTL_MS / 2;
    store.keep(BOB, FACTS, text(20));

    const [timer] = timers.splice(0);
    clock.now = REMAINDER_TTL_MS;
    timer?.callback();
    const afterFirst = budget.heldCharacters;
    clock.now += REMAINDER_TTL_MS;
    timers.splice(0)[0]?.callback();

    expect(timer?.delayMs).toBe(REMAINDER_TTL_MS);
    expect(afterFirst).toBe(20);
    expect(budget.heldCharacters).toBe(0);
    expect(timers).toHaveLength(0);
  });
});

describe("AnswerPageStore: its defaults", () => {
  it("makes unguessable hex cursors, on the real clock, with a timer that keeps no process alive", () => {
    const store = new AnswerPageStore({ budget: new AnswerBudget() });

    const cursor = store.keep(ALICE, FACTS, "abc");

    expect(cursor).toMatch(new RegExp(`^[0-9a-f]{${CURSOR_LENGTH}}$`));
    expect(store.claim(cursor as string, ALICE)).toBeDefined();
  });
});
