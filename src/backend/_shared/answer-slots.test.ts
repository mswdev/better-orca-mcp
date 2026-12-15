import { describe, expect, it } from "vitest";
import { AnswerSlots, AnswerTicket, LARGE_ANSWER_SLOTS } from "./answer-slots.js";
import { QueueWaitAbortedError } from "./concurrency-limiter.js";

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

    const reads = [slots.run(read), slots.run(read), slots.run(read)];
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
    const free = await slots.hold();

    const waiting = slots.hold();

    expect(await hasSettled(waiting)).toBe(false);
    free();
    free();
    const freeSecond = await waiting;
    expect(await hasSettled(slots.hold())).toBe(false);
    freeSecond();
  });

  it("gives up waiting for a slot when the signal aborts", async () => {
    const slots = new AnswerSlots(1);
    await slots.hold();
    const controller = new AbortController();

    const waiting = slots.hold(controller.signal);
    controller.abort();

    await expect(waiting).rejects.toBeInstanceOf(QueueWaitAbortedError);
  });
});

describe("AnswerTicket", () => {
  it("holds a slot from admit to finish", async () => {
    const slots = new AnswerSlots(1);
    const ticket = new AnswerTicket(slots);

    await ticket.admit();

    expect(await hasSettled(slots.hold())).toBe(false);
    ticket.finish();
  });

  it("frees its slot when it finishes", async () => {
    const slots = new AnswerSlots(1);
    const ticket = new AnswerTicket(slots);
    await ticket.admit();

    ticket.finish();

    expect(await hasSettled(slots.hold())).toBe(true);
  });

  it("leaves the queue when it finishes while still waiting, and admit resolves", async () => {
    const slots = new AnswerSlots(1);
    const free = await slots.hold();
    const ticket = new AnswerTicket(slots);
    const admitting = ticket.admit();

    ticket.finish();
    await admitting;
    free();

    expect(await hasSettled(slots.hold())).toBe(true);
  });

  it("admits at once without a slot once it has finished", async () => {
    const slots = new AnswerSlots(1);
    const ticket = new AnswerTicket(slots);
    ticket.finish();

    await ticket.admit();

    expect(await hasSettled(slots.hold())).toBe(true);
  });

  it("frees a slot handed over after it finished", async () => {
    const slots = new AnswerSlots(1);
    const ticket = new AnswerTicket(slots);

    const admitting = ticket.admit();
    ticket.finish();
    await admitting;

    expect(await hasSettled(slots.hold())).toBe(true);
  });

  it("finishes twice without harm", async () => {
    const slots = new AnswerSlots(1);
    const ticket = new AnswerTicket(slots);
    await ticket.admit();

    ticket.finish();
    ticket.finish();

    expect(await hasSettled(slots.hold())).toBe(true);
  });
});
