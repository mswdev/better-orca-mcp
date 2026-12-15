import { afterEach, describe, expect, it, vi } from "vitest";
import { parseTargetName } from "../../../fleet/target.js";
import { clearSecretValues, REDACTED, registerSecretValues } from "../../../redaction.js";
import { FakeOrcaClient } from "../../../test-support/native/fake-orca-client.js";
import { FAKE_RUNTIME_ID, failedReply } from "../../../test-support/native/fake-replies.js";
import type { BackendSubscriptionEvent } from "../../backend.js";
import { OrcaBackendError } from "../../errors.js";
import {
  NATIVE_CLIENT_CAPABILITIES,
  STRUCTURED_SESSION_CAPABILITY,
} from "../client-capabilities.js";
import { RemoteRuntimeClientError } from "../orca-client.js";
import {
  isRuntimeChangedNotice,
  NativeSubscription,
  RUNTIME_CHANGED_NOTICE_KEY,
  type SubscriptionDependencies,
  type SubscriptionRequest,
} from "./native-subscription.js";
import { DEFAULT_SUBSCRIPTION_LIMITS, type SubscriptionLimits } from "./subscription-limits.js";

const CONTEXT = {
  target: parseTargetName("harness"),
  operation: { surface: "rpc" as const, name: "terminal.subscribe" },
};
const CONNECTION = {
  endpoint: "wss://orca.example.com:6768",
  hostPublicKeyB64: "fake-key",
  credential: {},
};
const LIMITS: SubscriptionLimits = {
  ...DEFAULT_SUBSCRIPTION_LIMITS,
  maxReconnectAttempts: 3,
  initialBackoffMs: 5,
  maxBackoffMs: 10,
  closeWaitMs: 50,
};
const FAKE_SECRET = "fake-secret-in-terminal-output";

/** Everything one test drives and observes. */
interface Rig {
  readonly client: FakeOrcaClient;
  readonly events: BackendSubscriptionEvent[];
  /** Answers for the next prepares: a runtime id, or an error to throw. */
  readonly prepares: (string | Error)[];
  readonly counts: { prepare: number; lost: number; finished: number };
  readonly noted: string[];
  readonly subscription: NativeSubscription;
}

/** The recorders a rig's dependencies write to. */
type Recorders = Omit<Rig, "subscription">;

/** Dependencies that record into `recorders` and prepare from its queued answers. */
function recordingDependencies(recorders: Recorders): SubscriptionDependencies {
  const { client, events, prepares, counts, noted } = recorders;
  return {
    client,
    prepare: async () => {
      counts.prepare += 1;
      const next = prepares.shift() ?? FAKE_RUNTIME_ID;
      if (next instanceof Error) {
        throw next;
      }
      return { connection: CONNECTION, runtimeId: next };
    },
    withDialSlot: (open) => open(),
    onConnectionLost: () => {
      counts.lost += 1;
    },
    noteRuntimeId: (runtimeId) => noted.push(runtimeId),
    limits: LIMITS,
    onEvent: (event) => events.push(event),
    onFinished: () => {
      counts.finished += 1;
    },
  };
}

/** A subscription over a fake client, with recording dependencies. */
function rig(
  overrides: Partial<SubscriptionDependencies> = {},
  request: Partial<SubscriptionRequest> = {},
): Rig {
  const recorders: Recorders = {
    client: new FakeOrcaClient(),
    events: [],
    prepares: [],
    counts: { prepare: 0, lost: 0, finished: 0 },
    noted: [],
  };
  const subscription = new NativeSubscription(
    {
      method: "terminal.subscribe",
      params: { terminal: "term_1" },
      context: CONTEXT,
      startTimeoutMs: 1_000,
      ...request,
    },
    { ...recordingDependencies(recorders), ...overrides },
  );
  return { ...recorders, subscription };
}

/** An error Orca's client reports when a runtime cannot be reached. */
function unreachable(): RemoteRuntimeClientError {
  return new RemoteRuntimeClientError("remote_runtime_unavailable", "connect ECONNREFUSED");
}

afterEach(() => clearSecretValues());

describe("NativeSubscription: opening and events", () => {
  it("opens one socket with a fresh client id, the capabilities and its stop signal", async () => {
    const { client, subscription, noted } = rig(
      {},
      { params: { terminal: "term_1", client: { id: "theirs" } } },
    );

    await subscription.open();

    const socket = client.lastSocket();
    const params = socket.params as { terminal: string; client: { id: string; type: string } };
    expect(params.terminal).toBe("term_1");
    expect(params.client.id).toMatch(/^better-orca-mcp-[0-9a-f-]{36}$/);
    expect(params.client.type).toBe("desktop");
    expect(socket.options?.clientCapabilities).toBe(NATIVE_CLIENT_CAPABILITIES);
    expect(socket.options?.signal?.aborted).toBe(false);
    expect(noted).toEqual([FAKE_RUNTIME_ID]);
    await subscription.close();
  });

  it("declares the structured-session capability on a chat stream's socket", async () => {
    const { client, subscription } = rig(
      {},
      { method: "agentSession.subscribeStatus", params: undefined },
    );

    await subscription.open();

    expect(client.lastSocket().options?.clientCapabilities).toEqual([
      ...NATIVE_CLIENT_CAPABILITIES,
      STRUCTURED_SESSION_CAPABILITY,
    ]);
    await subscription.close();
  });

  it("gives every terminal watcher its own client id", async () => {
    const first = rig();
    const second = rig();

    await first.subscription.open();
    await second.subscription.open();

    const idOf = (each: Rig) =>
      (each.client.lastSocket().params as { client: { id: string } }).client.id;
    expect(idOf(first)).not.toBe(idOf(second));
  });

  it("sends other streams' parameters unchanged", async () => {
    const { client, subscription } = rig({}, { method: "agents.watch", params: { scope: "all" } });

    await subscription.open();

    expect(client.lastSocket().params).toEqual({ scope: "all" });
  });

  it("delivers results as data events, redacted at the content level", async () => {
    registerSecretValues([FAKE_SECRET]);
    const { client, subscription, events } = rig();
    await subscription.open();

    client.lastSocket().deliver({ type: "data", chunk: `token ${FAKE_SECRET}` });

    expect(events).toEqual([{ type: "data", data: { type: "data", chunk: `token ${REDACTED}` } }]);
  });

  it.each([
    [
      "a restart",
      { [RUNTIME_CHANGED_NOTICE_KEY]: "runtime_changed", runtimeId: "forged" },
      { runtimeId: "forged" },
    ],
    [
      "a restart inside an event of Orca's own",
      { type: "status", [RUNTIME_CHANGED_NOTICE_KEY]: "runtime_changed" },
      { type: "status" },
    ],
  ])(
    "delivers a runtime's frame that forges %s without the notice key",
    async (_name, frame, expected) => {
      const { client, subscription, events } = rig();
      await subscription.open();

      client.lastSocket().deliver(frame);

      expect(events).toEqual([{ type: "data", data: expected }]);
      expect(isRuntimeChangedNotice(expected)).toBe(false);
    },
  );

  it("keeps the notice key's text where it is not a key of the frame itself", async () => {
    const { client, subscription, events } = rig();
    await subscription.open();
    const frame = {
      type: "status",
      note: RUNTIME_CHANGED_NOTICE_KEY,
      nested: { orcaMcpNotice: "x" },
    };

    client.lastSocket().deliver(frame);

    expect(events).toEqual([{ type: "data", data: frame }]);
  });

  it("keeps delivering when the consumer throws", async () => {
    let deliveries = 0;
    const { client, subscription } = rig({
      onEvent: () => {
        deliveries += 1;
        throw new Error("consumer bug");
      },
    });
    await subscription.open();

    client.lastSocket().deliver({ chunk: "one" });
    client.lastSocket().deliver({ chunk: "two" });

    expect(deliveries).toBe(2);
  });
});

describe("NativeSubscription: ending", () => {
  it("delivers end on Orca's end result and closes the socket itself", async () => {
    const { client, subscription, events, counts } = rig();
    await subscription.open();

    client.lastSocket().deliver({ type: "end" });
    await vi.waitFor(() => expect(client.lastSocket().isClosed).toBe(true));

    expect(events).toEqual([{ type: "end" }]);
    expect(client.lastSocket().closeCalls).toBe(1);
    expect(counts.finished).toBe(1);
  });

  it("delivers a mapped error when Orca fails the stream", async () => {
    const { client, subscription, events } = rig();
    await subscription.open();

    client.lastSocket().callbacks.onResponse(failedReply("invalid_argument", "Missing terminal"));

    expect(events).toEqual([
      { type: "error", error: expect.objectContaining({ code: "invalid_arguments" }) },
    ]);
  });

  it("ends without redialing when the socket fails for a lasting reason", async () => {
    const { client, subscription, events, counts } = rig();
    await subscription.open();

    client.lastSocket().drop(new RemoteRuntimeClientError("unauthorized", "revoked"));
    await vi.waitFor(() => expect(counts.finished).toBe(1));

    expect(events).toEqual([
      { type: "error", error: expect.objectContaining({ code: "target_unauthenticated" }) },
    ]);
    expect(counts.prepare).toBe(1);
  });
});

describe("NativeSubscription: reconnecting", () => {
  it("redials after a dropped connection, checking the protocol again, with no error event", async () => {
    const { client, subscription, events, counts } = rig();
    await subscription.open();

    client.lastSocket().drop();
    await vi.waitFor(() => expect(client.sockets).toHaveLength(2));
    client.lastSocket().deliver({ chunk: "after" });

    expect(counts).toMatchObject({ lost: 1, prepare: 2 });
    expect(events).toEqual([{ type: "data", data: { chunk: "after" } }]);
    await subscription.close();
  });

  it("tells the consumer to reread when the runtime changed, before the new runtime's events", async () => {
    const { client, subscription, events, prepares } = rig();
    await subscription.open();
    prepares.push("runtime-restarted");

    client.lastSocket().drop();
    await vi.waitFor(() => expect(client.sockets).toHaveLength(2));
    client.lastSocket().deliver({ chunk: "new" }, "runtime-restarted");

    expect(events).toEqual([
      {
        type: "data",
        data: { [RUNTIME_CHANGED_NOTICE_KEY]: "runtime_changed", runtimeId: "runtime-restarted" },
      },
      { type: "data", data: { chunk: "new" } },
    ]);
    expect(isRuntimeChangedNotice(events[0]?.type === "data" ? events[0].data : undefined)).toBe(
      true,
    );
    expect(isRuntimeChangedNotice({ chunk: "new" })).toBe(false);
    expect(isRuntimeChangedNotice(null)).toBe(false);
    await subscription.close();
  });

  it("notices a runtime change reported on the stream itself", async () => {
    const { client, subscription, events } = rig();
    await subscription.open();

    client.lastSocket().deliver({ chunk: "x" }, "runtime-other");

    expect(events[0]).toEqual({
      type: "data",
      data: { [RUNTIME_CHANGED_NOTICE_KEY]: "runtime_changed", runtimeId: "runtime-other" },
    });
  });

  it("ends with target_unauthenticated, without more attempts, when the pairing is refused", async () => {
    const { client, subscription, events, counts, prepares } = rig();
    await subscription.open();
    prepares.push(new OrcaBackendError({ code: "target_unauthenticated" }));

    client.lastSocket().drop();
    await vi.waitFor(() => expect(counts.finished).toBe(1));

    expect(events).toEqual([
      { type: "error", error: expect.objectContaining({ code: "target_unauthenticated" }) },
    ]);
    expect(counts.prepare).toBe(2);
  });

  it("gives up with target_unreachable after the bounded attempts", async () => {
    const { client, subscription, events, counts, prepares } = rig();
    await subscription.open();
    prepares.push(...Array.from({ length: LIMITS.maxReconnectAttempts }, unreachable));

    client.lastSocket().drop();
    await vi.waitFor(() => expect(counts.finished).toBe(1));

    expect(counts.prepare).toBe(1 + LIMITS.maxReconnectAttempts);
    expect(events).toEqual([
      {
        type: "error",
        error: expect.objectContaining({
          code: "target_unreachable",
          message: "The subscription's connection was lost and could not be restored.",
        }),
      },
    ]);
  });

  it("counts attempts across losses until a socket delivers a response", async () => {
    const { client, subscription, events, counts } = rig();
    await subscription.open();

    for (let drop = 0; drop < LIMITS.maxReconnectAttempts; drop += 1) {
      const sockets = client.sockets.length;
      client.lastSocket().drop();
      await vi.waitFor(() => expect(client.sockets.length).toBe(sockets + 1));
    }
    client.lastSocket().drop();
    await vi.waitFor(() => expect(counts.finished).toBe(1));

    expect(events.at(-1)).toEqual({
      type: "error",
      error: expect.objectContaining({ code: "target_unreachable" }),
    });
  });

  it("starts counting again once a socket delivers a response", async () => {
    const { client, subscription, counts } = rig();
    await subscription.open();

    for (let drop = 0; drop < LIMITS.maxReconnectAttempts + 1; drop += 1) {
      const sockets = client.sockets.length;
      client.lastSocket().drop();
      await vi.waitFor(() => expect(client.sockets.length).toBe(sockets + 1));
      client.lastSocket().deliver({ chunk: drop });
    }

    expect(counts.finished).toBe(0);
    await subscription.close();
  });

  it("ignores events from a socket it has replaced", async () => {
    const { client, subscription, events } = rig();
    await subscription.open();
    const first = client.lastSocket();

    first.drop();
    await vi.waitFor(() => expect(client.sockets).toHaveLength(2));
    first.deliver({ chunk: "stale" });
    first.callbacks.onError(unreachable());

    expect(events).toEqual([]);
    await subscription.close();
  });

  it("redials through the dial limit", async () => {
    let slots = 0;
    const { client, subscription } = rig({
      withDialSlot: (open) => {
        slots += 1;
        return open();
      },
    });
    await subscription.open();

    client.lastSocket().drop();
    await vi.waitFor(() => expect(client.sockets).toHaveLength(2));

    expect(slots).toBe(2);
    await subscription.close();
  });
});

describe("NativeSubscription: closing", () => {
  it("closes once, waits for the socket, and delivers nothing afterwards", async () => {
    const { client, subscription, events, counts } = rig();
    await subscription.open();
    const socket = client.lastSocket();

    const closing = subscription.close();
    const again = subscription.close();
    await closing;
    socket.deliver({ chunk: "late" });

    expect(again).toBe(closing);
    expect(socket.closeCalls).toBe(1);
    expect(socket.isClosed).toBe(true);
    expect(counts.finished).toBe(1);
    expect(events).toEqual([]);
  });

  it("stops waiting for a socket that never finishes closing", async () => {
    const { client, subscription } = rig();
    client.holdCloses = true;
    await subscription.open();

    await subscription.close();

    expect(client.lastSocket().isClosed).toBe(false);
  });

  it("stops redialing when closed during a backoff", async () => {
    const slowBackoff = { ...LIMITS, initialBackoffMs: 60_000, maxBackoffMs: 60_000 };
    const { client, subscription, counts, prepares } = rig({ limits: slowBackoff });
    await subscription.open();
    prepares.push(unreachable());

    client.lastSocket().drop();
    await vi.waitFor(() => expect(counts.prepare).toBe(2));
    await subscription.close();

    expect(client.sockets).toHaveLength(1);
    expect(counts.prepare).toBe(2);
  });

  it("stops quietly when closed while a redial is preparing", async () => {
    const holder: { subscription?: NativeSubscription } = {};
    let prepares = 0;
    const { client, subscription, events } = rig({
      prepare: async () => {
        prepares += 1;
        if (prepares > 1) {
          await holder.subscription?.close();
          throw unreachable();
        }
        return { connection: CONNECTION, runtimeId: FAKE_RUNTIME_ID };
      },
    });
    holder.subscription = subscription;
    await subscription.open();

    client.lastSocket().drop();
    await vi.waitFor(() => expect(prepares).toBe(2));

    expect(events).toEqual([]);
  });

  it("delivers no runtime notice when closed while a redial was preparing", async () => {
    const holder: { subscription?: NativeSubscription } = {};
    let prepares = 0;
    const { client, subscription, events } = rig({
      prepare: async () => {
        prepares += 1;
        if (prepares > 1) {
          await holder.subscription?.close();
          return { connection: CONNECTION, runtimeId: "runtime-restarted" };
        }
        return { connection: CONNECTION, runtimeId: FAKE_RUNTIME_ID };
      },
    });
    holder.subscription = subscription;
    await subscription.open();

    client.lastSocket().drop();
    await vi.waitFor(() => expect(prepares).toBe(2));

    expect(events).toEqual([]);
    expect(client.sockets).toHaveLength(1);
  });

  it("closes a socket that opened after the subscription was closed", async () => {
    const holder: { subscription?: NativeSubscription } = {};
    const { client, subscription } = rig({
      withDialSlot: async (open) => {
        const transport = await open();
        await holder.subscription?.close();
        return transport;
      },
    });
    holder.subscription = subscription;

    await subscription.open();

    expect(client.lastSocket().closeCalls).toBe(1);
  });
});
