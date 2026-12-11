import { join } from "node:path";
import type { DataLayout } from "../../config/data-layout.js";
import type { AuditEvent, AuditSink } from "../audit-event.js";
import { type AuditRecord, buildAuditRecord } from "./audit-record.js";
import { RotatingFile } from "./rotating-file.js";

/** Name of the active audit file in the data layout's `audit/` directory. */
export const AUDIT_FILE_NAME = "audit.log";
const BYTES_PER_MEBIBYTE = 1024 * 1024;
/** The active audit file rotates before it passes this size. */
export const AUDIT_FILE_MAX_BYTES = 10 * BYTES_PER_MEBIBYTE;
/** Rotated audit files kept besides the active one. */
export const AUDIT_FILES_KEPT = 5;
/** The log message of every audit line on the structured logger. */
export const AUDIT_LOG_MESSAGE = "audit";
/** The log message when the audit file could not take a record. */
export const AUDIT_FILE_FAILURE_MESSAGE =
  "The audit file could not be written; this record is in the structured log only";

/** The level of every audit line on the structured logger. */
export const AUDIT_LOG_LEVEL = "info";

/** The part of the structured logger the audit log writes to. A pino logger fits it. */
export interface AuditLogger {
  /**
   * Writes one line at `info`.
   *
   * @param fields - The line's structured fields.
   * @param message - The line's message.
   */
  info(fields: object, message: string): void;
  /**
   * Writes one line at `error`.
   *
   * @param fields - The line's structured fields.
   * @param message - The line's message.
   */
  error(fields: object, message: string): void;
}

/** The server's structured logger, which can make a child logger at its own level. A pino logger fits it. */
export interface AuditLoggerParent {
  /**
   * Makes a child logger that writes to the same destination.
   *
   * @param bindings - Fields added to every line; none for the audit log.
   * @param options - The child's own level, independent of the parent's.
   * @returns The child logger.
   */
  child(bindings: object, options: { level: string }): AuditLogger;
}

/** Appends text to the audit file. */
export interface AuditFileWriter {
  /**
   * Appends text.
   *
   * @param text - One audit line, ending in a newline.
   * @returns Resolves once the text is written.
   * @throws Error when the text could not be written.
   */
  append(text: string): Promise<void>;

  /**
   * Finishes every append already started.
   *
   * @returns Resolves once no append is in flight.
   */
  close(): Promise<void>;
}

/**
 * The audit log: one JSON record per decision and per finished call, written to the structured
 * logger (stderr; never stdout, which carries the MCP stdio transport) and, when a data directory
 * is configured, to a rotating file in its `audit/` directory.
 *
 * Failure policy: the structured log is the record of last resort. A record that reaches it
 * counts as recorded even when the file write fails; that failure is logged and the server keeps
 * going, so a full disk cannot take fleet control down with it. A record that cannot be built or
 * reach the structured log makes `record` reject, and the gate then refuses to run the call.
 */
export class AuditLog implements AuditSink {
  /**
   * @param logger - The structured logger.
   * @param file - The audit file, when a data directory is configured.
   */
  constructor(
    private readonly logger: AuditLogger,
    private readonly file?: AuditFileWriter,
  ) {}

  /**
   * Records one event.
   *
   * @param event - The event, with raw arguments; they are redacted and bounded here.
   * @returns Resolves once the record is in the structured log, whether or not the file took it.
   * @throws Error when the record could not be built or logged.
   */
  async record(event: AuditEvent): Promise<void> {
    const record = buildAuditRecord(event);
    this.logger.info({ audit: record }, AUDIT_LOG_MESSAGE);
    await this.appendToFile(record);
  }

  /**
   * Closes the audit log at shutdown: waits for every file write already started. Records that
   * arrive later still reach the structured log and the file.
   *
   * @returns Resolves once the file has no write in flight.
   */
  async close(): Promise<void> {
    await this.file?.close();
  }

  /** Writes a record to the file, logging instead of failing when the file cannot take it. */
  private async appendToFile(record: AuditRecord): Promise<void> {
    if (this.file === undefined) {
      return;
    }
    try {
      await this.file.append(`${JSON.stringify(record)}\n`);
    } catch (error) {
      this.logger.error({ auditFileError: errorCodeOf(error) }, AUDIT_FILE_FAILURE_MESSAGE);
    }
  }
}

/** What the audit log is built from. */
export interface AuditLogOptions {
  /** The server's structured logger (`createLogger`). */
  readonly logger: AuditLoggerParent;
  /** The data layout; without one, records go to the structured logger only. */
  readonly dataLayout?: DataLayout;
}

/**
 * Builds the server's audit log.
 *
 * Audit lines go to a child of the server's logger fixed at {@link AUDIT_LOG_LEVEL}, so turning
 * `LOG_LEVEL` down (even to `silent`) never switches the audit record off. Otherwise a record
 * dropped by the level filter would count as recorded and the call would run unaudited.
 *
 * @param options - The logger and, optionally, the data layout whose `audit/` directory holds
 *   the rotating file (`audit.log`, then `audit.log.1` to `audit.log.5`, 10 MiB each, mode 0600).
 * @returns The audit log, ready to pass to the policy gate.
 */
export function createAuditLog(options: AuditLogOptions): AuditLog {
  const file =
    options.dataLayout === undefined
      ? undefined
      : new RotatingFile({
          path: join(options.dataLayout.audit, AUDIT_FILE_NAME),
          maxBytes: AUDIT_FILE_MAX_BYTES,
          keptFiles: AUDIT_FILES_KEPT,
        });
  return new AuditLog(options.logger.child({}, { level: AUDIT_LOG_LEVEL }), file);
}

/** The filesystem error code, never the message (it names paths). */
function errorCodeOf(error: unknown): string {
  const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;
  return typeof code === "string" ? code : "unknown";
}
