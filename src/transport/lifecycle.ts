import type { Logger } from "pino";

/** A running transport. */
export interface TransportHandle {
  /** Stops accepting clients, ends open exchanges and streams, and releases what it opened. */
  close(): Promise<void>;
}

/** The signals that stop the server. A container's main process receives `SIGTERM`. */
export const SHUTDOWN_SIGNALS = ["SIGTERM", "SIGINT"] as const;

/** One of {@link SHUTDOWN_SIGNALS}. */
export type ShutdownSignal = (typeof SHUTDOWN_SIGNALS)[number];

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
 * Closes the transport on the first `SIGTERM` or `SIGINT` and exits with status 0, or 1 when
 * closing fails. A second signal while closing exits at once with status 1, so an operator can
 * always stop a server whose shutdown hangs.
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
  const onSignal = (signal: ShutdownSignal) => {
    if (isClosing) {
      logger.warn({ signal }, "Second signal during shutdown: exiting now");
      target.exit(EXIT_FAILURE);
      return;
    }
    isClosing = true;
    logger.info({ signal }, "Shutting down");
    closeAndExit(handle, logger, target);
  };
  for (const signal of SHUTDOWN_SIGNALS) {
    target.on(signal, () => onSignal(signal));
  }
}

/** Closes the transport, then ends the process with a status that says whether that worked. */
function closeAndExit(handle: TransportHandle, logger: Logger, target: ShutdownProcess): void {
  handle.close().then(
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
