import type { Logger } from "pino";

/** A running transport. */
export interface TransportHandle {
  /** Stops accepting clients, ends open exchanges and streams, and releases what it opened. */
  close(): Promise<void>;
  /**
   * Resolves once the client has ended the connection on its own, on a transport that serves one
   * client for the life of the process (stdio). The server then stops as it does on a signal.
   * Absent on HTTP, which outlives every client.
   */
  readonly clientGone?: Promise<void>;
}

/** The signals that stop the server. A container's main process receives `SIGTERM`. */
export const SHUTDOWN_SIGNALS = ["SIGTERM", "SIGINT"] as const;

/** One of {@link SHUTDOWN_SIGNALS}. */
export type ShutdownSignal = (typeof SHUTDOWN_SIGNALS)[number];

/** The cause logged when the stdio client closes its end of the connection. */
export const CLIENT_GONE = "client_gone";

/** Why the server stops: a signal, or its one client left. */
export type ShutdownCause = ShutdownSignal | typeof CLIENT_GONE;

/**
 * The longest an orderly shutdown may take before the process exits anyway, with status 1. A
 * healthy one takes well under it: closing each subscription waits at most 2 seconds for its
 * socket (`closeWaitMs`), once for the journal's and once for the native backend's. It stays
 * under the 10 seconds `docker stop` waits before it kills the process.
 */
export const SHUTDOWN_DEADLINE_MS = 8_000;

/** The part of `process` that shutdown uses; injectable for tests. */
export interface ShutdownProcess {
  /** Adds a signal listener. */
  on(signal: ShutdownSignal, listener: () => void): unknown;
  /** Ends the process. */
  exit(code: number): void;
}

const EXIT_SUCCESS = 0;
const EXIT_FAILURE = 1;

/**
 * Closes the transport on the first `SIGTERM` or `SIGINT`, or when the transport's one client
 * leaves ({@link TransportHandle.clientGone}), and exits with status 0, or 1 when closing fails or
 * takes longer than {@link SHUTDOWN_DEADLINE_MS}. A second signal while closing exits at once with
 * status 1, so an operator can always stop a server whose shutdown hangs. The client leaving while
 * closing changes nothing: closing the transport ends the connection itself.
 *
 * @param handle - The running transport.
 * @param logger - Receives the shutdown lines.
 * @param target - The process to watch and end; the real `process` outside tests.
 */
export function installShutdownHandlers(
  handle: TransportHandle,
  logger: Logger,
  target: ShutdownProcess = process,
): void {
  let isClosing = false;
  const shutDown = (cause: ShutdownCause) => {
    if (isClosing) {
      exitOnSecondSignal(cause, logger, target);
      return;
    }
    isClosing = true;
    logger.info(cause === CLIENT_GONE ? { cause } : { signal: cause }, "Shutting down");
    closeAndExit(handle, logger, target);
  };
  for (const signal of SHUTDOWN_SIGNALS) {
    target.on(signal, () => shutDown(signal));
  }
  void handle.clientGone?.then(() => shutDown(CLIENT_GONE));
}

/** A signal during shutdown ends the process at once; the client leaving does not. */
function exitOnSecondSignal(cause: ShutdownCause, logger: Logger, target: ShutdownProcess): void {
  if (cause === CLIENT_GONE) {
    return;
  }
  logger.warn({ signal: cause }, "Second signal during shutdown: exiting now");
  target.exit(EXIT_FAILURE);
}

/**
 * Closes the transport, then ends the process with a status that says whether that worked. A
 * close that has not finished by the deadline no longer keeps the process: it exits with 1.
 */
function closeAndExit(handle: TransportHandle, logger: Logger, target: ShutdownProcess): void {
  const deadline = setTimeout(() => {
    logger.error({ deadlineMs: SHUTDOWN_DEADLINE_MS }, "Shutdown did not finish in time: exiting");
    target.exit(EXIT_FAILURE);
  }, SHUTDOWN_DEADLINE_MS);
  const closed = handle.close().finally(() => clearTimeout(deadline));
  closed.then(
    () => {
      logger.info("Stopped");
      target.exit(EXIT_SUCCESS);
    },
    (error: unknown) => {
      logger.error({ err: error }, "Shutdown failed");
      target.exit(EXIT_FAILURE);
    },
  );
}

/** What the process closes after its transport, in this order. */
export interface ProcessClosables {
  /** Stops telling clients that the live resources changed. */
  readonly stopUpdates: () => void;
  /** The live-event journal: ends its subscriptions, each recording its end in the audit log. */
  readonly journal: { close(): Promise<void> };
  /** The native backend: ends the subscriptions it still holds. */
  readonly native: { closeAll(): Promise<void> };
  /** The audit log, closed last. */
  readonly audit: { close(): Promise<void> };
}

/**
 * Ends the journal's subscriptions (each recording its end in the audit log), then the native
 * backend's, then closes the audit log, even when an earlier step failed: nothing reaches Orca
 * once the audit log has closed.
 *
 * @param closables - What the composition opened.
 */
export async function closeInOrder(closables: ProcessClosables): Promise<void> {
  closables.stopUpdates();
  try {
    await closables.journal.close();
    await closables.native.closeAll();
  } finally {
    await closables.audit.close();
  }
}

/**
 * The transport's handle, also closing what the composition opened once the transport is closed,
 * and keeping the transport's {@link TransportHandle.clientGone}.
 *
 * @param transport - The running transport.
 * @param close - Closes what the composition opened; runs even when closing the transport fails.
 * @returns The combined handle.
 */
export function closingAlso(
  transport: TransportHandle,
  close: () => Promise<void>,
): TransportHandle {
  return {
    clientGone: transport.clientGone,
    close: async () => {
      try {
        await transport.close();
      } finally {
        await close();
      }
    },
  };
}
