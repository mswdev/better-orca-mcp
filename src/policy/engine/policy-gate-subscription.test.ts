import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import { OrcaBackendError } from "../../backend/errors.js";
import { getRpcCatalog } from "../../catalog/_shared/rpc-catalog.js";
import {
  createClassificationLookup,
  getClassificationLookup,
} from "../../catalog/classification-lookup.js";
import type { OperationClass } from "../../catalog/operation.js";
import { createLocalTarget, type Target } from "../../fleet/target.js";
import { pairedTarget } from "../../test-support/gate/gate-fakes.js";
import {
  buildStreamGate,
  FakeStreamBackend,
  RecordingAuditSink,
} from "../../test-support/gate/stream-fakes.js";
import type { AuditSubscriptionEvent } from "../audit-event.js";
import {
  AUDIT_UNAVAILABLE_MESSAGE,
  AuditUnavailableError,
  SERVER_STREAM_NAMES,
  SERVER_STREAMS,
  type ServerStreamEvent,
  type ServerStreamName,
  type ServerSubscriptionRequest,
} from "../gate.js";

const ALPHA = pairedTarget("alpha");
const TABS_METHOD = "session.tabs.subscribeAll";
const NOTIFICATIONS_METHOD = "notifications.subscribe";

/** A stand-in classification of the table's streams, each at the class given. */
function standInLookup(classes: Partial<Record<ServerStreamName, OperationClass>>) {
  return createClassificationLookup(
    Object.entries(classes).map(([stream, operationClass]) => ({
      operation: `rpc:${SERVER_STREAMS[stream as ServerStreamName].operation.name}`,
      operationClass,
      reason: "A stand-in row for this test.",
      source: "test",
    })),
  );
}

/** A request for one table stream on alpha, collecting the events it receives. */
function subscriptionRequest(stream: ServerStreamName, target: Target = ALPHA) {
  const received: ServerStreamEvent[] = [];
  const request: ServerSubscriptionRequest = {
    stream,
    target,
    mode: "http",
    onEvent: (event) => received.push(event),
  };
  return { request, received };
}

/** The subscription events the sink holds. */
function subscriptionEvents(audit: RecordingAuditSink): AuditSubscriptionEvent[] {
  return audit.events.filter(
    (event): event is AuditSubscriptionEvent => event.kind === "subscription",
  );
}

/** Lets the end record, written without waiting, reach the sink. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

describe("the fixed stream table", () => {
  it.each(SERVER_STREAM_NAMES)("holds %s as a catalogued streaming method", (stream) => {
    const method = getRpcCatalog().findMethod(SERVER_STREAMS[stream].operation.name);

    expect(method?.streaming).toBe(true);
  });

  it.each(SERVER_STREAM_NAMES)("never classes %s other than read", (stream) => {
    const operationClass = getClassificationLookup().lookup(SERVER_STREAMS[stream].operation);

    expect([undefined, "read"]).toContain(operationClass);
  });

  it("sends no parameters on any stream", () => {
    expect(SERVER_STREAM_NAMES.map((stream) => SERVER_STREAMS[stream].params)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe("AuditedPolicyGate.openServerSubscription", () => {
  it("opens the table's stream with its exact address and no parameters", async () => {
    const { gate, backend } = buildStreamGate();
    const { request } = subscriptionRequest("sessionTabs");

    const opening = await gate.openServerSubscription(request);

    expect(opening.status).toBe("opened");
    expect(backend.streams.map((stream) => stream.request)).toEqual([
      {
        target: ALPHA,
        operation: { surface: "rpc", name: TABS_METHOD },
        args: { kind: "rpc" },
      },
    ]);
  });

  it("authorizes as the server's own observe principal, whatever the server's tier", async () => {
    const { gate, backend } = buildStreamGate({ tier: "observe" });

    const opening = await gate.openServerSubscription(subscriptionRequest("sessionTabs").request);

    expect(opening.status).toBe("opened");
    expect(backend.streams).toHaveLength(1);
  });

  it("refuses an unclassified table stream without dialling, and says why", async () => {
    const { gate, backend, audit } = buildStreamGate({ lookup: standInLookup({}) });

    const opening = await gate.openServerSubscription(subscriptionRequest("notifications").request);

    expect(opening).toMatchObject({ status: "refused", decision: { reason: "unclassified" } });
    expect(backend.orcaCallCount).toBe(0);
    expect(subscriptionEvents(audit)).toMatchObject([
      { phase: "refused", decision: { allowed: false, reason: "unclassified" } },
    ]);
  });

  it("opens the same stream once a read row classifies it, with no code change", async () => {
    const { gate, backend } = buildStreamGate({
      lookup: standInLookup({ notifications: "read" }),
    });

    const opening = await gate.openServerSubscription(subscriptionRequest("notifications").request);

    expect(opening.status).toBe("opened");
    expect(backend.stream("alpha", NOTIFICATIONS_METHOD)).toBeDefined();
  });

  it.each<OperationClass>(["message", "write", "exec", "destructive", "admin", "self"])(
    "refuses a table stream classed %s",
    async (operationClass) => {
      const { gate, backend } = buildStreamGate({
        lookup: standInLookup({ sessionTabs: operationClass }),
      });

      const opening = await gate.openServerSubscription(subscriptionRequest("sessionTabs").request);

      expect(opening.status).toBe("refused");
      expect(backend.orcaCallCount).toBe(0);
    },
  );

  it("is blocked by an operator deny pattern on the stream's address", async () => {
    const { gate, backend } = buildStreamGate({ deny: ["rpc:session.tabs.*"] });

    const opening = await gate.openServerSubscription(subscriptionRequest("sessionTabs").request);

    expect(opening).toMatchObject({ status: "refused", decision: { reason: "denied_by_pattern" } });
    expect(backend.orcaCallCount).toBe(0);
  });

  it("never dials a target outside the operator's allow-list", async () => {
    const { gate, backend } = buildStreamGate({ targets: ["beta"] });

    const opening = await gate.openServerSubscription(subscriptionRequest("sessionTabs").request);

    expect(opening).toMatchObject({
      status: "refused",
      decision: { reason: "target_not_allowed" },
    });
    expect(backend.orcaCallCount).toBe(0);
  });

  it("passes data on, and records the open and Orca's end, never the content", async () => {
    const { gate, backend, audit } = buildStreamGate();
    const { request, received } = subscriptionRequest("sessionTabs");
    await gate.openServerSubscription(request);
    const stream = backend.stream("alpha", TABS_METHOD);

    stream.emit({ type: "data", data: { type: "snapshots", secretish: "content-x" } });
    stream.emit({ type: "end" });
    await settle();

    expect(received).toEqual([
      { type: "data", data: { type: "snapshots", secretish: "content-x" } },
      { type: "end" },
    ]);
    const events = subscriptionEvents(audit);
    expect(events.map((event) => [event.phase, event.endedBy])).toEqual([
      ["opening", undefined],
      ["ended", "orca_ended"],
    ]);
    expect(events[0]).toMatchObject({
      target: "alpha",
      operation: { surface: "rpc", name: TABS_METHOD },
      decision: { allowed: true, operationClass: "read" },
    });
    expect(events[0]?.subscriptionId).toBe(events[1]?.subscriptionId);
    expect(JSON.stringify(audit.events)).not.toContain("content-x");
  });

  it("turns the backend's runtime notice into an event of its own", async () => {
    const { gate, backend } = buildStreamGate();
    const { request, received } = subscriptionRequest("sessionTabs");
    await gate.openServerSubscription(request);

    backend.stream("alpha", TABS_METHOD).emit({
      type: "data",
      data: { orcaMcpNotice: "runtime_changed", runtimeId: "runtime-2" },
    });

    expect(received).toEqual([{ type: "runtime_changed" }]);
  });

  it("records a failure that ends the stream with its code, once", async () => {
    const { gate, backend, audit } = buildStreamGate();
    const opening = await gate.openServerSubscription(subscriptionRequest("sessionTabs").request);
    const stream = backend.stream("alpha", TABS_METHOD);
    const error = new OrcaBackendError({ code: "target_unreachable", target: ALPHA.name });

    stream.emit({ type: "error", error });
    if (opening.status === "opened") {
      await opening.subscription.close();
    }
    await settle();

    expect(
      subscriptionEvents(audit).map((event) => [event.phase, event.endedBy, event.errorCode]),
    ).toEqual([
      ["opening", undefined, undefined],
      ["ended", "failed", "target_unreachable"],
    ]);
  });

  it("records the end when the server closes the stream", async () => {
    const { gate, backend, audit } = buildStreamGate();
    const opening = await gate.openServerSubscription(subscriptionRequest("sessionTabs").request);

    if (opening.status === "opened") {
      await opening.subscription.close();
    }
    await settle();

    expect(backend.streams[0]?.isClosed()).toBe(true);
    expect(subscriptionEvents(audit).map((event) => [event.phase, event.endedBy])).toEqual([
      ["opening", undefined],
      ["ended", "closed"],
    ]);
  });

  it("reports and records a backend that cannot open the stream", async () => {
    const backend = new FakeStreamBackend();
    backend.failures.set(TABS_METHOD, new OrcaBackendError({ code: "backend_unavailable" }));
    const { gate, audit } = buildStreamGate({ backend });

    const opening = await gate.openServerSubscription(subscriptionRequest("sessionTabs").request);
    await settle();

    expect(opening).toMatchObject({ status: "failed", error: { code: "backend_unavailable" } });
    expect(subscriptionEvents(audit).map((event) => [event.phase, event.errorCode])).toEqual([
      ["opening", undefined],
      ["failed", "backend_unavailable"],
    ]);
  });

  it("turns an unexpected failure to open into a client-safe internal error", async () => {
    const backend = new FakeStreamBackend();
    backend.failures.set(TABS_METHOD, new Error("socket at /path/to/data broke"));
    const { gate } = buildStreamGate({ backend });

    const opening = await gate.openServerSubscription(subscriptionRequest("sessionTabs").request);

    expect(opening).toMatchObject({ status: "failed", error: { code: "internal" } });
    expect(JSON.stringify(opening)).not.toContain("/path/to/data");
  });

  it("reports a backend with no subscriptions as not supported", async () => {
    const backend = new FakeStreamBackend();
    const { gate } = buildStreamGate({ backend });
    backend.route = async () => ({ kind: "cli", call: backend.call.bind(backend) });

    const opening = await gate.openServerSubscription(subscriptionRequest("sessionTabs").request);

    expect(opening).toMatchObject({ status: "failed", error: { code: "not_supported" } });
  });

  it("dials nothing when the audit log cannot record the decision", async () => {
    const { gate, backend } = buildStreamGate({ audit: new RecordingAuditSink(true) });

    const opening = await gate.openServerSubscription(subscriptionRequest("sessionTabs").request);

    expect(opening).toMatchObject({ status: "failed", error: { code: "internal" } });
    expect(backend.orcaCallCount).toBe(0);
  });

  it("fails cleanly when deciding throws", async () => {
    const { gate, backend, audit } = buildStreamGate();
    const request = { ...subscriptionRequest("sessionTabs").request, target: undefined };

    const opening = await gate.openServerSubscription(
      request as unknown as ServerSubscriptionRequest,
    );

    expect(opening).toMatchObject({ status: "failed", error: { code: "internal" } });
    expect(backend.orcaCallCount).toBe(0);
    expect(audit.events).toEqual([]);
  });

  it("leaves the local target to the backend's refusal", async () => {
    const backend = new FakeStreamBackend();
    const refusal = new OrcaBackendError({
      code: "not_supported",
      target: createLocalTarget().name,
    });
    backend.failures.set(TABS_METHOD, refusal);
    const { gate } = buildStreamGate({ backend });

    const opening = await gate.openServerSubscription(
      subscriptionRequest("sessionTabs", createLocalTarget()).request,
    );

    expect(opening).toMatchObject({ status: "failed", error: { code: "not_supported" } });
  });
});

describe("a client's own call to a stream", () => {
  it.each(SERVER_STREAM_NAMES)(
    "is still refused for %s, from a tool or a script, in every tier",
    async (stream) => {
      const { gate, backend } = buildStreamGate();
      const outcomes = await Promise.all(
        (["tool", "sandbox"] as const).map((origin) =>
          gate.execute({
            auth: { scheme: "stdio", clientId: "stdio", tier: "full" },
            mode: "stdio",
            tool: origin === "tool" ? "orca_run_write" : "orca_execute",
            origin,
            target: ALPHA,
            operation: SERVER_STREAMS[stream].operation,
            args: { kind: "rpc" },
            options: { answerRun: new AnswerTurns().open() },
          }),
        ),
      );

      expect(outcomes.map((outcome) => outcome.status)).toEqual(["denied", "denied"]);
      expect(
        outcomes.map((outcome) => (outcome.status === "denied" ? outcome.decision.reason : "")),
      ).toEqual(["streaming_method", "streaming_method"]);
      expect(backend.orcaCallCount).toBe(0);
    },
  );

  it("refuses a method that ends a subscription, as a call or a read", async () => {
    const { gate } = buildStreamGate();
    const request = {
      auth: { scheme: "stdio", clientId: "stdio", tier: "full" },
      mode: "stdio",
      tool: "orca_run_write",
      origin: "tool",
      target: ALPHA,
      operation: { surface: "rpc", name: "notifications.unsubscribe" },
    } as const;

    const decision = await gate.authorize(request);

    expect(decision).toMatchObject({ allowed: false, reason: "subscription_method" });
  });
});

describe("AuditedPolicyGate.authorizeStreamRead", () => {
  const caller = {
    auth: { scheme: "bearer", clientId: "client-a", tier: "observe" },
    mode: "http",
    tool: "orca_events_since",
    origin: "tool",
    target: ALPHA,
  } as const;

  it("allows an observe caller to read a read stream, and records nothing", async () => {
    const { gate, backend, audit } = buildStreamGate();

    const decision = await gate.authorizeStreamRead({ ...caller, stream: "sessionTabs" });

    expect(decision).toMatchObject({ allowed: true, operationClass: "read" });
    expect(backend.orcaCallCount).toBe(0);
    expect(audit.events).toEqual([]);
  });

  it("refuses a stream a deny pattern names, and records the denial as the caller's", async () => {
    const { gate, audit } = buildStreamGate({ deny: ["rpc:session.tabs.subscribeAll"] });

    const decision = await gate.authorizeStreamRead({ ...caller, stream: "sessionTabs" });

    expect(decision).toMatchObject({ allowed: false, reason: "denied_by_pattern" });
    expect(audit.events).toMatchObject([
      {
        kind: "decision",
        call: { auth: { clientId: "client-a" }, tool: "orca_events_since", target: "alpha" },
        decision: { allowed: false, reason: "denied_by_pattern" },
        args: { kind: "rpc" },
      },
    ]);
  });

  it("refuses a target outside the allow-list", async () => {
    const { gate } = buildStreamGate({ targets: ["beta"] });

    const decision = await gate.authorizeStreamRead({ ...caller, stream: "sessionTabs" });

    expect(decision).toMatchObject({ allowed: false, reason: "target_not_allowed" });
  });

  it("decides an unclassified stream by the caller's tier", async () => {
    const { gate } = buildStreamGate({ lookup: standInLookup({}) });

    const decision = await gate.authorizeStreamRead({ ...caller, stream: "notifications" });

    expect(decision).toMatchObject({ allowed: false, reason: "unclassified" });
  });

  it("takes nothing from the query but its stream and caller", async () => {
    const { gate } = buildStreamGate();
    const query = { ...caller, stream: "sessionTabs", classLimit: "write" } as const;

    const decision = await gate.authorizeStreamRead(query);

    expect(decision.allowed).toBe(true);
  });
});

describe("AuditedPolicyGate.recordStreamRead", () => {
  it("records who read and how many events, with an id", async () => {
    const { gate, audit } = buildStreamGate();
    const auth = { scheme: "bearer", clientId: "client-a", tier: "observe" } as const;
    const reads = [{ target: ALPHA.name, stream: "sessionTabs", eventCount: 2 }] as const;

    await gate.recordStreamRead({ auth, tool: "orca_events_since", origin: "tool", reads });

    expect(audit.events).toMatchObject([
      { kind: "stream_read", auth, tool: "orca_events_since", origin: "tool", reads },
    ]);
  });

  it("refuses the read when the record cannot be written, as a call is refused", async () => {
    const { gate } = buildStreamGate({ audit: new RecordingAuditSink(true) });
    const auth = { scheme: "stdio", clientId: "stdio", tier: "full" } as const;

    const recording = gate.recordStreamRead({
      auth,
      tool: "orca_events_since",
      origin: "tool",
      reads: [],
    });

    await expect(recording).rejects.toBeInstanceOf(AuditUnavailableError);
    await expect(recording).rejects.toThrow(AUDIT_UNAVAILABLE_MESSAGE);
  });

  it("gives clients the audit-unavailable error a call gives", () => {
    expect(new AuditUnavailableError().toClientError()).toEqual({
      code: "internal",
      message: AUDIT_UNAVAILABLE_MESSAGE,
      retryable: false,
    });
  });
});

/** Where product code lives, and the source files that may open a backend subscription. */
const SOURCE_ROOT = new URL("../../", import.meta.url).pathname;
const SUBSCRIBE_CALL = /\.subscribe\s*\??\.?\s*\(|\[\s*["']subscribe["']\s*\]/;
const ALLOWED_SUBSCRIBE_CALLS: ReadonlySet<string> = new Set([
  // The seam itself: the one call of `subscribe` on a backend.
  "policy/engine/policy-gate.ts",
  // The MCP SDK's in-process event bus, not a backend.
  "transport/stdio-change-forwarder.ts",
]);
const OPEN_CALL = /\.openServerSubscription\s*\(/;

/** Every product source file under `src/`, but the backend's own internals and tests. */
function productSources(): string[] {
  return readdirSync(SOURCE_ROOT, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".ts") && !path.endsWith(".test.ts"))
    .filter((path) => !path.startsWith(join("backend", "")))
    .map((path) => relative(SOURCE_ROOT, join(SOURCE_ROOT, path)));
}

describe("the subscription seam's call sites", () => {
  it("leaves the gate as the only caller of subscribe on a backend", () => {
    const callers = productSources().filter((path) =>
      SUBSCRIBE_CALL.test(readFileSync(join(SOURCE_ROOT, path), "utf8")),
    );

    expect(callers.sort()).toEqual([...ALLOWED_SUBSCRIBE_CALLS].sort());
  });

  it("is reached only from the live-event journal, never from a tool or the sandbox", () => {
    const callers = productSources().filter((path) =>
      OPEN_CALL.test(readFileSync(join(SOURCE_ROOT, path), "utf8")),
    );

    expect(callers).toEqual([join("events", "stream-watch.ts")]);
  });
});
