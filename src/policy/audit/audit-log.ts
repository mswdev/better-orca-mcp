import { join } from "node:path";
import type { DataLayout } from "../../config/data-layout.js";
import type { AuditEvent, AuditSink } from "../audit-event.js";
import { buildAuditRecord } from "./audit-record.js";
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
/** The log message when the audit file could not take a record that gates nothing. */
export const AUDIT_FILE_FAILURE_MESSAGE =
  "The audit file could not be written; this record is in the structured log only";
/**
 * The log message, and the error `record` rejects with, when the audit file could not take a
 * record that something waits on: what it gates (a call, a subscription, a read) does not happen.
 */
export const AUDIT_FILE_REFUSAL_MESSAGE =
  "The audit file could not take a record that gates an action; the action is refused";
/** The log message when the audit file could not be rotated; records still reach it. */
export const AUDIT_ROTATION_FAILURE_MESSAGE =
  "The audit file could not be rotated; records are appended past its size limit";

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
 * True for a record that gates an action, which runs only once the record is written: an allowed
 * call's decision, a server subscription's `opening`, a read of the journal, and a page read that
 * returns a page. A denial, a page read that returns none, a subscription's other steps and a
 * call's outcome gate nothing: the action was refused or has already happened.
 *
 * @param event - Any audit event.
 * @returns Whether the action waits on this record.
 */
export function isGatingEvent(event: AuditEvent): boolean {
  switch (event.kind) {
    case "decision":
      return event.decision.allowed;
    case "subscription":
      return event.phase === "opening";
    case "stream_read":
      return true;
    case "page_read":
      return event.outcome === "returned";
    case "outcome":
      return false;
  }
}

/**
 * The audit log: one JSON record per decision and per finished call, written to the structured
 * logger (stderr; never stdout, which carries the MCP stdio transport) and, when a data directory
 * is configured, to a rotating file in its `audit/` directory.
 *
 * Failure policy:
 * - A record that cannot be built or reach the structured log makes `record` reject.
 * - With a file, a record that gates an action ({@link isGatingEvent}) must reach the file too:
 *   when the file cannot take it, `record` rejects and the gate refuses the call, the
 *   subscription or the read. The record is then in the structured log only, followed by an
 *   error line with the file error's code.
 * - Any other record (a denial, an outcome, a subscription's later steps) counts as recorded once
 *   it is in the structured log; a file failure is logged by its code and the server keeps going,
 *   because the action was refused or has already run.
 * - Without a file, the structured log is the only copy.
 *
 * When `record` resolves:
 * - A call's outcome is queued for the file and `record` resolves at once: the call has already
 *   run, and its result does not wait for the disk. Lines reach the file in the order `record`
 *   was called, so an outcome is written after the decision before it and before the next
 *   decision. If the process dies before the queue is written, a queued outcome can be missing.
 * - Every other record resolves once it is in the file, as before: an allowed call's decision is
 *   on disk before the call runs.
 * - The queue stays small: each line is bounded (`buildAuditRecord`), a call queues one outcome
 *   when it ends, and no call runs before its own decision is written, after every outcome queued
 *   before it. So the queue holds at most one outcome for each call that ran at the same time.
 * - {@link AuditLog.close} writes every queued outcome.
 */
export class AuditLog implements AuditSink {
  /** The queued outcome lines: settles once each is written, or its failure logged. */
  private queuedOutcomes: Promise<void> = Promise.resolve();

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
   * @returns Resolves once the record is in the structured log and, for an outcome, queued for
   *   the file; for any other record, once it is in the file too.
   * @throws Error when the record could not be built or logged, or when it gates an action and
   *   the file could not take it ({@link AUDIT_FILE_REFUSAL_MESSAGE}).
   */
  async record(event: AuditEvent): Promise<void> {
    const record = buildAuditRecord(event);
    this.logger.info({ audit: record }, AUDIT_LOG_MESSAGE);
    if (this.file === undefined) {
      return;
    }
    // The append starts here, before anything is awaited, so lines keep the order of the calls.
    const written = this.append(this.file, event, `${JSON.stringify(record)}\n`);
    if (event.kind !== "outcome") {
      return written;
    }
    const queued = this.queuedOutcomes;
    this.queuedOutcomes = queued.then(() => written);
  }

  /**
   * Closes the audit log at shutdown: writes every queued outcome and waits for every file write
   * already started. Records that arrive later still reach the structured log and the file.
   *
   * @returns Resolves once the file has no write in flight.
   */
  async close(): Promise<void> {
    await this.queuedOutcomes;
    await this.file?.close();
  }

  /**
   * Appends one line. A failure is logged; it rejects only for a record that gates an action, so
   * a queued outcome never rejects.
   */
  private async append(file: AuditFileWriter, event: AuditEvent, line: string): Promise<void> {
    try {
      await file.append(line);
    } catch (error) {
      this.handleFileFailure(event, error);
    }
  }

  /**
   * Logs a file failure by its code and the record's kind, never the record again (it is on the
   * line before), and throws for a record that gates an action, never with the file error itself
   * (its message names the path).
   */
  private handleFileFailure(event: AuditEvent, error: unknown): void {
    const fields = { auditFileError: errorCodeOf(error), auditKind: event.kind };
    if (!isGatingEvent(event)) {
      this.logger.error(fields, AUDIT_FILE_FAILURE_MESSAGE);
      return;
    }
    this.logger.error(fields, AUDIT_FILE_REFUSAL_MESSAGE);
    throw new Error(AUDIT_FILE_REFUSAL_MESSAGE);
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
 *   A rotation that fails is logged by its code, and records keep reaching the active file past
 *   its size limit until a later rotation succeeds.
 * @returns The audit log, ready to pass to the policy gate.
 */
export function createAuditLog(options: AuditLogOptions): AuditLog {
  const logger = options.logger.child({}, { level: AUDIT_LOG_LEVEL });
  const file =
    options.dataLayout === undefined
      ? undefined
      : new RotatingFile({
          path: join(options.dataLayout.audit, AUDIT_FILE_NAME),
          maxBytes: AUDIT_FILE_MAX_BYTES,
          keptFiles: AUDIT_FILES_KEPT,
          onRotationFailure: (error) =>
            logger.error({ auditFileError: errorCodeOf(error) }, AUDIT_ROTATION_FAILURE_MESSAGE),
        });
  return new AuditLog(logger, file);
}

/** The filesystem error code, never the message (it names paths). */
function errorCodeOf(error: unknown): string {
  const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;
  return typeof code === "string" ? code : "unknown";
}
