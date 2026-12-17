import { describe, expect, it } from "vitest";
import { AnswerBudget } from "../backend/_shared/answer-budget.js";
import { FREE_ANSWER_BYTES } from "../backend/_shared/answer-slots.js";
import {
  AnswerTurnDroppedError,
  AnswerTurns,
  type TurnRecord,
} from "../backend/_shared/answer-turns.js";
import { parseTargetName } from "../fleet/target.js";
import { AnswerPageStore, type RemainderFacts } from "./answer-pages.js";
import type { AuditEvent, AuditPageReadEvent } from "./audit-event.js";
import type { AuthContext } from "./auth-context.js";
import { AUDIT_UNAVAILABLE_MESSAGE, type PageReadQuery, type PolicyDecision } from "./gate.js";
import { PAGE_READ_CANCELLED_MESSAGE, PageReads } from "./page-reads.js";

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
const AUTH: AuthContext = { scheme: "stdio", clientId: "stdio", tier: "full" };
const ALLOWED: PolicyDecision = { allowed: true, operationClass: "read", confirmedByHuman: false };
const DENIED: PolicyDecision = { allowed: false, reason: "tier", message: "Not at this tier." };

/** Page reads over a fresh store, recording what the audit log was given. */
function pageReads(options: { decide?: PolicyDecision; audit?: (event: AuditEvent) => void } = {}) {
  const events: AuditEvent[] = [];
  const turns = new AnswerTurns();
  const store = new AnswerPageStore({ budget: new AnswerBudget() });
  const reads = new PageReads({
    store,
    turns,
    audit: {
      record: async (event) => {
        events.push(event);
        options.audit?.(event);
      },
    },
    clock: () => 0,
    createId: () => "read-1",
    decide: () => options.decide ?? ALLOWED,
  });
  return { reads, store, turns, events };
}

/** Keeps a remainder for the stdio client through a keeper, as a call would. */
function keep(reads: PageReads, turns: AnswerTurns, text: string): string {
  const run = turns.open();
  const cursor = reads.keeperFor(AUTH, FACTS, run)?.(text);
  run.close();
  return cursor as string;
}

/** A read of the cursor by the stdio client, showing as much of each window as fits. */
function query(cursor: string, overrides: Partial<PageReadQuery> = {}): PageReadQuery {
  return {
    auth: AUTH,
    mode: "stdio",
    tool: "orca_run_page",
    origin: "tool",
    target: "harness",
    operation: OPERATION,
    cursor,
    limitBytes: 4,
    fitPage: (window) => window.text.length,
    ...overrides,
  };
}

/** The page reads recorded. */
function recorded(events: readonly AuditEvent[]): AuditPageReadEvent[] {
  return events.filter((event): event is AuditPageReadEvent => event.kind === "page_read");
}

describe("PageReads.keeperFor", () => {
  it("gives no keeper to a caller that may own no remainder", () => {
    const { reads, turns } = pageReads();
    const anonymous: AuthContext = { scheme: "none", clientId: "unauthenticated", tier: "full" };

    expect(reads.keeperFor(anonymous, FACTS, turns.open())).toBeUndefined();
  });

  it("keeps once, and only while the call's run is open", () => {
    const { reads, turns } = pageReads();
    const run = turns.open();
    const keeper = reads.keeperFor(AUTH, FACTS, run);
    const late = reads.keeperFor(AUTH, FACTS, run);

    const cursor = keeper?.("abc");
    run.close();

    expect(cursor).toEqual(expect.any(String));
    expect(() => keeper?.("abc")).toThrow(AnswerTurnDroppedError);
    expect(() => late?.("abc")).toThrow(AnswerTurnDroppedError);
  });
});

describe("PageReads.read", () => {
  it("reads a remainder page by page, recording each read, until the last", async () => {
    const { reads, turns, events } = pageReads();
    const cursor = keep(reads, turns, "abcdef");

    const first = await reads.read(query(cursor));
    const next = first.status === "read" ? first.page.nextCursor : undefined;
    const last = await reads.read(query(next as string));

    expect(first).toMatchObject({ status: "read", page: { text: "abcd", hasMore: true } });
    expect(last).toMatchObject({ status: "read", page: { text: "ef", hasMore: false } });
    expect(last.status === "read" && last.page.nextCursor).toBeUndefined();
    expect(recorded(events)).toEqual([
      expect.objectContaining({ outcome: "returned", pageBytes: 4, isLast: false }),
      expect.objectContaining({ outcome: "returned", pageBytes: 2, isLast: true }),
    ]);
  });

  it("shows only as much of a window as the reader says fits, and keeps the rest", async () => {
    const { reads, turns } = pageReads();
    const cursor = keep(reads, turns, "abcdef");

    const page = await reads.read(query(cursor, { limitBytes: 64, fitPage: () => 2 }));

    expect(page).toMatchObject({ status: "read", page: { text: "ab", hasMore: true } });
  });

  it("finds an unknown cursor for a caller that may own none, and records no target", async () => {
    const { reads, turns, events } = pageReads();
    const cursor = keep(reads, turns, "abcdef");
    const anonymous: AuthContext = { scheme: "none", clientId: "unauthenticated", tier: "full" };

    const result = await reads.read(query(cursor, { auth: anonymous }));

    expect(result).toEqual({ status: "unknown" });
    expect(recorded(events)).toEqual([
      expect.not.objectContaining({ call: expect.anything(), reason: expect.anything() }),
    ]);
  });

  it("answers an unknown cursor even when the audit log cannot record it", async () => {
    const { reads } = pageReads({
      audit: () => {
        throw new Error("disk full");
      },
    });

    expect(await reads.read(query("cursor-404"))).toEqual({ status: "unknown" });
  });

  it("refuses a read the policy refuses now, records it, and keeps the page", async () => {
    const { reads, turns, events } = pageReads({ decide: DENIED });
    const cursor = keep(reads, turns, "abcdef");

    const result = await reads.read(query(cursor));

    expect(result).toMatchObject({
      status: "denied",
      decision: DENIED,
      call: { target: "harness" },
    });
    expect(recorded(events)[0]).toMatchObject({
      outcome: "denied",
      reason: "tier",
      call: { callId: "call-1", target: "harness", operationClass: "read" },
    });
  });

  it("keeps the page, under the same cursor, when the reader cancelled before its turn", async () => {
    const { reads, turns, store } = pageReads();
    const cursor = keep(reads, turns, "abcdef");

    const result = await reads.read(query(cursor, { signal: AbortSignal.abort() }));

    expect(result).toMatchObject({
      status: "failed",
      error: { code: "cancelled", message: PAGE_READ_CANCELLED_MESSAGE, retryable: true },
    });
    expect(store.size).toBe(1);
    expect((await reads.read(query(cursor))).status).toBe("read");
  });

  it("keeps the page when the reader cancelled while its read was recorded", async () => {
    const controller = new AbortController();
    const { reads, turns } = pageReads({ audit: () => controller.abort() });
    const cursor = keep(reads, turns, "abcdef");

    const result = await reads.read(query(cursor, { signal: controller.signal }));

    expect(result).toMatchObject({ status: "failed", error: { code: "cancelled" } });
    expect((await reads.read(query(cursor))).status).toBe("read");
  });

  it("returns no page that the audit log cannot record, and keeps it", async () => {
    let isDown = true;
    const { reads, turns } = pageReads({
      audit: () => {
        if (isDown) {
          throw new Error("disk full");
        }
      },
    });
    const cursor = keep(reads, turns, "abcdef");

    const result = await reads.read(query(cursor));
    isDown = false;

    expect(result).toMatchObject({
      status: "failed",
      error: { code: "internal", message: AUDIT_UNAVAILABLE_MESSAGE },
    });
    expect((await reads.read(query(cursor))).status).toBe("read");
  });

  it("keeps the page when something unexpected breaks the read", async () => {
    const { reads, turns } = pageReads();
    const cursor = keep(reads, turns, "abcdef");

    const broken = await reads.read(
      query(cursor, {
        fitPage: () => {
          throw new Error("unexpected");
        },
      }),
    );

    expect(broken).toMatchObject({ status: "failed", error: { code: "internal" } });
    expect((await reads.read(query(cursor))).status).toBe("read");
  });

  it("cuts a large window in a turn of a heavy run, a small one in a light run", async () => {
    const { reads, turns } = pageReads();
    const grants: boolean[] = [];
    turns.watch((record: TurnRecord) => {
      if (record.kind === "grant") {
        grants.push(record.isHeavy);
      }
    });
    const large = keep(reads, turns, "x".repeat(FREE_ANSWER_BYTES + 1));
    const small = keep(reads, turns, "abc");

    await reads.read(query(large, { limitBytes: FREE_ANSWER_BYTES + 1 }));
    await reads.read(query(small, { limitBytes: FREE_ANSWER_BYTES + 1 }));

    expect(grants).toEqual([true, false]);
  });

  it("claims the remainder at once: of two reads started together, one finds it unknown", async () => {
    const { reads, turns } = pageReads();
    const cursor = keep(reads, turns, "abcdef");

    const results = await Promise.all([reads.read(query(cursor)), reads.read(query(cursor))]);

    expect(results.map((result) => result.status).sort()).toEqual(["read", "unknown"]);
  });
});
