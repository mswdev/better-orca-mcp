import { pino } from "pino";
import { describe, expect, it } from "vitest";
import {
  installShutdownHandlers,
  SHUTDOWN_SIGNALS,
  type ShutdownProcess,
  type ShutdownSignal,
  type TransportHandle,
} from "./lifecycle.js";

/** A process that records its listeners and exit codes instead of ending. */
class FakeProcess implements ShutdownProcess {
  readonly listeners = new Map<ShutdownSignal, () => void>();
  readonly exitCodes: number[] = [];

  on(signal: ShutdownSignal, listener: () => void): void {
    this.listeners.set(signal, listener);
  }

  exit(code: number): void {
    this.exitCodes.push(code);
  }

  /** Delivers a signal to the registered listener. */
  send(signal: ShutdownSignal): void {
    this.listeners.get(signal)?.();
  }
}

/** A transport whose close resolves or rejects when the test says so. */
function controllableHandle() {
  let finish: (error?: Error) => void = () => undefined;
  let closeCount = 0;
  const handle: TransportHandle = {
    close: () => {
      closeCount += 1;
      return new Promise<void>((resolve, reject) => {
        finish = (error) => (error === undefined ? resolve() : reject(error));
      });
    },
  };
  return { handle, finish: (error?: Error) => finish(error), closeCount: () => closeCount };
}

const silent = pino({ level: "silent" });

/** Lets pending promise callbacks run. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe("installShutdownHandlers", () => {
  it("listens for SIGTERM and SIGINT", () => {
    const target = new FakeProcess();

    installShutdownHandlers(controllableHandle().handle, silent, target);

    expect([...target.listeners.keys()]).toEqual([...SHUTDOWN_SIGNALS]);
  });

  it.each(SHUTDOWN_SIGNALS)("closes the transport on %s, then exits with 0", async (signal) => {
    const target = new FakeProcess();
    const transport = controllableHandle();
    installShutdownHandlers(transport.handle, silent, target);

    target.send(signal);
    expect(target.exitCodes).toEqual([]);
    transport.finish();
    await settle();

    expect(transport.closeCount()).toBe(1);
    expect(target.exitCodes).toEqual([0]);
  });

  it("exits with 1 when closing fails", async () => {
    const target = new FakeProcess();
    const transport = controllableHandle();
    installShutdownHandlers(transport.handle, silent, target);

    target.send("SIGTERM");
    transport.finish(new Error("close failed"));
    await settle();

    expect(target.exitCodes).toEqual([1]);
  });

  it("exits at once with 1 on a second signal while closing", () => {
    const target = new FakeProcess();
    const transport = controllableHandle();
    installShutdownHandlers(transport.handle, silent, target);

    target.send("SIGTERM");
    target.send("SIGINT");

    expect(transport.closeCount()).toBe(1);
    expect(target.exitCodes).toEqual([1]);
  });
});
