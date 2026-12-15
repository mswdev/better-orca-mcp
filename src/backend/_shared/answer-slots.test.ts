import { describe, expect, it } from "vitest";
import {
  AnswerSlots,
  AnswerTicket,
  LARGE_ANSWER_SLOTS,
  LARGE_ANSWERS_PER_TARGET,
} from "./answer-slots.js";
import { QueueWaitAbortedError } from "./concurrency-limiter.js";

const TARGET = "alpha";
const OTHER_TARGET = "beta";

/** True once the promise has settled, checked after pending callbacks have run. */
async function hasSettled(promise: Promise<unknown>): Promise<boolean> {
  let settled = false;
  void promise.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  await new Promise((resolve) => setImmediate(resolve));
  return settled;
}

describe("AnswerSlots", () => {
  it(`runs at most ${LARGE_ANSWER_SLOTS} reads at once by default`, async () => {
    const slots = new AnswerSlots();
    let running = 0;
    let most = 0;
    const release: (() => void)[] = [];
    const read = () =>
      new Promise<void>((resolve) => {
        running += 1;
        most = Math.max(most, running);
        release.push(() => {
          running -= 1;
          resolve();
        });
      });

    const reads = ["a", "b", "c"].map((target) => slots.run(target, read));
    await new Promise((resolve) => setImmediate(resolve));
    while (release.length > 0) {
      release.shift()?.();
      await new Promise((resolve) => setImmediate(resolve));
    }
    await Promise.all(reads);

    expect(most).toBe(LARGE_ANSWER_SLOTS);
  });

  it("holds a slot until it is freed, and frees it only once", async () => {
    const slots = new AnswerSlots(1);
    const free = await slots.hold(TARGET);

    const waiting = slots.hold(TARGET);

    expect(await hasSettled(waiting)).toBe(false);
    free();
    free();
    const freeSecond = await waiting;
    expect(await hasSettled(slots.hold(TARGET))).toBe(false);
    freeSecond();
  });

  it(`reads at most ${LARGE_ANSWERS_PER_TARGET} large answer at once for one target`, async () => {
    const slots = new AnswerSlots();
    const free = await slots.hold(TARGET);

    const sameTarget = slots.hold(TARGET);
    const otherTarget = slots.hold(OTHER_TARGET);

    expect(await hasSettled(sameTarget)).toBe(false);
    expect(await hasSettled(otherTarget)).toBe(true);
    free();
    expect(await hasSettled(sameTarget)).toBe(true);
  });

  it("keeps a target's waiting answers out of the server's slots", async () => {
    const slots = new AnswerSlots(LARGE_ANSWER_SLOTS);
    await slots.hold(TARGET);
    const waiting = [slots.hold(TARGET), slots.hold(TARGET)];

    const otherTarget = slots.hold(OTHER_TARGET);

    expect(await hasSettled(otherTarget)).toBe(true);
    expect(await hasSettled(Promise.race(waiting))).toBe(false);
  });

  it("gives up waiting for a slot when the signal aborts", async () => {
    const slots = new AnswerSlots(1);
    await slots.hold(TARGET);
    const controller = new AbortController();

    const waiting = slots.hold(TARGET, controller.signal);
    controller.abort();

    await expect(waiting).rejects.toBeInstanceOf(QueueWaitAbortedError);
  });
});

/** Slots that finish a ticket just after handing it a slot, before the ticket sees the slot. */
class FinishingOnHandOver extends AnswerSlots {
  ticket: AnswerTicket | undefined;
  handedOver = false;

  override async hold(target: string, signal?: AbortSignal): Promise<() => void> {
    const release = await super.hold(target, signal);
    this.handedOver = this.ticket !== undefined;
    this.ticket?.finish();
    this.ticket = undefined;
    return release;
  }
}

describe("AnswerTicket", () => {
  it("holds a slot from admit to finish", async () => {
    const slots = new AnswerSlots(1);
    const ticket = new AnswerTicket(slots, TARGET);

    await ticket.admit();

    expect(await hasSettled(slots.hold(TARGET))).toBe(false);
    ticket.finish();
  });

  it("frees its slot when it finishes", async () => {
    const slots = new AnswerSlots(1);
    const ticket = new AnswerTicket(slots, TARGET);
    await ticket.admit();

    ticket.finish();

    expect(await hasSettled(slots.hold(TARGET))).toBe(true);
  });

  it("leaves the queue when it finishes while still waiting, and admit resolves", async () => {
    const slots = new AnswerSlots(1);
    const free = await slots.hold(TARGET);
    const ticket = new AnswerTicket(slots, TARGET);
    const admitting = ticket.admit();

    ticket.finish();
    await admitting;
    free();

    expect(await hasSettled(slots.hold(TARGET))).toBe(true);
  });

  it("admits at once without a slot once it has finished", async () => {
    const slots = new AnswerSlots(1);
    const ticket = new AnswerTicket(slots, TARGET);
    ticket.finish();

    await ticket.admit();

    expect(await hasSettled(slots.hold(TARGET))).toBe(true);
  });

  it("frees a slot handed over after it finished", async () => {
    const slots = new FinishingOnHandOver(1);
    const ticket = new AnswerTicket(slots, TARGET);
    slots.ticket = ticket;

    await ticket.admit();

    expect(slots.handedOver).toBe(true);
    expect(await hasSettled(slots.hold(TARGET))).toBe(true);
  });

  it("finishes twice without harm", async () => {
    const slots = new AnswerSlots(1);
    const ticket = new AnswerTicket(slots, TARGET);
    await ticket.admit();

    ticket.finish();
    ticket.finish();

    expect(await hasSettled(slots.hold(TARGET))).toBe(true);
  });
});
