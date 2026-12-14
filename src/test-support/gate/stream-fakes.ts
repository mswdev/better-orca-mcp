/**
 * TEST SUPPORT ONLY: a backend whose subscriptions a test drives by hand, and a recording audit
 * sink, for the policy gate's server-subscription seam and the live-event journal above it.
 */
import type {
  BackendResult,
  BackendRouter,
  BackendSubscription,
  BackendSubscriptionEvent,
  OrcaBackend,
} from "../../backend/backend.js";
import { OrcaBackendError } from "../../backend/errors.js";
import type { BackendRequest } from "../../backend/request.js";
import type { ClassificationLookup } from "../../catalog/classification.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import type { AuditEvent, AuditSink } from "../../policy/audit-event.js";
import { createPolicyConfig } from "../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../policy/engine/policy-gate.js";
import type { Tier } from "../../policy/tier.js";

/** One subscription the fake backend opened. */
export interface FakeStream {
  readonly request: BackendRequest;
  /** Delivers an event to the subscriber, as the backend would. */
  readonly emit: (event: BackendSubscriptionEvent) => void;
  /** True once the subscriber closed it. */
  readonly isClosed: () => boolean;
}

/**
 * A backend and router whose `subscribe` records each request and hands the test the event sink.
 * Every call to Orca (`call` or `subscribe`) is counted, so a test can prove none happened.
 */
export class FakeStreamBackend implements OrcaBackend, BackendRouter {
  readonly kind = "native";
  /** Every subscription opened, in order. */
  readonly streams: FakeStream[] = [];
  /** Every single call made, in order. */
  readonly calls: BackendRequest[] = [];
  /** Methods whose `subscribe` fails, with what it throws. */
  readonly failures = new Map<string, unknown>();

  async route(): Promise<OrcaBackend> {
    return this;
  }

  async call(request: BackendRequest): Promise<BackendResult> {
    this.calls.push(request);
    throw new OrcaBackendError({ code: "not_supported", target: request.target.name });
  }

  async subscribe(
    request: BackendRequest,
    onEvent: (event: BackendSubscriptionEvent) => void,
  ): Promise<BackendSubscription> {
    let isClosed = false;
    this.streams.push({ request, emit: (event) => onEvent(event), isClosed: () => isClosed });
    if (this.failures.has(request.operation.name)) {
      throw this.failures.get(request.operation.name);
    }
    return {
      close: async () => {
        isClosed = true;
      },
    };
  }

  /** How many times Orca was asked for anything. */
  get orcaCallCount(): number {
    return this.streams.length + this.calls.length;
  }

  /**
   * The open subscription to one method on one target.
   *
   * @param target - The target's name.
   * @param method - The method's name.
   * @returns The latest such subscription that is not closed.
   * @throws Error when there is none.
   */
  stream(target: string, method: string): FakeStream {
    const found = [...this.streams]
      .reverse()
      .find(
        (stream) =>
          stream.request.target.name === target &&
          stream.request.operation.name === method &&
          !stream.isClosed(),
      );
    if (found === undefined) {
      throw new Error(`No open subscription to ${method} on ${target}`);
    }
    return found;
  }
}

/** An audit sink that keeps every event, or refuses every one. */
export class RecordingAuditSink implements AuditSink {
  readonly events: AuditEvent[] = [];

  /**
   * @param isBroken - When true, every record fails.
   */
  constructor(public isBroken = false) {}

  async record(event: AuditEvent): Promise<void> {
    if (this.isBroken) {
      throw new Error("audit unavailable");
    }
    this.events.push(event);
  }
}

/** What a gate over the fake backend is built from; every field is optional. */
export interface StreamGateOptions {
  readonly lookup?: ClassificationLookup;
  readonly tier?: Tier;
  readonly targets?: readonly string[];
  readonly deny?: readonly string[];
  readonly backend?: FakeStreamBackend;
  readonly audit?: RecordingAuditSink;
}

/**
 * The real policy gate over a fake backend and a recording audit sink.
 *
 * @param options - The classification (the checked-in one by default), the server tier (`full`),
 *   the target allow-list and deny patterns (none), and the fakes.
 * @returns The gate and its fakes.
 */
export function buildStreamGate(options: StreamGateOptions = {}) {
  const backend = options.backend ?? new FakeStreamBackend();
  const audit = options.audit ?? new RecordingAuditSink();
  const gate = new AuditedPolicyGate({
    lookup: options.lookup ?? getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: options.tier ?? "full",
      ORCA_MCP_TARGETS: options.targets === undefined ? undefined : [...options.targets],
      ORCA_MCP_DENY: options.deny === undefined ? undefined : [...options.deny],
    }),
    router: backend,
    audit,
  });
  return { gate, backend, audit };
}
