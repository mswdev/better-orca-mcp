import { describe, expect, it } from "vitest";
import { OrcaBackendError } from "../backend/errors.js";
import type { PolicyGate } from "../policy/gate.js";
import {
  NOTIFICATION_TERMINAL_DONE,
  NOTIFICATIONS_READY,
  STRUCTURED_SESSION_REFUSAL,
  TABS_OPENING,
  TABS_TERMINAL_OPENED,
} from "../test-support/events/stream-fixtures.js";
import { pairedTarget } from "../test-support/gate/gate-fakes.js";
import {
  buildStreamGate,
  everyStreamReadLookup,
  STREAM_METHODS,
  TEST_JOURNAL_SETTINGS,
} from "../test-support/gate/stream-fakes.js";
import type { ViewUpdate } from "./agent-status-view.js";
import type { GapReason } from "./journal-types.js";
import { type StreamSink, StreamWatch, UNSUPPORTED_STREAM_MESSAGE } from "./stream-watch.js";

const ALPHA = pairedTarget("alpha");
const RETRY_MS = TEST_JOURNAL_SETTINGS.retryIntervalMs;

/** A sink that keeps what it was told. */
class RecordingSink implements StreamSink {
  readonly updates: ViewUpdate[] = [];
  readonly gaps: GapReason[] = [];
  readonly gapUpdates: Parameters<StreamSink["gap"]>[0][] = [];
  readonly refusals: string[] = [];

  received(update: ViewUpdate): void {
    this.updates.push(update);
  }

  gap(update: Parameters<StreamSink["gap"]>[0]): void {
    this.gaps.push(update.reason);
    this.gapUpdates.push(update);
  }

  refused(update: { readonly decision: { readonly reason: string } }): void {
    this.refusals.push(update.decision.reason);
  }
}

/** A watch of one stream over the real gate and a fake backend, with a clock the test moves. */
function buildWatch(
  options: {
    stream?: "notifications" | "sessionTabs" | "agentStatus";
    wrapGate?: (gate: PolicyGate) => PolicyGate;
  } = {},
) {
  const built = buildStreamGate({ lookup: everyStreamReadLookup() });
  const sink = new RecordingSink();
  let now = 0;
  const watch = new StreamWatch(
    {
      gate: options.wrapGate === undefined ? built.gate : options.wrapGate(built.gate),
      mode: "http",
      target: ALPHA,
      settings: TEST_JOURNAL_SETTINGS,
      clock: () => now,
      sink,
    },
    options.stream ?? "notifications",
  );
  const advance = (milliseconds: number) => {
    now += milliseconds;
  };
  return { ...built, sink, watch, advance };
}

describe("StreamWatch: opening", () => {
  it("is due before it is first opened, and live once opened", async () => {
    const { watch, backend } = buildWatch();
    const due = watch.isDue(0);

    await watch.open();

    expect(due).toBe(true);
    expect(watch.report()).toEqual({ state: "live" });
    expect(watch.isDue(Number.MAX_SAFE_INTEGER)).toBe(false);
    expect(backend.orcaCallCount).toBe(1);
  });

  it("opens once however many callers ask at the same time", async () => {
    const { watch, backend } = buildWatch();

    const first = watch.open();
    const isOpening = watch.isOpening;
    await Promise.all([first, watch.open()]);

    expect(isOpening).toBe(true);
    expect(watch.isOpening).toBe(false);
    expect(backend.orcaCallCount).toBe(1);
  });

  it("reports a policy refusal, tells the sink, and never retries it", async () => {
    const { watch, sink, backend } = buildWatch();
    const built = buildStreamGate({
      backend,
      lookup: everyStreamReadLookup(),
      deny: ["rpc:agentSession.subscribeStatus"],
    });
    const refusedWatch = new StreamWatch(
      {
        gate: built.gate,
        mode: "http",
        target: ALPHA,
        settings: TEST_JOURNAL_SETTINGS,
        clock: () => 0,
        sink,
      },
      "agentStatus",
    );
    await watch.open();

    await refusedWatch.open();

    expect(refusedWatch.report()).toMatchObject({ state: "refused" });
    expect(sink.refusals).toHaveLength(1);
    expect(refusedWatch.isDue(Number.MAX_SAFE_INTEGER)).toBe(false);
  });

  it("ends a stream whose opening failed, and retries it after the interval", async () => {
    const { watch, backend, advance } = buildWatch();
    backend.failures.set(
      STREAM_METHODS.notifications,
      new OrcaBackendError({ code: "target_unreachable" }),
    );

    await watch.open();

    expect(watch.report()).toEqual({
      state: "ended",
      reason: "target_unreachable",
      willRetry: true,
    });
    expect(watch.isDue(RETRY_MS - 1)).toBe(false);
    advance(RETRY_MS);
    expect(watch.isDue(RETRY_MS)).toBe(true);
  });

  it("ends a stream whose opening Orca staged as too large, and reopens it only on the schedule", async () => {
    // An honest opening over Orca's 4 MiB reply ceiling: Orca stages it and the backend ends the
    // stream with `orca_error` (Orca's `reply_staged`). Every reopening meets the same answer.
    const { watch, sink, backend, advance } = buildWatch({ stream: "sessionTabs" });
    const staged = new OrcaBackendError({ code: "orca_error", orcaCode: "reply_staged" });
    backend.failures.set(STREAM_METHODS.sessionTabs, staged);

    await watch.open();
    advance(RETRY_MS - 1);
    const isDueEarly = watch.isDue(RETRY_MS - 1);
    advance(1);
    await watch.open();

    expect(isDueEarly).toBe(false);
    expect(watch.report()).toEqual({ state: "ended", reason: "orca_error", willRetry: true });
    expect(watch.isDue(2 * RETRY_MS - 1)).toBe(false);
    expect(watch.isDue(2 * RETRY_MS)).toBe(true);
    expect(sink.updates).toEqual([]);
    expect(sink.gaps).toEqual([]);
  });

  it("never retries a target with no stream support", async () => {
    const { watch, backend } = buildWatch();
    backend.failures.set(
      STREAM_METHODS.notifications,
      new OrcaBackendError({ code: "not_supported" }),
    );

    await watch.open();

    expect(watch.report()).toEqual({ state: "ended", reason: "not_supported", willRetry: false });
    expect(watch.isDue(Number.MAX_SAFE_INTEGER)).toBe(false);
  });

  it("retries after an audit failure that kept the stream from opening", async () => {
    const { watch, audit } = buildWatch();
    audit.isBroken = true;

    await watch.open();

    expect(watch.report()).toEqual({ state: "ended", reason: "internal", willRetry: true });
  });

  it("counts a gate that throws as a failed opening", async () => {
    const { watch } = buildWatch({
      wrapGate: (gate) => ({
        ...gate,
        openServerSubscription: async () => {
          throw new Error("unexpected");
        },
      }),
    });

    await watch.open();

    expect(watch.report()).toEqual({ state: "ended", reason: "internal", willRetry: true });
  });
});

describe("StreamWatch: events", () => {
  it("hands each event on, reduced", async () => {
    const { watch, sink, backend } = buildWatch();
    await watch.open();

    backend
      .stream("alpha", STREAM_METHODS.notifications)
      .emit({ type: "data", data: NOTIFICATIONS_READY });
    backend
      .stream("alpha", STREAM_METHODS.notifications)
      .emit({ type: "data", data: NOTIFICATION_TERMINAL_DONE });

    expect(sink.updates.map((update) => update.reduction.isOpening)).toEqual([true, false]);
    expect(sink.updates[1]?.reduction.events[0]).toMatchObject({ kind: "notification" });
    expect(sink.gaps).toEqual([]);
  });

  it("records a reconnection when the opening event comes again", async () => {
    const { watch, sink, backend } = buildWatch();
    await watch.open();
    const stream = backend.stream("alpha", STREAM_METHODS.notifications);

    stream.emit({ type: "data", data: NOTIFICATIONS_READY });
    stream.emit({ type: "data", data: NOTIFICATIONS_READY });

    expect(sink.gaps).toEqual(["reconnected"]);
  });

  it("records a restart, and takes the new runtime's opening event as no reconnection", async () => {
    const { watch, sink, backend } = buildWatch();
    await watch.open();
    const stream = backend.stream("alpha", STREAM_METHODS.notifications);

    stream.emit({ type: "data", data: NOTIFICATIONS_READY });
    stream.emit({ type: "data", data: { orcaMcpNotice: "runtime_changed", runtimeId: "r-2" } });
    stream.emit({ type: "data", data: NOTIFICATIONS_READY });
    stream.emit({ type: "data", data: NOTIFICATIONS_READY });

    expect(sink.gaps).toEqual(["runtime_changed", "reconnected"]);
  });

  it("drops a tab frame that repeats its worktree's last one", async () => {
    const { watch, sink, backend } = buildWatch({ stream: "sessionTabs" });
    await watch.open();
    const stream = backend.stream("alpha", STREAM_METHODS.sessionTabs);

    stream.emit({ type: "data", data: TABS_OPENING });
    stream.emit({ type: "data", data: TABS_TERMINAL_OPENED });
    stream.emit({ type: "data", data: { ...TABS_TERMINAL_OPENED, snapshotVersion: 2 } });

    expect(sink.updates.map((update) => update.reduction.events.length)).toEqual([0, 1, 0]);
  });
});

describe("StreamWatch: endings", () => {
  it("records an overload from the backend's notice, naming its own target and stream", async () => {
    const { watch, sink, backend, advance } = buildWatch();
    await watch.open();
    const stream = backend.stream("alpha", STREAM_METHODS.notifications);
    stream.emit({ type: "data", data: NOTIFICATIONS_READY });

    stream.emit({ type: "data", data: { orcaMcpNotice: "overloaded" } });
    stream.emit({
      type: "error",
      error: new OrcaBackendError({ code: "backend_unavailable", retryable: true }),
    });

    expect(sink.gapUpdates).toEqual([
      { target: "alpha", stream: "notifications", reason: "overloaded" },
      { target: "alpha", stream: "notifications", reason: "ended" },
    ]);
    expect(sink.updates).toHaveLength(1);
    expect(watch.report()).toEqual({
      state: "ended",
      reason: "backend_unavailable",
      willRetry: true,
    });
    advance(RETRY_MS);
    expect(watch.isDue(RETRY_MS)).toBe(true);
  });

  it("records an end after data as a gap, and retries it after the interval", async () => {
    const { watch, sink, backend, advance } = buildWatch();
    await watch.open();
    const stream = backend.stream("alpha", STREAM_METHODS.notifications);
    stream.emit({ type: "data", data: NOTIFICATIONS_READY });

    stream.emit({ type: "end" });

    expect(sink.gaps).toEqual(["ended"]);
    expect(watch.report()).toEqual({ state: "ended", reason: "orca_ended", willRetry: true });
    advance(RETRY_MS);
    expect(watch.isDue(RETRY_MS)).toBe(true);
  });

  it("records no gap for a stream that ended before it sent anything", async () => {
    const { watch, sink, backend } = buildWatch();
    await watch.open();

    backend.stream("alpha", STREAM_METHODS.notifications).emit({
      type: "error",
      error: new OrcaBackendError({ code: "target_unreachable" }),
    });

    expect(sink.gaps).toEqual([]);
    expect(watch.report()).toEqual({
      state: "ended",
      reason: "target_unreachable",
      willRetry: true,
    });
  });

  it("reports a stream Orca refuses to this client as unsupported, and never retries it", async () => {
    const { watch, backend } = buildWatch({ stream: "agentStatus" });
    await watch.open();
    const refusal = new OrcaBackendError({
      code: "orca_error",
      orcaCode: "runtime_error",
      orcaData: STRUCTURED_SESSION_REFUSAL,
    });

    backend.stream("alpha", STREAM_METHODS.agentStatus).emit({ type: "error", error: refusal });

    expect(watch.report()).toEqual({
      state: "unsupported",
      message: `${UNSUPPORTED_STREAM_MESSAGE} (structured_agent_session_unsupported)`,
    });
    expect(watch.isDue(Number.MAX_SAFE_INTEGER)).toBe(false);
  });

  it.each([
    ["no data", undefined],
    ["data that is not an object", "refused"],
    ["a refusal that is not an object", { refusal: "no" }],
    ["a refusal code that is not a string", { refusal: { code: 1 } }],
    ["another refusal code", { refusal: { code: "host_unavailable" } }],
    [
      "the same refusal before the chat host is installed",
      {
        refusal: {
          code: "structured_agent_session_unsupported",
          details: { reason: "hostDisabled" },
        },
      },
    ],
    [
      "the same refusal with no details",
      { refusal: { code: "structured_agent_session_unsupported" } },
    ],
  ])("ends and retries an Orca error with %s", async (_name, orcaData) => {
    const { watch, backend } = buildWatch({ stream: "agentStatus" });
    await watch.open();
    const error = new OrcaBackendError({
      code: "orca_error",
      ...(orcaData === undefined ? {} : { orcaData }),
    });

    backend.stream("alpha", STREAM_METHODS.agentStatus).emit({ type: "error", error });

    expect(watch.report()).toEqual({ state: "ended", reason: "orca_error", willRetry: true });
  });

  it("closes a subscription that ended while it was opening", async () => {
    const { watch, backend } = buildWatch();
    backend.earlyEvents.set(STREAM_METHODS.notifications, [{ type: "end" }]);

    await watch.open();

    expect(backend.streams[0]?.isClosed()).toBe(true);
    expect(watch.report()).toEqual({ state: "ended", reason: "orca_ended", willRetry: true });
  });

  it("keeps a failed close of such a subscription to itself", async () => {
    const { watch, backend } = buildWatch();
    backend.earlyEvents.set(STREAM_METHODS.notifications, [{ type: "end" }]);
    backend.isCloseBroken = true;

    await expect(watch.open()).resolves.toBeUndefined();
  });
});

describe("StreamWatch: closing", () => {
  it("closes the subscription, ignores later events, and never opens again", async () => {
    const { watch, sink, backend } = buildWatch();
    await watch.open();
    const stream = backend.stream("alpha", STREAM_METHODS.notifications);

    await watch.close();
    stream.emit({ type: "data", data: NOTIFICATION_TERMINAL_DONE });

    expect(stream.isClosed()).toBe(true);
    expect(sink.updates).toEqual([]);
    expect(watch.report()).toEqual({ state: "ended", reason: "closed", willRetry: false });
    expect(watch.isDue(Number.MAX_SAFE_INTEGER)).toBe(false);
  });

  it("closes a subscription that opened after the watch was closed", async () => {
    const { watch, backend } = buildWatch();

    const opening = watch.open();
    await watch.close();
    await opening;

    expect(backend.streams[0]?.isClosed()).toBe(true);
    expect(watch.report()).toMatchObject({ state: "ended", reason: "closed" });
  });

  it("closes quietly when the backend's close fails, and when nothing is open", async () => {
    const { watch, backend } = buildWatch();
    await watch.open();
    backend.isCloseBroken = true;

    await expect(watch.close()).resolves.toBeUndefined();
    await expect(watch.close()).resolves.toBeUndefined();
  });
});

describe("StreamWatch: closed while opening", () => {
  it("keeps its closed state when the opening then fails", async () => {
    const { watch, backend } = buildWatch();
    backend.failures.set(
      STREAM_METHODS.notifications,
      new OrcaBackendError({ code: "target_unreachable" }),
    );

    const opening = watch.open();
    await watch.close();
    await opening;

    expect(watch.report()).toEqual({ state: "ended", reason: "closed", willRetry: false });
  });
});
