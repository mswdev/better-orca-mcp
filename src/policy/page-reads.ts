/**
 * The policy gate's side of paging: the keeper it puts on a call whose answer may be paged, and
 * the read of a page, which is decided, recorded and cut here. The gate owns the one instance,
 * with the one store of remainders (`AnswerPageStore`).
 *
 * A read takes the remainder out of reach before anything waits, so two reads of one cursor
 * cannot both have it; it is put back as it was when the read is refused, cancelled or cannot be
 * recorded, and moves on only after the read's record is written.
 */
import { FREE_ANSWER_BYTES } from "../backend/_shared/answer-slots.js";
import {
  type AnswerRun,
  AnswerTurnDroppedError,
  type AnswerTurns,
} from "../backend/_shared/answer-turns.js";
import { OrcaBackendError } from "../backend/errors.js";
import {
  type AnswerPageStore,
  clientKeyOf,
  pageEnd,
  type RemainderClaim,
  type RemainderFacts,
} from "./answer-pages.js";
import type { AuditPageReadEvent, AuditSink } from "./audit-event.js";
import type { AuthContext } from "./auth-context.js";
import {
  type AnswerPage,
  AUDIT_UNAVAILABLE_MESSAGE,
  type PagedCall,
  type PageReadQuery,
  type PageReadResult,
  type PolicyDecision,
  type RemainderKeeper,
} from "./gate.js";
import type { TransportMode } from "./tier.js";

/** This server's words for a page read the reader cancelled. */
export const PAGE_READ_CANCELLED_MESSAGE =
  "The page read was cancelled. Nothing ran in Orca, and the page is still kept: read it again with the same cursor.";

/** What a page read is decided on: who reads now, and what was kept of the call. */
export type PageReadDecider = (
  reader: { readonly auth: AuthContext; readonly mode: TransportMode },
  facts: RemainderFacts,
) => PolicyDecision;

/** What the page reads are built from: the gate's store, queue, audit sink, clock and policy. */
export interface PageReadsOptions {
  readonly store: AnswerPageStore;
  readonly turns: AnswerTurns;
  readonly audit: AuditSink;
  readonly clock: () => number;
  readonly createId: () => string;
  /** Decides a read on the policy as it stands now (`decidePageRead`). */
  readonly decide: PageReadDecider;
}

/** The fields of a page read's record that depend on what came of it. */
type PageReadFields = Omit<
  AuditPageReadEvent,
  "kind" | "time" | "readId" | "auth" | "tool" | "origin"
>;

/** A page cut from a window of a remainder. */
interface CutPage {
  readonly text: string;
  readonly hasMore: boolean;
}

/**
 * Keepers for calls, and reads of the pages they kept. See the module comment.
 */
export class PageReads {
  /**
   * @param options - The store, the queue of answer steps, the audit sink, clock, ids and policy.
   */
  constructor(private readonly options: PageReadsOptions) {}

  /**
   * The keeper for one call that succeeded, or none when its caller may own no remainder.
   *
   * @param auth - The caller.
   * @param facts - What a later read is decided on.
   * @param run - The call's run: the keeper works only while it is open.
   * @returns The keeper ({@link RemainderKeeper}), or `undefined`.
   */
  keeperFor(auth: AuthContext, facts: RemainderFacts, run: AnswerRun): RemainderKeeper | undefined {
    const clientKey = clientKeyOf(auth);
    if (clientKey === undefined) {
      return undefined;
    }
    const owner = { clientKey, target: facts.target, operation: facts.operation };
    let isUsed = false;
    return (text) => {
      if (isUsed || run.isDropped) {
        throw new AnswerTurnDroppedError("closed");
      }
      isUsed = true;
      return this.options.store.keep(owner, facts, text);
    };
  }

  /**
   * Reads the next page for the caller (`PolicyGate.readPage`). Never rejects.
   *
   * @param query - The reader, what it names, the cursor and the page size.
   * @returns The page, `unknown`, `denied` or `failed`.
   */
  async read(query: PageReadQuery): Promise<PageReadResult> {
    const readId = this.options.createId();
    const claim = this.claim(query);
    if (claim === undefined) {
      await this.recordQuietly(this.event(query, readId, { outcome: "unknown_cursor" }));
      return { status: "unknown" };
    }
    try {
      return await this.readClaimed(query, claim, readId);
    } catch {
      claim.putBack();
      const error = new OrcaBackendError({ code: "internal" });
      return { status: "failed", call: pagedCallOf(claim.facts), error };
    }
  }

  /** Takes the remainder out of reach, at once; `undefined` for anything but its owner's cursor. */
  private claim(query: PageReadQuery): RemainderClaim | undefined {
    const clientKey = clientKeyOf(query.auth);
    if (clientKey === undefined) {
      return undefined;
    }
    const owner = { clientKey, target: query.target, operation: query.operation };
    return this.options.store.claim(query.cursor, owner);
  }

  /** Decides, cuts, records and then moves the remainder on; puts it back on any other end. */
  private async readClaimed(
    query: PageReadQuery,
    claim: RemainderClaim,
    readId: string,
  ): Promise<PageReadResult> {
    const { facts } = claim;
    const paged = pagedCallOf(facts);
    const decision = this.options.decide(query, facts);
    if (!decision.allowed) {
      claim.putBack();
      const fields = { outcome: "denied", call: callOf(facts), reason: decision.reason } as const;
      await this.recordQuietly(this.event(query, readId, fields));
      return { status: "denied", call: paged, decision };
    }
    const page = await this.cutPage(query, claim);
    if (page === undefined || isCancelled(query)) {
      claim.putBack();
      return { status: "failed", call: paged, error: cancelledRead(facts) };
    }
    const failure = await this.recordReturned(query, readId, { call: callOf(facts), page });
    if (failure !== undefined || isCancelled(query)) {
      claim.putBack();
      return { status: "failed", call: paged, error: failure ?? cancelledRead(facts) };
    }
    return { status: "read", page: pageOf(paged, page, claim.advance(page.text)) };
  }

  /**
   * Cuts the page in a `tool-output` turn of a run of its own: decodes a window of the remainder
   * and asks the reader how much of it fits. `undefined` when the reader cancelled.
   */
  private async cutPage(query: PageReadQuery, claim: RemainderClaim): Promise<CutPage | undefined> {
    const run = this.options.turns.open(query.signal);
    try {
      if (Math.min(query.limitBytes, claim.remainingBytes) > FREE_ANSWER_BYTES) {
        run.markHeavy();
      }
      if (!(await tookTurn(run))) {
        return undefined;
      }
      const window = claim.window(query.limitBytes);
      const end = pageEnd(window.text, query.fitPage(window, pagedCallOf(claim.facts)));
      const isLast = window.isRest && end === window.text.length;
      return { text: window.text.slice(0, end), hasMore: !isLast };
    } finally {
      run.close();
    }
  }

  /** Records a page that is about to be returned; the failure to return when it cannot be. */
  private async recordReturned(
    query: PageReadQuery,
    readId: string,
    read: { readonly call: AuditPageReadEvent["call"]; readonly page: CutPage },
  ): Promise<OrcaBackendError | undefined> {
    const fields: PageReadFields = {
      outcome: "returned",
      call: read.call,
      pageBytes: Buffer.byteLength(read.page.text, "utf8"),
      isLast: !read.page.hasMore,
    };
    try {
      await this.options.audit.record(this.event(query, readId, fields));
      return undefined;
    } catch {
      return new OrcaBackendError({ code: "internal", message: AUDIT_UNAVAILABLE_MESSAGE });
    }
  }

  /** The record of one read. Never the cursor, and never the target or operation as typed. */
  private event(query: PageReadQuery, readId: string, fields: PageReadFields): AuditPageReadEvent {
    return {
      kind: "page_read",
      time: this.options.clock(),
      readId,
      auth: query.auth,
      tool: query.tool,
      origin: query.origin,
      ...fields,
    };
  }

  /** Records a read that returns no page; a failure to record it changes nothing. */
  private async recordQuietly(event: AuditPageReadEvent): Promise<void> {
    try {
      await this.options.audit.record(event);
    } catch {
      // The read returns nothing either way, and the sink logs its own failures.
    }
  }
}

/** True once the reader has cancelled the read. */
function isCancelled(query: PageReadQuery): boolean {
  return query.signal?.aborted === true;
}

/** True once the run's turn came; false when the reader cancelled first. */
async function tookTurn(run: AnswerRun): Promise<boolean> {
  try {
    await run.turn("tool-output");
    return true;
  } catch {
    return false;
  }
}

/** What a page read's record says of the call whose answer it shows. */
function callOf(facts: RemainderFacts): AuditPageReadEvent["call"] {
  const { callId, target, operation, operationClass } = facts;
  return { callId, target, operation, operationClass };
}

/** What a page says of its call. */
function pagedCallOf(facts: RemainderFacts): PagedCall {
  const { target, operation, operationClass, confirmedByHuman, backend } = facts;
  return { target, operation, operationClass, confirmedByHuman, backend };
}

/** The page as the reader receives it. */
function pageOf(paged: PagedCall, page: CutPage, nextCursor: string | undefined): AnswerPage {
  return {
    ...paged,
    text: page.text,
    hasMore: page.hasMore,
    ...(nextCursor === undefined ? {} : { nextCursor }),
  };
}

/** A page read the reader cancelled, naming the call's target and operation. */
function cancelledRead(facts: RemainderFacts): OrcaBackendError {
  return new OrcaBackendError({
    code: "cancelled",
    message: PAGE_READ_CANCELLED_MESSAGE,
    target: facts.target,
    operation: facts.operation,
    retryable: true,
  });
}
