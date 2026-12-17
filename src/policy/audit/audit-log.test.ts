import { mkdir, mkdtemp, readFile, rm, stat, truncate } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseOperationAddress } from "../../catalog/operation.js";
import { DATA_FILE_MODE, ensureDataLayout } from "../../config/data-layout.js";
import { parseTargetName } from "../../fleet/target.js";
import { createLogger } from "../../logging.js";
import type {
  AuditDecisionEvent,
  AuditEvent,
  AuditOutcomeEvent,
  AuditPageReadEvent,
  AuditStreamReadEvent,
  AuditSubscriptionEvent,
} from "../audit-event.js";
import {
  AUDIT_FILE_FAILURE_MESSAGE,
  AUDIT_FILE_MAX_BYTES,
  AUDIT_FILE_NAME,
  AUDIT_FILE_REFUSAL_MESSAGE,
  AUDIT_FILES_KEPT,
  AUDIT_LOG_MESSAGE,
  AUDIT_ROTATION_FAILURE_MESSAGE,
  AuditLog,
  type AuditLogger,
  createAuditLog,
  isGatingEvent,
} from "./audit-log.js";
import { rotatedPath } from "./rotating-file.js";

const PERMISSION_BITS = 0o777;
const FAKE_SECRET_PATH = "/path/to/data/audit/audit.log";

/** A logger that keeps every line it is given. */
class RecordingLogger implements AuditLogger {
  readonly infos: { fields: object; message: string }[] = [];
  readonly errors: { fields: object; message: string }[] = [];

  info(fields: object, message: string): void {
    this.infos.push({ fields, message });
  }

  error(fields: object, message: string): void {
    this.errors.push({ fields, message });
  }
}

/** The server's real logger at a given level, writing its lines to an array instead of stderr. */
function capturingServerLogger(level: string): {
  logger: ReturnType<typeof createLogger>;
  lines: string[];
} {
  const lines: string[] = [];
  const logger = createLogger(level, () => ({ write: (line: string) => void lines.push(line) }));
  return { logger, lines };
}

/** A logger whose every call throws, as a broken stderr stream might. */
class BrokenLogger implements AuditLogger {
  info(): void {
    throw new Error("stderr closed");
  }

  error(): void {
    throw new Error("stderr closed");
  }
}

/** An audit file that fails every write with the given error. */
function failingFile(error: unknown) {
  return {
    append: async () => {
      throw error;
    },
    close: async () => undefined,
  };
}

const EVENT: AuditDecisionEvent = {
  kind: "decision",
  time: 0,
  call: {
    callId: "call-1",
    auth: { scheme: "stdio", clientId: "stdio", tier: "full" },
    tool: "orca_worktree_list",
    origin: "tool",
    target: parseTargetName("local"),
    operation: parseOperationAddress("cli:worktree list"),
  },
  decision: { allowed: true, operationClass: "read", confirmedByHuman: false },
  args: { kind: "cli", positionals: [], flags: {} },
};

const DENIAL: AuditDecisionEvent = {
  ...EVENT,
  decision: { allowed: false, reason: "class_limit", message: "Denied." },
};

const OUTCOME: AuditOutcomeEvent = {
  kind: "outcome",
  time: 0,
  call: EVENT.call,
  operationClass: "read",
  outcome: "succeeded",
  durationMs: 1,
};

/** One step of a server subscription. */
function subscriptionStep(phase: AuditSubscriptionEvent["phase"]): AuditSubscriptionEvent {
  return {
    kind: "subscription",
    time: 0,
    subscriptionId: "subscription-1",
    target: parseTargetName("alpha"),
    operation: parseOperationAddress("rpc:notifications.subscribe"),
    phase,
  };
}

const STREAM_READ: AuditStreamReadEvent = {
  kind: "stream_read",
  time: 0,
  readId: "read-1",
  auth: EVENT.call.auth,
  tool: "orca_events_since",
  origin: "tool",
  reads: [],
};

/** A read of a kept answer's next page, with its outcome. */
function pageRead(outcome: AuditPageReadEvent["outcome"]): AuditPageReadEvent {
  return {
    kind: "page_read",
    time: 0,
    readId: "read-2",
    auth: EVENT.call.auth,
    tool: "orca_run_page",
    origin: "tool",
    outcome,
  };
}

/** The records that gate an action: it runs only once the file has them. */
const GATING_EVENTS: readonly [string, AuditEvent][] = [
  ["an allowed call's decision", EVENT],
  ["a subscription's opening", subscriptionStep("opening")],
  ["a read of the journal", STREAM_READ],
  ["a page read that returns a page", pageRead("returned")],
];

/** The records that gate nothing: the action was refused or has already happened. */
const BEST_EFFORT_EVENTS: readonly [string, AuditEvent][] = [
  ["a denial", DENIAL],
  ["a call's outcome", OUTCOME],
  ["a refused subscription", subscriptionStep("refused")],
  ["a subscription that failed to open", subscriptionStep("failed")],
  ["a subscription's end", subscriptionStep("ended")],
  ["a refused page read", pageRead("denied")],
  ["a page read of an unknown cursor", pageRead("unknown_cursor")],
];

/** A filesystem error as Node raises it, with a message that names a path. */
function fileError(code: string): Error {
  return Object.assign(new Error(`${code}: write '${FAKE_SECRET_PATH}'`), { code });
}

describe("isGatingEvent", () => {
  it.each(GATING_EVENTS)("is true for %s", (_label, event) => {
    expect(isGatingEvent(event)).toBe(true);
  });

  it.each(BEST_EFFORT_EVENTS)("is false for %s", (_label, event) => {
    expect(isGatingEvent(event)).toBe(false);
  });
});

describe("AuditLog", () => {
  it("writes each record to the structured logger", async () => {
    const logger = new RecordingLogger();

    await new AuditLog(logger).record(EVENT);

    expect(logger.infos).toEqual([
      {
        fields: { audit: expect.objectContaining({ callId: "call-1", decision: "allowed" }) },
        message: AUDIT_LOG_MESSAGE,
      },
    ]);
  });

  it("writes each record to the file as one JSON line", async () => {
    const lines: string[] = [];
    const file = {
      append: async (text: string) => void lines.push(text),
      close: async () => undefined,
    };

    await new AuditLog(new RecordingLogger(), file).record(EVENT);

    expect(lines).toHaveLength(1);
    expect(lines[0]?.endsWith("\n")).toBe(true);
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({
      event: "decision",
      operation: "cli:worktree list",
    });
  });

  describe.each(["ENOSPC", "EROFS"])("when the file fails with %s", (code) => {
    it.each(GATING_EVENTS)("rejects %s, logged by code and kind only", async (_label, event) => {
      const logger = new RecordingLogger();

      const recording = new AuditLog(logger, failingFile(fileError(code))).record(event);

      await expect(recording).rejects.toThrow(AUDIT_FILE_REFUSAL_MESSAGE);
      expect(logger.infos).toHaveLength(1);
      expect(logger.errors).toEqual([
        {
          fields: { auditFileError: code, auditKind: event.kind },
          message: AUDIT_FILE_REFUSAL_MESSAGE,
        },
      ]);
      expect(JSON.stringify(logger.errors)).not.toContain(FAKE_SECRET_PATH);
    });

    it.each(BEST_EFFORT_EVENTS)("still counts %s as recorded", async (_label, event) => {
      const logger = new RecordingLogger();
      const log = new AuditLog(logger, failingFile(fileError(code)));

      await log.record(event);
      await log.close();

      expect(logger.infos).toHaveLength(1);
      expect(logger.errors).toEqual([
        {
          fields: { auditFileError: code, auditKind: event.kind },
          message: AUDIT_FILE_FAILURE_MESSAGE,
        },
      ]);
      expect(JSON.stringify(logger.errors)).not.toContain(FAKE_SECRET_PATH);
    });
  });

  it.each([
    ["an error without a code", new Error("odd")],
    ["a thrown value that is not an error", "odd"],
  ])("logs %s as unknown", async (_label, thrown) => {
    const logger = new RecordingLogger();
    const log = new AuditLog(logger, failingFile(thrown));

    await log.record(OUTCOME);
    await log.close();

    expect(logger.errors[0]?.fields).toEqual({ auditFileError: "unknown", auditKind: "outcome" });
  });

  it("logs nothing but the record without a file, whatever the record gates", async () => {
    const logger = new RecordingLogger();

    await new AuditLog(logger).record(EVENT);

    expect(logger.infos).toHaveLength(1);
    expect(logger.errors).toEqual([]);
  });

  it("rejects when the record reaches no destination", async () => {
    const lines: string[] = [];
    const file = {
      append: async (text: string) => void lines.push(text),
      close: async () => undefined,
    };

    await expect(new AuditLog(new BrokenLogger(), file).record(EVENT)).rejects.toThrow(
      "stderr closed",
    );
    expect(lines).toEqual([]);
  });
});

/** An audit file whose appends finish only when the test lets them, first first. */
class HeldFile {
  /** Every line appended so far, in order, written or not. */
  readonly lines: string[] = [];
  /** The lines whose append has finished. */
  readonly written: string[] = [];
  private readonly finishes: (() => void)[] = [];

  async append(text: string): Promise<void> {
    this.lines.push(text);
    await new Promise<void>((resolve) => this.finishes.push(resolve));
    this.written.push(text);
  }

  async close(): Promise<void> {}

  /** Lets the oldest held append finish. */
  finishNext(): void {
    this.finishes.shift()?.();
  }
}

/** The `event` field of each JSON line. */
function eventsOf(lines: readonly string[]): string[] {
  return lines.map((line) => (JSON.parse(line) as { event: string }).event);
}

/** True once the promise has settled, checked after pending callbacks have run. */
async function hasSettled(promise: Promise<unknown>): Promise<boolean> {
  let settled = false;
  void promise.then(() => {
    settled = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  return settled;
}

describe("AuditLog with a file that is slow to write", () => {
  it("resolves a call's outcome once it is queued, before the file has it", async () => {
    const file = new HeldFile();
    const log = new AuditLog(new RecordingLogger(), file);

    const recording = log.record(OUTCOME);

    expect(await hasSettled(recording)).toBe(true);
    expect(file.written).toEqual([]);
  });

  it("resolves a decision only once the file has it", async () => {
    const file = new HeldFile();
    const log = new AuditLog(new RecordingLogger(), file);

    const recording = log.record(EVENT);

    expect(await hasSettled(recording)).toBe(false);
    file.finishNext();
    expect(await hasSettled(recording)).toBe(true);
  });

  it("appends the lines in the order they were recorded", async () => {
    const file = new HeldFile();
    const log = new AuditLog(new RecordingLogger(), file);

    void log.record(EVENT);
    void log.record(OUTCOME);
    void log.record(DENIAL);

    expect(eventsOf(file.lines)).toEqual(["decision", "outcome", "decision"]);
  });

  it("writes every queued outcome before it closes", async () => {
    const file = new HeldFile();
    const log = new AuditLog(new RecordingLogger(), file);
    await log.record(OUTCOME);
    await log.record(OUTCOME);

    const closing = log.close();

    expect(await hasSettled(closing)).toBe(false);
    file.finishNext();
    file.finishNext();
    await closing;
    expect(file.written).toHaveLength(2);
  });
});

describe("AuditLog.close", () => {
  it("waits for the file's writes in flight", async () => {
    const events: string[] = [];
    const file = {
      append: async () => undefined,
      close: async () => void events.push("file closed"),
    };

    await new AuditLog(new RecordingLogger(), file).close();

    expect(events).toEqual(["file closed"]);
  });

  it("resolves at once without a file", async () => {
    await expect(new AuditLog(new RecordingLogger()).close()).resolves.toBeUndefined();
  });
});

describe("createAuditLog", () => {
  let dataDirectory: string;

  beforeEach(async () => {
    dataDirectory = await mkdtemp(join(tmpdir(), "audit-log-"));
  });

  afterEach(async () => {
    await rm(dataDirectory, { recursive: true, force: true });
  });

  it("writes to audit.log in the data layout's audit directory, mode 0600", async () => {
    const dataLayout = await ensureDataLayout(dataDirectory);
    const auditLog = createAuditLog({ logger: capturingServerLogger("info").logger, dataLayout });

    await auditLog.record(EVENT);

    const path = join(dataLayout.audit, AUDIT_FILE_NAME);
    expect(JSON.parse(await readFile(path, "utf8"))).toMatchObject({ callId: "call-1" });
    expect((await stat(path)).mode & PERMISSION_BITS).toBe(DATA_FILE_MODE);
  });

  it("writes to the structured logger only without a data layout", async () => {
    const { logger, lines } = capturingServerLogger("info");

    await createAuditLog({ logger }).record(EVENT);

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({
      msg: AUDIT_LOG_MESSAGE,
      audit: { callId: "call-1", decision: "allowed" },
    });
  });

  it.each(["warn", "error", "silent"])(
    "still writes audit lines when LOG_LEVEL is %s",
    async (level) => {
      const { logger, lines } = capturingServerLogger(level);

      await createAuditLog({ logger }).record(EVENT);

      expect(lines.map((line) => JSON.parse(line).msg)).toEqual([AUDIT_LOG_MESSAGE]);
    },
  );

  it("keeps writing past the size limit when a rotation fails, and logs its code", async () => {
    const dataLayout = await ensureDataLayout(dataDirectory);
    const path = join(dataLayout.audit, AUDIT_FILE_NAME);
    const { logger, lines } = capturingServerLogger("info");
    const auditLog = createAuditLog({ logger, dataLayout });
    await auditLog.record(EVENT);
    await truncate(path, AUDIT_FILE_MAX_BYTES);
    // Every slot is taken by a directory, which removing the oldest cannot delete.
    for (let index = 1; index <= AUDIT_FILES_KEPT; index += 1) {
      await mkdir(rotatedPath(path, index));
    }

    await auditLog.record(EVENT);

    expect((await stat(path)).size).toBeGreaterThan(AUDIT_FILE_MAX_BYTES);
    const failures = lines.map((line) => JSON.parse(line)).filter((line) => line.level >= 50);
    expect(failures).toMatchObject([
      { msg: AUDIT_ROTATION_FAILURE_MESSAGE, auditFileError: expect.any(String) },
    ]);
    expect(JSON.stringify(failures)).not.toContain(dataDirectory);
  });

  it("leaves the server logger's own level alone", async () => {
    const { logger } = capturingServerLogger("warn");

    createAuditLog({ logger });

    expect(logger.level).toBe("warn");
  });
});
