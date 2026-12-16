/**
 * TEST SUPPORT ONLY: a backend whose subscriptions a test drives by hand, and a recording audit
 * sink, for the policy gate's server-subscription seam and the live-event journal above it.
 */

import { pino } from "pino";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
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
import {
  createClassificationLookup,
  getClassificationLookup,
} from "../../catalog/classification-lookup.js";
import { EventJournal } from "../../events/event-journal.js";
import type { JournalSettings, StreamCaller } from "../../events/journal-types.js";
import type { AuditEvent, AuditSink } from "../../policy/audit-event.js";
import { createPolicyConfig } from "../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../policy/engine/policy-gate.js";
import { type PolicyGate, SERVER_STREAM_NAMES, SERVER_STREAMS } from "../../policy/gate.js";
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
  /** Methods whose `subscribe` delivers these events before it resolves, as a fast stream may. */
  readonly earlyEvents = new Map<string, readonly BackendSubscriptionEvent[]>();
  /** When true, closing a subscription rejects (after marking it closed). */
  isCloseBroken = false;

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
    for (const event of this.earlyEvents.get(request.operation.name) ?? []) {
      onEvent(event);
    }
    return {
      close: async () => {
        isClosed = true;
        if (this.isCloseBroken) {
          throw new Error("close failed");
        }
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
    turns: new AnswerTurns(),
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

/** Journal settings small enough to test their bounds. */
export const TEST_JOURNAL_SETTINGS: JournalSettings = {
  maxTargets: 4,
  maxEventsPerTarget: 100,
  maxBytesPerTarget: 1_000_000,
  maxEventBytes: 16_384,
  retryIntervalMs: 60_000,
};

/** A reader at the observe tier over HTTP, reading for `orca_events_since`. */
export const OBSERVER: StreamCaller = {
  auth: { scheme: "bearer", clientId: "client-a", tier: "observe" },
  mode: "http",
  tool: "orca_events_since",
  origin: "tool",
};

/** What a journal over the fake backend is built from. */
export interface JournalWorldOptions extends StreamGateOptions {
  readonly settings?: Partial<JournalSettings>;
  readonly epoch?: string;
  /** Wraps the real gate, to stand in for a caller-specific policy. */
  readonly wrapGate?: (gate: PolicyGate) => PolicyGate;
}

/**
 * A live-event journal over the real policy gate, a fake backend, a recording audit sink, a log
 * kept in memory and a clock the test moves.
 *
 * @param options - The gate's options, the journal's settings (small ones by default) and an epoch.
 * @returns The journal, its fakes, the log lines and the clock.
 */
export function buildJournalWorld(options: JournalWorldOptions = {}) {
  const built = buildStreamGate(options);
  const lines: string[] = [];
  const logger = pino({ level: "info" }, { write: (line: string) => lines.push(line) });
  let now = 1_800_000_000_000;
  const journal = new EventJournal({
    gate: options.wrapGate === undefined ? built.gate : options.wrapGate(built.gate),
    mode: "http",
    settings: { ...TEST_JOURNAL_SETTINGS, ...options.settings },
    logger,
    clock: () => now,
    ...(options.epoch === undefined ? {} : { epoch: options.epoch }),
  });
  const advance = (milliseconds: number) => {
    now += milliseconds;
  };
  return { ...built, journal, lines, advance };
}

/** A classification with every stream of the fixed table classed `read`, as once all rows merge. */
export function everyStreamReadLookup(): ClassificationLookup {
  return createClassificationLookup(
    SERVER_STREAM_NAMES.map((stream) => ({
      operation: `rpc:${SERVER_STREAMS[stream].operation.name}`,
      operationClass: "read" as const,
      reason: "A stand-in row for tests.",
      source: "test",
    })),
  );
}

/** The streaming methods of the fixed table, by stream. */
export const STREAM_METHODS = {
  agentStatus: SERVER_STREAMS.agentStatus.operation.name,
  sessionTabs: SERVER_STREAMS.sessionTabs.operation.name,
  notifications: SERVER_STREAMS.notifications.operation.name,
} as const;
