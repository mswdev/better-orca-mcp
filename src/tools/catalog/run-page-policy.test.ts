import { describe, expect, it } from "vitest";
import { REMAINDER_TTL_MS } from "../../policy/answer-pages.js";
import { buildAuditRecord } from "../../policy/audit/audit-record.js";
import type { AuditEvent, AuditPageReadEvent } from "../../policy/audit-event.js";
import {
  buildPagingWorld,
  CLIENT_A,
  CLIENT_B,
  oauthClient,
  outputOf,
  type PageOutput,
  type PagingClient,
  type PagingPolicy,
  type PagingWorld,
  SENTINEL_GRANT_ID,
} from "../../test-support/answers/paging-world.js";
import { errorOf, type ReceivedToolResult } from "../../test-support/gate/tool-client.js";

/**
 * Who may read a page, and when: a remainder is its own client's, for its target and operation,
 * and each read is decided on the policy as it stands at the read, and recorded, never with the
 * cursor.
 */

/** A read that answers in several pages. */
const READ = { target: "harness", operation: "cli:worktree list" };
/** A call of class `exec`, so a lowered tier may not read its pages. */
const EXEC = {
  target: "harness",
  operation: "cli:set credentials",
  flags: { user: "someone", pass: "exec-call-secret-1" },
};

/** An answer long enough for several pages at the world's limit. */
function longAnswer(): { rows: string[] } {
  return { rows: Array.from({ length: 120 }, (_, index) => `row ${index} of a long answer`) };
}

/** Runs a call that answers long, as a client, and returns its first page. */
async function keepOne(
  world: PagingWorld,
  client: PagingClient = CLIENT_A,
  call: { tool: string; args: Record<string, unknown> } = { tool: "orca_run_read", args: READ },
): Promise<PageOutput> {
  world.cli.answer({ result: longAnswer() });
  const first = outputOf(await world.call(client, call.tool, call.args));
  expect(first.nextCursor).toEqual(expect.any(String));
  return first;
}

/** Reads the next page of a first page's answer, as a client. */
function readNext(
  world: PagingWorld,
  client: PagingClient,
  first: PageOutput,
): Promise<ReceivedToolResult> {
  return world.call(client, "orca_run_page", {
    target: first.target,
    operation: first.operation,
    cursor: first.nextCursor,
  });
}

/** The page reads the audit log was given. */
function pageReads(world: PagingWorld): AuditPageReadEvent[] {
  return world.events.filter((event): event is AuditPageReadEvent => event.kind === "page_read");
}

/** The id of the first call recorded. */
function firstCallId(events: readonly AuditEvent[]): string | undefined {
  const outcome = events.find((event) => event.kind === "outcome");
  return outcome?.kind === "outcome" ? outcome.call.callId : undefined;
}

describe("a remainder is its own client's", () => {
  it("is unknown under another target or operation, and still the owner's after", async () => {
    const world = buildPagingWorld();
    const first = await keepOne(world);
    const cursor = first.nextCursor;

    const otherTarget = await world.call(CLIENT_A, "orca_run_page", {
      ...READ,
      target: "other",
      cursor,
    });
    const otherOperation = await world.call(CLIENT_A, "orca_run_page", {
      ...READ,
      operation: "cli:worktree ps",
      cursor,
    });
    const owned = await readNext(world, CLIENT_A, first);

    expect(errorOf(otherTarget)).toMatchObject({ code: "invalid_arguments" });
    expect(errorOf(otherOperation)).toMatchObject({ code: "invalid_arguments" });
    expect(owned.isError).toBeUndefined();
  });

  it("is another grant's, even of the same client id", async () => {
    const world = buildPagingWorld();
    const first = await keepOne(world);
    const sameClientOtherGrant = oauthClient("client-a", "full", "another-grant");

    const stolen = await readNext(world, sameClientOtherGrant, first);

    expect(errorOf(stolen)).toMatchObject({ code: "invalid_arguments" });
  });

  it("is shared by every holder of the bearer token: one principal, one quota", async () => {
    const world = buildPagingWorld();
    const bearer: PagingClient = {
      auth: { scheme: "bearer", clientId: "bearer", tier: "full" },
      mode: "http",
    };
    const first = await keepOne(world, bearer);

    const read = await readNext(world, { ...bearer, auth: { ...bearer.auth } }, first);

    expect(read.isError).toBeUndefined();
  });

  it("cannot be pushed out by another client, however many it keeps", async () => {
    const world = buildPagingWorld();
    const owned = await keepOne(world);
    const theirs: PageOutput[] = [];
    for (let index = 0; index < 20; index += 1) {
      theirs.push(await keepOne(world, CLIENT_B));
    }

    const read = await readNext(world, CLIENT_A, owned);
    const theirOldest = await readNext(world, CLIENT_B, theirs[0] as PageOutput);
    const theirNewest = await readNext(world, CLIENT_B, theirs.at(-1) as PageOutput);

    expect(read.isError).toBeUndefined();
    expect(errorOf(theirOldest)).toMatchObject({ code: "invalid_arguments" });
    expect(theirNewest.isError).toBeUndefined();
    expect(world.pages.size).toBeLessThanOrEqual(9);
  });
});

/** A policy change made after the call, the error a read then gets, and its record's reason. */
interface PolicyCase {
  readonly label: string;
  readonly change: PagingPolicy;
  readonly error: Record<string, unknown>;
  readonly reason: string;
}

const POLICY_CASES: readonly PolicyCase[] = [
  {
    label: "the target left the allow-list",
    change: { targets: ["elsewhere"] },
    error: { code: "unknown_target" },
    reason: "target_not_allowed",
  },
  {
    label: "a deny pattern was added",
    change: { deny: ["cli:worktree *"] },
    error: { code: "policy_denied", reason: "denied_by_pattern", operation: READ.operation },
    reason: "denied_by_pattern",
  },
  {
    label: "the server's tier was lowered",
    change: { tier: "observe" },
    error: { code: "policy_denied", reason: "tier" },
    reason: "tier",
  },
];

describe.each(POLICY_CASES)("a page read after $label", (policyCase) => {
  it("is refused with the gate's usual error, recorded, and the page kept", async () => {
    const world = buildPagingWorld();
    const call = policyCase.reason === "tier" ? { tool: "orca_run_write", args: EXEC } : undefined;
    const first = await keepOne(world, CLIENT_A, call);
    world.setPolicy(policyCase.change);

    const refused = await readNext(world, CLIENT_A, first);
    world.setPolicy({});
    const restored = await readNext(world, CLIENT_A, first);

    expect(errorOf(refused)).toMatchObject(policyCase.error);
    expect(JSON.stringify(errorOf(refused))).not.toContain(first.nextCursor as string);
    expect(pageReads(world)[0]).toMatchObject({
      outcome: "denied",
      reason: policyCase.reason,
      call: { callId: firstCallId(world.events), target: "harness" },
    });
    expect(restored.isError).toBeUndefined();
  });
});

describe("a page read by a client whose own tier was lowered", () => {
  it("is refused for a write's answer, and allowed for a read's", async () => {
    const world = buildPagingWorld();
    const write = await keepOne(world, CLIENT_A, { tool: "orca_run_write", args: EXEC });
    const read = await keepOne(world, CLIENT_A);
    const lowered: PagingClient = { ...CLIENT_A, auth: { ...CLIENT_A.auth, tier: "observe" } };

    const refused = await readNext(world, lowered, write);
    const allowed = await readNext(world, lowered, read);

    expect(errorOf(refused)).toMatchObject({ code: "policy_denied", reason: "tier" });
    expect(allowed.isError).toBeUndefined();
  });
});

describe("a page read after the remainder's time", () => {
  it("is unknown, recorded as an unknown cursor, and its memory is given back", async () => {
    let now = 1_000;
    const world = buildPagingWorld({ now: () => now });
    const first = await keepOne(world);
    now += REMAINDER_TTL_MS;

    const late = await readNext(world, CLIENT_A, first);

    expect(errorOf(late)).toMatchObject({ code: "invalid_arguments" });
    expect(pageReads(world)).toEqual([expect.objectContaining({ outcome: "unknown_cursor" })]);
    expect(world.pages.bytes).toBe(0);
  });
});

describe("what a page read leaves behind", () => {
  it("records each read with the call it shows, and never the cursor or the grant", async () => {
    const world = buildPagingWorld();
    const first = await keepOne(world);
    const second = outputOf(await readNext(world, CLIENT_A, first));
    await readNext(world, CLIENT_B, second);

    const records = world.events.map((event) => JSON.stringify(buildAuditRecord(event)));
    const everything = [...records, ...world.logLines].join("\n");

    expect(pageReads(world)).toEqual([
      expect.objectContaining({
        outcome: "returned",
        call: expect.objectContaining({ callId: firstCallId(world.events) }),
        pageBytes: expect.any(Number),
        isLast: false,
      }),
      expect.not.objectContaining({ call: expect.anything() }),
    ]);
    expect(world.logLines.length).toBeGreaterThan(0);
    expect(everything).not.toContain(first.nextCursor as string);
    expect(everything).not.toContain(second.nextCursor as string);
    expect(everything).not.toContain(SENTINEL_GRANT_ID);
    expect(JSON.stringify([first, second])).not.toContain(SENTINEL_GRANT_ID);
  });

  it.each([
    ["in capitals", (cursor: string) => cursor.toUpperCase()],
    ["with a space after it", (cursor: string) => `${cursor} `],
  ])("never repeats a real cursor sent %s, which the input refuses", async (_label, spoil) => {
    const world = buildPagingWorld();
    const first = await keepOne(world);
    const sent = spoil(first.nextCursor as string);

    const refused = await world.call(CLIENT_A, "orca_run_page", { ...READ, cursor: sent });

    const everything = [JSON.stringify(refused), ...world.logLines].join("\n");
    expect(refused.isError).toBe(true);
    expect(everything.toLowerCase()).not.toContain((first.nextCursor as string).toLowerCase());
    expect(pageReads(world)).toEqual([]);
  });

  it("names neither the target nor the operation a client typed with an unknown cursor", async () => {
    const world = buildPagingWorld();
    const typed = { target: "orca-pairing-typed", operation: "cli:pair orca-typed-operation" };

    await world.call(CLIENT_A, "orca_run_page", { ...typed, cursor: "f".repeat(32) });

    const record = JSON.stringify(buildAuditRecord(pageReads(world)[0] as AuditEvent));
    expect(record).not.toContain("orca-pairing-typed");
    expect(record).not.toContain("orca-typed-operation");
    expect(JSON.parse(record)).toMatchObject({ event: "page_read", result: "unknown_cursor" });
  });
});
