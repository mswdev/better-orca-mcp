import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseOperationAddress } from "../../catalog/operation.js";
import { DATA_FILE_MODE, ensureDataLayout } from "../../config/data-layout.js";
import { parseTargetName } from "../../fleet/target.js";
import { createLogger } from "../../logging.js";
import type { AuditDecisionEvent } from "../audit-event.js";
import {
  AUDIT_FILE_FAILURE_MESSAGE,
  AUDIT_FILE_NAME,
  AUDIT_LOG_MESSAGE,
  AuditLog,
  type AuditLogger,
  createAuditLog,
} from "./audit-log.js";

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

  it("logs a file failure by its code only, and still counts the record as recorded", async () => {
    const logger = new RecordingLogger();
    const error = Object.assign(new Error(`ENOSPC: no space left, write '${FAKE_SECRET_PATH}'`), {
      code: "ENOSPC",
    });

    await new AuditLog(logger, failingFile(error)).record(EVENT);

    expect(logger.infos).toHaveLength(1);
    expect(logger.errors).toEqual([
      { fields: { auditFileError: "ENOSPC" }, message: AUDIT_FILE_FAILURE_MESSAGE },
    ]);
    expect(JSON.stringify(logger.errors)).not.toContain(FAKE_SECRET_PATH);
  });

  it.each([
    ["an error without a code", new Error("odd")],
    ["a thrown value that is not an error", "odd"],
  ])("logs %s as unknown", async (_label, thrown) => {
    const logger = new RecordingLogger();

    await new AuditLog(logger, failingFile(thrown)).record(EVENT);

    expect(logger.errors[0]?.fields).toEqual({ auditFileError: "unknown" });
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

  it("leaves the server logger's own level alone", async () => {
    const { logger } = capturingServerLogger("warn");

    createAuditLog({ logger });

    expect(logger.level).toBe("warn");
  });
});
