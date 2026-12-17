import { getHeapStatistics } from "node:v8";
import { describe, expect, it } from "vitest";
import {
  type AccountedRun,
  AnswerBudget,
  budgetForHeap,
  HEAP_TO_BUDGET_RATIO,
  MIN_BUDGET_CHARACTERS,
  NEVER_REFUSED_CHARACTERS,
} from "./answer-budget.js";
import { MAX_ANSWER_BYTES } from "./answer-limits.js";

const MIB = 1024 * 1024;
/**
 * The image's heap limit (`heap_size_limit`), measured in the container at 1 GiB, 1.5 GiB and 2 GiB:
 * V8 gives old space half the memory, plus 48 MiB young at 1 GiB and 96 MiB above it.
 */
const HEAP_AT_1_GB = 560 * MIB;
const HEAP_AT_1_5_GB = 864 * MIB;
const HEAP_AT_2_GB = 1120 * MIB;
/** A budget small enough to fill in a test: room for four of {@link LARGE} in all. */
const SMALL_BUDGET = 4 * MIB;
const LARGE = 1 * MIB;
const ALPHA = "alpha";
const BETA = "beta";
const GAMMA = "gamma";

/** A run that keeps its releases until the test closes it. */
class FakeRun implements AccountedRun {
  private readonly releases: (() => void)[] = [];

  keep(release: () => void): void {
    this.releases.push(release);
  }

  close(): void {
    for (const release of this.releases.splice(0)) release();
  }
}

/** A budget, and an account on it for a fresh run of the target. */
function accountOn(budget: AnswerBudget, target: string) {
  const run = new FakeRun();
  return { run, account: budget.accountFor(run, target) };
}

describe("budgetForHeap", () => {
  it.each([
    ["1 GiB", HEAP_AT_1_GB, 35 * MIB],
    ["1.5 GiB", HEAP_AT_1_5_GB, 54 * MIB],
    ["2 GiB", HEAP_AT_2_GB, 70 * MIB],
  ])("is a sixteenth of the heap the image has at %s", (_name, heap, expected) => {
    expect(budgetForHeap(heap)).toBe(expected);
  });

  it("is never less than twice the largest answer, so half the budget holds one", () => {
    const tinyHeap = 64 * MIB;

    const budget = budgetForHeap(tinyHeap);

    expect(budget).toBe(MIN_BUDGET_CHARACTERS);
    expect(budget / 2).toBeGreaterThanOrEqual(MAX_ANSWER_BYTES);
  });

  it("is the process's own heap by default", () => {
    const expected = budgetForHeap(getHeapStatistics().heap_size_limit);

    expect(new AnswerBudget().capacity).toBe(expected);
    expect(expected).toBe(
      Math.max(
        MIN_BUDGET_CHARACTERS,
        Math.floor(getHeapStatistics().heap_size_limit / HEAP_TO_BUDGET_RATIO),
      ),
    );
  });
});

describe("AnswerBudget", () => {
  it("lets one target hold at most half the budget", () => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    const charges = [accountOn(budget, ALPHA), accountOn(budget, ALPHA), accountOn(budget, ALPHA)];

    const admitted = charges.map(({ account }) => account.charge(LARGE));

    expect(admitted).toEqual([true, true, false]);
    expect(budget.heldBy(ALPHA)).toBe(budget.targetCapacity);
  });

  it("refuses every other target's large answers once two targets hold their halves", () => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    for (const target of [ALPHA, ALPHA, BETA, BETA]) {
      accountOn(budget, target).account.charge(LARGE);
    }
    const other = accountOn(budget, GAMMA).account;

    const admitted = other.charge(LARGE);

    expect({ admitted, refused: other.isRefused, held: budget.heldCharacters }).toEqual({
      admitted: false,
      refused: true,
      held: SMALL_BUDGET,
    });
  });

  it("admits text of at most the never-refused size even when the budget is full", () => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    for (const target of [ALPHA, ALPHA, BETA, BETA]) {
      accountOn(budget, target).account.charge(LARGE);
    }
    const small = accountOn(budget, GAMMA).account;
    const justOver = accountOn(budget, GAMMA).account;

    expect(small.charge(NEVER_REFUSED_CHARACTERS)).toBe(true);
    expect(justOver.charge(NEVER_REFUSED_CHARACTERS + 1)).toBe(false);
    expect(budget.heldCharacters).toBe(SMALL_BUDGET + NEVER_REFUSED_CHARACTERS);
  });

  it("reads the largest answer on an idle server at the smallest budget", () => {
    const budget = new AnswerBudget(MIN_BUDGET_CHARACTERS);
    const { account } = accountOn(budget, ALPHA);

    expect(account.charge(MAX_ANSWER_BYTES)).toBe(true);
  });

  it("gives one account per run, and a fresh one to another run", () => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    const run = new FakeRun();

    const first = budget.accountFor(run, ALPHA);

    expect(budget.accountFor(run, ALPHA)).toBe(first);
    expect(budget.accountFor(new FakeRun(), ALPHA)).not.toBe(first);
  });
});

describe("AnswerAccount", () => {
  it("replaces a frame's charge with the next frame's, so dropped frames hold nothing", () => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    const { account } = accountOn(budget, ALPHA);
    const frames = 5;

    for (let index = 0; index < frames; index += 1) account.charge(LARGE);
    account.charge(NEVER_REFUSED_CHARACTERS);

    expect(budget.heldBy(ALPHA)).toBe(NEVER_REFUSED_CHARACTERS);
  });

  it("gives everything back once when its run closes, and admits nothing after", () => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    const { run, account } = accountOn(budget, ALPHA);
    account.charge(LARGE);
    account.reserve(LARGE);

    run.close();
    account.close();

    expect({ held: budget.heldCharacters, byTarget: budget.heldBy(ALPHA) }).toEqual({
      held: 0,
      byTarget: 0,
    });
    expect([account.isClosed, account.charge(1), account.reserve(1)]).toEqual([true, false, false]);
    expect(budget.heldCharacters).toBe(0);
  });

  it("takes nothing for a frame that arrives after its run closed", () => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    const { run, account } = accountOn(budget, ALPHA);
    run.close();

    const admitted = account.charge(LARGE);

    expect({ admitted, held: budget.heldCharacters, refused: account.isRefused }).toEqual({
      admitted: false,
      held: 0,
      refused: false,
    });
  });

  it("reserves a staged answer's length in place of its handle, then takes nothing for its parts", () => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    const { account } = accountOn(budget, ALPHA);
    const handle = 200;
    account.charge(handle);

    const reserved = account.reserve(LARGE);
    const parts = [account.charge(LARGE), account.charge(LARGE)];

    expect({ reserved, parts, held: budget.heldCharacters }).toEqual({
      reserved: true,
      parts: [true, true],
      held: LARGE,
    });
  });

  it("replaces an earlier reservation, so closing gives back exactly what it holds", () => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    const { run, account } = accountOn(budget, ALPHA);
    account.reserve(LARGE);

    account.reserve(LARGE / 2);
    const heldInRun = budget.heldCharacters;
    run.close();

    expect({ heldInRun, after: budget.heldCharacters }).toEqual({ heldInRun: LARGE / 2, after: 0 });
  });

  it.each([
    ["a negative length", -LARGE],
    ["a fractional length", 1.5],
    ["a length that is not a number", Number.NaN],
    ["an infinite length", Number.POSITIVE_INFINITY],
  ])("refuses %s, so a runtime's figure never lowers what is held", (_name, characters) => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    const { account } = accountOn(budget, ALPHA);
    const handle = 200;
    account.charge(handle);

    const reserved = account.reserve(characters);

    expect({ reserved, held: budget.heldCharacters, heldBy: budget.heldBy(ALPHA) }).toEqual({
      reserved: false,
      held: handle,
      heldBy: handle,
    });
  });

  it("keeps the handle's charge when the reservation is refused", () => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    const { account } = accountOn(budget, ALPHA);
    const handle = 200;
    account.charge(handle);

    const reserved = account.reserve(budget.targetCapacity + 1);

    expect({ reserved, held: budget.heldCharacters }).toEqual({ reserved: false, held: handle });
  });

  it("reserves the largest staged answer on an idle server at the smallest budget", () => {
    const budget = new AnswerBudget(MIN_BUDGET_CHARACTERS);
    const { account } = accountOn(budget, ALPHA);
    account.charge(200);

    expect(account.reserve(MAX_ANSWER_BYTES)).toBe(true);
    expect(budget.heldCharacters).toBe(MAX_ANSWER_BYTES);
  });

  it("never refuses an answer it has counted, however full the budget is after", () => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    const { account } = accountOn(budget, ALPHA);
    account.reserve(LARGE);
    for (const target of [ALPHA, BETA, BETA]) {
      accountOn(budget, target).account.charge(LARGE);
    }

    const parts = [account.charge(LARGE), account.charge(LARGE)];

    expect({ parts, full: budget.heldCharacters }).toEqual({
      parts: [true, true],
      full: SMALL_BUDGET,
    });
  });

  it("refuses a staged answer the target's half cannot hold, before any part", () => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    const { account } = accountOn(budget, ALPHA);

    const reserved = account.reserve(budget.targetCapacity + 1);

    expect({ reserved, refused: account.isRefused, held: budget.heldCharacters }).toEqual({
      reserved: false,
      refused: true,
      held: 0,
    });
  });

  it("keeps an earlier frame's charge after a refused one, until the run closes", () => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    const { run, account } = accountOn(budget, ALPHA);
    account.charge(LARGE);

    const admitted = account.charge(budget.targetCapacity + 1);
    const heldBeforeClose = budget.heldCharacters;
    run.close();

    expect({ admitted, heldBeforeClose, heldAfter: budget.heldCharacters }).toEqual({
      admitted: false,
      heldBeforeClose: LARGE,
      heldAfter: 0,
    });
  });
});
