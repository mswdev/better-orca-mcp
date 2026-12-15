import { pino } from "pino";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeShutdownProcess as FakeProcess } from "../test-support/processes/fake-shutdown-process.js";
import {
  CLIENT_GONE,
  closeInOrder,
  closingAlso,
  installShutdownHandlers,
  SHUTDOWN_DEADLINE_MS,
  SHUTDOWN_SIGNALS,
  type TransportHandle,
} from "./lifecycle.js";

/** A transport whose close resolves or rejects when the test says so, and whose client can leave. */
function controllableHandle() {
  let finish: (error?: Error) => void = () => undefined;
  let leave: () => void = () => undefined;
  let closeCount = 0;
  const handle: TransportHandle = {
    clientGone: new Promise<void>((resolve) => {
      leave = resolve;
    }),
    close: () => {
      closeCount += 1;
      return new Promise<void>((resolve, reject) => {
        finish = (error) => (error === undefined ? resolve() : reject(error));
      });
    },
  };
  return {
    handle,
    finish: (error?: Error) => finish(error),
    leave: () => leave(),
    closeCount: () => closeCount,
  };
}

/** A logger that parses every line it writes into the array given. */
function capturingLogger(lines: Record<string, unknown>[]) {
  return pino({ level: "info" }, { write: (line: string) => lines.push(JSON.parse(line)) });
}

afterEach(() => {
  vi.useRealTimers();
});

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

  it("closes the transport when its client leaves, then exits with 0", async () => {
    const lines: Record<string, unknown>[] = [];
    const target = new FakeProcess();
    const transport = controllableHandle();
    installShutdownHandlers(transport.handle, capturingLogger(lines), target);

    transport.leave();
    await settle();
    transport.finish();
    const code = await target.exited;

    expect(transport.closeCount()).toBe(1);
    expect(code).toBe(0);
    expect(lines.map((line) => line.msg)).toEqual(["Shutting down", "Stopped"]);
    expect(lines[0]).toMatchObject({ cause: CLIENT_GONE });
  });

  it("closes once when the client leaves while a signal's shutdown closes the transport", async () => {
    const target = new FakeProcess();
    const transport = controllableHandle();
    installShutdownHandlers(transport.handle, silent, target);

    target.send("SIGTERM");
    transport.leave();
    await settle();
    transport.finish();
    await settle();

    expect(transport.closeCount()).toBe(1);
    expect(target.exitCodes).toEqual([0]);
  });

  it("exits with 1 when closing has not finished by the deadline", async () => {
    vi.useFakeTimers();
    const lines: Record<string, unknown>[] = [];
    const target = new FakeProcess();
    const transport = controllableHandle();
    installShutdownHandlers(transport.handle, capturingLogger(lines), target);

    transport.leave();
    await vi.advanceTimersByTimeAsync(SHUTDOWN_DEADLINE_MS - 1);
    expect(target.exitCodes).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);

    expect(target.exitCodes).toEqual([1]);
    expect(lines.at(-1)).toMatchObject({ deadlineMs: SHUTDOWN_DEADLINE_MS });
  });

  it("clears the deadline once closing finishes", async () => {
    vi.useFakeTimers();
    const target = new FakeProcess();
    const transport = controllableHandle();
    installShutdownHandlers(transport.handle, silent, target);

    target.send("SIGTERM");
    transport.finish();
    await vi.advanceTimersByTimeAsync(SHUTDOWN_DEADLINE_MS);

    expect(target.exitCodes).toEqual([0]);
  });
});

/** Closables that record the order they are closed in, and fail where the test says. */
function recordingClosables(failing?: "journal" | "native") {
  const order: string[] = [];
  const step = (name: string) => async () => {
    order.push(name);
    if (name === failing) {
      throw new Error(`${name} failed`);
    }
  };
  return {
    order,
    closables: {
      stopUpdates: () => {
        order.push("updates");
      },
      journal: { close: step("journal") },
      native: { closeAll: step("native") },
      audit: { close: step("audit") },
    },
  };
}

describe("closeInOrder", () => {
  it("stops updates, then closes the journal, the native backend and the audit log", async () => {
    const recording = recordingClosables();

    await closeInOrder(recording.closables);

    expect(recording.order).toEqual(["updates", "journal", "native", "audit"]);
  });

  it("still closes the audit log when an earlier step fails", async () => {
    const recording = recordingClosables("journal");

    await expect(closeInOrder(recording.closables)).rejects.toThrow("journal failed");

    expect(recording.order).toEqual(["updates", "journal", "audit"]);
  });
});

describe("closingAlso", () => {
  it("closes the transport, then the rest, even when the transport fails, and keeps clientGone", async () => {
    const order: string[] = [];
    const clientGone = Promise.resolve();
    const transport: TransportHandle = {
      clientGone,
      close: async () => {
        order.push("transport");
        throw new Error("transport failed");
      },
    };

    const combined = closingAlso(transport, async () => {
      order.push("rest");
    });

    await expect(combined.close()).rejects.toThrow("transport failed");
    expect(order).toEqual(["transport", "rest"]);
    expect(combined.clientGone).toBe(clientGone);
  });
});
