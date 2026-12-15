/**
 * TEST SUPPORT ONLY: a process for the shutdown handlers that records its listeners and exit codes
 * instead of ending, and lets a test wait for the first exit.
 */
import type { ShutdownProcess, ShutdownSignal } from "../../transport/lifecycle.js";

/** A process that records its listeners and exit codes instead of ending. */
export class FakeShutdownProcess implements ShutdownProcess {
  readonly listeners = new Map<ShutdownSignal, () => void>();
  readonly exitCodes: number[] = [];
  /** Resolves with the first exit code. */
  readonly exited: Promise<number>;
  private resolveExited: (code: number) => void = () => undefined;

  constructor() {
    this.exited = new Promise((resolve) => {
      this.resolveExited = resolve;
    });
  }

  on(signal: ShutdownSignal, listener: () => void): void {
    this.listeners.set(signal, listener);
  }

  exit(code: number): void {
    this.exitCodes.push(code);
    this.resolveExited(code);
  }

  /** Delivers a signal to the registered listener. */
  send(signal: ShutdownSignal): void {
    this.listeners.get(signal)?.();
  }
}
