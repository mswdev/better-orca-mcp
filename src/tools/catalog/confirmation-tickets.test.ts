import type { ServerContext } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONFIRMATION_TICKET_TTL_SECONDS, ConfirmationTickets } from "./confirmation-tickets.js";

/** The codec reads no context: the tickets bind nothing to it. */
const CONTEXT = {} as ServerContext;
const SUBJECT = "a".repeat(64);
const MILLISECONDS_PER_SECOND = 1000;

afterEach(() => {
  vi.useRealTimers();
});

describe("ConfirmationTickets", () => {
  it("redeems a ticket it issued, for the same subject, once", async () => {
    const tickets = new ConfirmationTickets();
    const ticket = await tickets.issue(SUBJECT);

    const first = await tickets.redeem(ticket, SUBJECT, CONTEXT);
    const second = await tickets.redeem(ticket, SUBJECT, CONTEXT);

    expect([first, second]).toEqual([true, false]);
  });

  it("refuses a ticket for another subject, and does not spend it", async () => {
    const tickets = new ConfirmationTickets();
    const ticket = await tickets.issue(SUBJECT);

    const other = await tickets.redeem(ticket, "b".repeat(64), CONTEXT);
    const own = await tickets.redeem(ticket, SUBJECT, CONTEXT);

    expect([other, own]).toEqual([false, true]);
  });

  it("refuses a ticket sealed with another key", async () => {
    const issuer = new ConfirmationTickets();
    const ticket = await issuer.issue(SUBJECT);

    const redeemed = await new ConfirmationTickets().redeem(ticket, SUBJECT, CONTEXT);

    expect(redeemed).toBe(false);
  });

  it.each(["", "v1.e30.AAAA", "not a ticket"])("refuses the forged ticket %j", async (ticket) => {
    expect(await new ConfirmationTickets().redeem(ticket, SUBJECT, CONTEXT)).toBe(false);
  });

  it("refuses a genuine ticket whose payload is not a ticket's", async () => {
    const key = new Uint8Array(32).fill(7);
    const { createRequestStateCodec } = await import("@modelcontextprotocol/server");
    const foreign = await createRequestStateCodec({ key }).mint({ other: true });

    expect(await new ConfirmationTickets({ key }).redeem(foreign, SUBJECT, CONTEXT)).toBe(false);
  });

  it("refuses an expired ticket", async () => {
    vi.useFakeTimers({ now: 0 });
    const tickets = new ConfirmationTickets();
    const ticket = await tickets.issue(SUBJECT);

    vi.setSystemTime((CONFIRMATION_TICKET_TTL_SECONDS + 2) * MILLISECONDS_PER_SECOND);

    expect(await tickets.redeem(ticket, SUBJECT, CONTEXT)).toBe(false);
  });

  it("keeps a spent ticket spent for as long as the codec still accepts it", async () => {
    vi.useFakeTimers({ now: 900 });
    const tickets = new ConfirmationTickets();
    const ticket = await tickets.issue(SUBJECT);
    await tickets.redeem(ticket, SUBJECT, CONTEXT);

    vi.setSystemTime(900 + CONFIRMATION_TICKET_TTL_SECONDS * MILLISECONDS_PER_SECOND + 50);

    expect(await tickets.redeem(ticket, SUBJECT, CONTEXT)).toBe(false);
  });

  it("forgets spent tickets once they have expired, and still refuses them", async () => {
    vi.useFakeTimers({ now: 0 });
    const tickets = new ConfirmationTickets();
    const first = await tickets.issue(SUBJECT);
    await tickets.redeem(first, SUBJECT, CONTEXT);

    vi.setSystemTime((CONFIRMATION_TICKET_TTL_SECONDS + 2) * MILLISECONDS_PER_SECOND);
    const second = await tickets.issue(SUBJECT);

    expect(await tickets.redeem(second, SUBJECT, CONTEXT)).toBe(true);
    expect(await tickets.redeem(first, SUBJECT, CONTEXT)).toBe(false);
  });
});
