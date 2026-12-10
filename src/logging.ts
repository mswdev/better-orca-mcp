import pino, { type DestinationStream, type Logger } from "pino";
import { redactText, redactValue } from "./redaction.js";

const STDERR_FD = 2;
/** Pino ends every line with a newline (its default, non-CRLF line end). */
const LINE_END = "\n";

/** Opens the stream a logger writes to from a file descriptor; injectable for tests. */
export type DestinationFactory = (fd: number) => DestinationStream;

/**
 * Redacts one finished log line. The line is parsed, every key and value goes through
 * `redactValue`, and it is serialized again; redacting before serializing keeps escaped quotes
 * from hiding a value. A line that is not JSON goes through `redactText` whole.
 *
 * @param line - One line as pino would write it.
 * @returns The redacted line, still one JSON object followed by a newline.
 */
export function redactLogLine(line: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return redactText(line);
  }
  return JSON.stringify(redactValue(parsed)) + LINE_END;
}

/**
 * Creates a structured logger that writes to stderr only. stdout is reserved
 * for the MCP stdio transport: logging there would corrupt the protocol.
 *
 * Every line passes through {@link redactLogLine} in pino's `streamWrite` hook, after
 * serializers, child bindings and the message are all in place, so no secret reaches the
 * destination whatever path or message string it travels in. Pino's own `redact` option is not
 * used: it only matches fixed paths, and this hook already covers every key at every depth.
 *
 * @param level - The minimum log level (for example `info` or `debug`).
 * @param openDestination - Opens the output stream; pino's file-descriptor destination outside tests.
 * @returns A pino logger bound to stderr.
 */
export function createLogger(
  level: string,
  openDestination: DestinationFactory = pino.destination,
): Logger {
  return pino({ level, hooks: { streamWrite: redactLogLine } }, openDestination(STDERR_FD));
}
