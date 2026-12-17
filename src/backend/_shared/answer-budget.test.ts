import { getHeapStatistics } from "node:v8";
import { describe, expect, it } from "vitest";
import { WatchedBudget } from "../../test-support/answers/watched-budget.js";
import {
  type AccountedRun,
  AnswerBudget,
  budgetForHeap,
  HEAP_TO_BUDGET_RATIO,
  MIN_BUDGET_CHARACTERS,
  NEVER_REFUSED_CHARACTERS,
  STAGED_PART_ENVELOPE_ALLOWANCE,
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

/**
 * Orca's staged parts at the pinned commit: a reply is staged past 4 MiB of UTF-8, and a part is
 * at most 1,048,576 UTF-16 units of its JSON text (`RUNTIME_RPC_STAGED_REPLY_PART_CHARS`).
 */
const ORCA_STAGING_BYTES = 4 * MIB;
const ORCA_PART_CHARACTERS = 1024 * 1024;
/** A UUID, the form of Orca's request ids and runtime ids. */
const ORCA_ID = "00000000-0000-0000-0000-000000000000";

/** The JSON of a result in Orca's reply envelope, as its runtime sends it. */
function inOrcaEnvelope(result: unknown): string {
  return JSON.stringify({ id: ORCA_ID, ok: true, result, _meta: { runtimeId: ORCA_ID } });
}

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

  it("is never less than twice the largest staged answer's reservation, so half holds one", () => {
    const tinyHeap = 64 * MIB;

    const budget = budgetForHeap(tinyHeap);

    expect(budget).toBe(MIN_BUDGET_CHARACTERS);
    expect(budget / 2).toBeGreaterThanOrEqual(MAX_ANSWER_BYTES + STAGED_PART_ENVELOPE_ALLOWANCE);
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

  it("holds the reservation, not an honest handle's charge besides it; parts within it take nothing more", () => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    const { account } = accountOn(budget, ALPHA);
    const handle = 200;
    account.charge(handle);

    const reserved = account.reserve(LARGE);
    const parts = [account.charge(LARGE), account.charge(LARGE / 2)];

    expect({ reserved, parts, held: budget.heldCharacters }).toEqual({
      reserved: true,
      parts: [true, true],
      held: LARGE,
    });
  });

  it("never holds less for a later, smaller reservation, and closing gives back exactly that", () => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    const { run, account } = accountOn(budget, ALPHA);
    account.reserve(LARGE);

    account.reserve(LARGE / 2);
    const heldInRun = budget.heldCharacters;
    run.close();

    expect({ heldInRun, after: budget.heldCharacters }).toEqual({ heldInRun: LARGE, after: 0 });
  });

  it("keeps a padded handle's charge through the parts while it is larger than the reservation", () => {
    const budget = new WatchedBudget(SMALL_BUDGET);
    const { run, account } = accountOn(budget, ALPHA);
    const paddedHandle = LARGE;
    const reservation = 1 + STAGED_PART_ENVELOPE_ALLOWANCE;
    account.charge(paddedHandle);

    account.reserve(reservation);
    const afterReserve = budget.heldCharacters;
    account.charge(reservation);
    const afterLongestPart = budget.heldCharacters;
    account.charge(1);
    const afterShortPart = budget.heldCharacters;
    run.close();

    expect([afterReserve, afterLongestPart, afterShortPart]).toEqual([
      paddedHandle,
      paddedHandle,
      paddedHandle,
    ]);
    expect({ after: budget.heldCharacters, lowest: budget.lowest }).toEqual({
      after: 0,
      lowest: 0,
    });
  });

  it("keeps the handle's charge for a handle that names no length, until the run closes", () => {
    const budget = new WatchedBudget(SMALL_BUDGET);
    const { run, account } = accountOn(budget, ALPHA);
    const handle = 200;
    account.charge(handle);

    const reserved = account.reserve(0);
    const heldInRun = budget.heldCharacters;
    run.close();

    expect({ reserved, heldInRun, after: budget.heldCharacters, lowest: budget.lowest }).toEqual({
      reserved: true,
      heldInRun: handle,
      after: 0,
      lowest: 0,
    });
  });

  it.each([
    ["a negative length", -LARGE],
    ["a fractional length", 1.5],
    ["a length that is not a number", Number.NaN],
    ["an infinite length", Number.POSITIVE_INFINITY],
    ["an unsafe integer", Number.MAX_SAFE_INTEGER + 1],
  ])("refuses %s, never taking the handle's charge in its place", (_name, characters) => {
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

  it("reserves the largest staged answer after its handle on an idle server at the smallest budget", () => {
    const budget = new AnswerBudget(MIN_BUDGET_CHARACTERS);
    const { account } = accountOn(budget, ALPHA);
    const reservation = MAX_ANSWER_BYTES + STAGED_PART_ENVELOPE_ALLOWANCE;
    account.charge(200);

    expect(account.reserve(reservation)).toBe(true);
    expect(budget.heldCharacters).toBe(reservation);
  });

  it("never refuses a part's frame within the reservation, however full the budget is after", () => {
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

describe("AnswerAccount: a staged part's frame past the reservation", () => {
  /** An account of one target that has reserved {@link LARGE}. */
  function reservedOn(budget: AnswerBudget) {
    const { run, account } = accountOn(budget, ALPHA);
    account.reserve(LARGE);
    return { run, account };
  }

  /** Fills the budget with other targets' answers, to exactly its capacity. */
  function fillTheRest(budget: AnswerBudget): void {
    const beta = accountOn(budget, BETA).account;
    beta.charge(budget.targetCapacity);
    accountOn(budget, GAMMA).account.charge(budget.capacity - budget.heldCharacters);
    expect(budget.heldCharacters).toBe(budget.capacity);
  }

  it("is admitted while the budget has room, held at its length, and given back at close", () => {
    const budget = new WatchedBudget(SMALL_BUDGET);
    const { run, account } = reservedOn(budget);
    const frame = LARGE + LARGE / 2;

    const admitted = account.charge(frame);
    const heldInRun = budget.heldBy(ALPHA);
    run.close();

    expect({ admitted, heldInRun, after: budget.heldCharacters, lowest: budget.lowest }).toEqual({
      admitted: true,
      heldInRun: frame,
      after: 0,
      lowest: 0,
    });
  });

  it("is refused when the budget is full, and the reservation stays until the run closes", () => {
    const budget = new WatchedBudget(SMALL_BUDGET);
    const { run, account } = reservedOn(budget);
    fillTheRest(budget);

    const admitted = account.charge(LARGE + 1);
    const heldInRun = budget.heldBy(ALPHA);
    run.close();

    expect({ admitted, refused: account.isRefused, heldInRun }).toEqual({
      admitted: false,
      refused: true,
      heldInRun: LARGE,
    });
    expect(budget.heldBy(ALPHA)).toBe(0);
    expect(budget.lowest).toBe(0);
  });

  it("holds only the later of two parts read at once, and the reservation again after them", () => {
    const budget = new WatchedBudget(SMALL_BUDGET);
    const { run, account } = reservedOn(budget);
    const first = LARGE + 100;
    const second = LARGE + 200;

    const admitted = [account.charge(first), account.charge(second)];
    const heldAfterBoth = budget.heldBy(ALPHA);
    account.charge(LARGE / 2);
    const heldAfterSmaller = budget.heldBy(ALPHA);
    run.close();

    expect({ admitted, heldAfterBoth, heldAfterSmaller }).toEqual({
      admitted: [true, true],
      heldAfterBoth: second,
      heldAfterSmaller: LARGE,
    });
    expect({ after: budget.heldCharacters, lowest: budget.lowest }).toEqual({
      after: 0,
      lowest: 0,
    });
  });

  it("admits an honest part past its answer's length on a full budget: the allowance holds it", () => {
    const answer = inOrcaEnvelope("\\".repeat(524_255) + "一".repeat(1_048_556));
    const firstPart = inOrcaEnvelope({ text: answer.slice(0, ORCA_PART_CHARACTERS) });
    const reservation = answer.length + STAGED_PART_ENVELOPE_ALLOWANCE;
    const budget = new WatchedBudget(2 * reservation);
    const { run, account } = accountOn(budget, ALPHA);
    account.reserve(reservation);
    fillTheRest(budget);

    const admitted = account.charge(firstPart.length);
    const heldInRun = budget.heldBy(ALPHA);
    run.close();

    expect(Buffer.byteLength(answer, "utf8")).toBeGreaterThan(ORCA_STAGING_BYTES);
    expect(firstPart.length - answer.length).toBe(38);
    expect({ admitted, heldInRun, refused: account.isRefused }).toEqual({
      admitted: true,
      heldInRun: reservation,
      refused: false,
    });
    expect(budget.lowest).toBe(0);
  });

  it.each([
    ["a negative length", -1],
    ["a length that is not a number", Number.NaN],
    ["a fractional length within the reservation", 0.5],
    ["null", null as unknown as number],
    ["a numeric string", "5" as unknown as number],
  ])("refuses a frame of %s, reserved or not, and keeps what it held", (_name, characters) => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    const unreserved = accountOn(budget, ALPHA).account;
    const { account: reserved } = reservedOn(budget);

    const admitted = [unreserved.charge(characters), reserved.charge(characters)];

    expect({ admitted, held: budget.heldCharacters }).toEqual({
      admitted: [false, false],
      held: LARGE,
    });
    expect([unreserved.isRefused, reserved.isRefused]).toEqual([true, true]);
  });

  it("refuses a frame one character past the reservation on a full budget", () => {
    const budget = new WatchedBudget(SMALL_BUDGET);
    const { account } = reservedOn(budget);
    fillTheRest(budget);

    expect(account.charge(LARGE)).toBe(true);
    expect(account.charge(LARGE + 1)).toBe(false);
    expect(account.isRefused).toBe(true);
  });
});

describe("AnswerBudget: text kept after its call", () => {
  it("counts toward the total and gives it back once", () => {
    const budget = new AnswerBudget(SMALL_BUDGET);

    const holding = budget.holdKept(LARGE);
    const held = budget.heldCharacters;
    holding?.release();
    holding?.release();

    expect(held).toBe(LARGE);
    expect(budget.heldCharacters).toBe(0);
  });

  it("takes no target's half, so a target still holds its half beside it", () => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    budget.holdKept(LARGE);
    const charges = [accountOn(budget, ALPHA), accountOn(budget, ALPHA)];

    const admitted = charges.map(({ account }) => account.charge(LARGE));

    expect(admitted).toEqual([true, true]);
    expect(budget.heldBy(ALPHA)).toBe(budget.targetCapacity);
  });

  it("leaves a live answer that much less room in the total", () => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    budget.holdKept(2 * LARGE);
    for (const target of [ALPHA, BETA]) {
      accountOn(budget, target).account.charge(LARGE);
    }

    expect(accountOn(budget, GAMMA).account.charge(LARGE)).toBe(false);
  });

  it("is refused when the whole of it does not fit, however small", () => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    budget.holdKept(SMALL_BUDGET);

    expect(budget.holdKept(1)).toBeUndefined();
    expect(budget.heldCharacters).toBe(SMALL_BUDGET);
  });

  it.each([-1, 1.5, Number.NaN])("refuses %s, which is not a length", (characters) => {
    const budget = new AnswerBudget(SMALL_BUDGET);

    expect(budget.holdKept(characters)).toBeUndefined();
    expect(budget.heldCharacters).toBe(0);
  });
});
