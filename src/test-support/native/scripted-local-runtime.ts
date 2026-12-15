/**
 * TEST SUPPORT ONLY: a scripted stand-in for this machine's Orca runtime on its local socket.
 * It listens on a unix socket in a fresh temp directory, reads each request line, records it, and
 * plays the script written for that request: bytes to write (split anywhere,
 * even inside a character), pauses, a close, or silence. It never reaches a real Orca.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

/** A request line as the runtime read it. */
export interface ScriptedRequest {
  readonly id: string;
  readonly authToken: unknown;
  readonly method: string;
  readonly params?: unknown;
}

/** One step of a script. */
export type ScriptStep =
  | { readonly write: string | Buffer }
  | { readonly waitMs: number }
  | { readonly close: true };

/** The steps played for one request; an empty list leaves the request unanswered. */
export type Script = (request: ScriptedRequest) => readonly ScriptStep[];

/** The fake runtime's id, as its metadata and its replies name it. */
export const SCRIPTED_RUNTIME_ID = "runtime-scripted-fake";
/** The fake runtime's auth token: obviously fake, long enough to be registered as a secret. */
export const SCRIPTED_AUTH_TOKEN = "fake-scripted-local-token-0123456789";

/** A reply line for a request: Orca's success envelope with this runtime's id. */
export function okLine(request: ScriptedRequest, result: unknown): string {
  return `${JSON.stringify({ id: request.id, ok: true, result, _meta: { runtimeId: SCRIPTED_RUNTIME_ID } })}\n`;
}

/** A scripted local runtime; {@link ScriptedLocalRuntime.start} opens one. */
export class ScriptedLocalRuntime {
  /** Every request line read, as text, in order. */
  readonly requestLines: string[] = [];
  private readonly connections = new Set<Socket>();

  private constructor(
    private readonly server: Server,
    private readonly directory: string,
    /** The socket's path. */
    readonly socketPath: string,
  ) {}

  /**
   * Starts a runtime that plays `script` for every request.
   *
   * @param script - What to do with each request.
   * @returns The listening runtime.
   */
  static async start(script: Script): Promise<ScriptedLocalRuntime> {
    const directory = mkdtempSync(join(tmpdir(), "local-rt-"));
    const socketPath = join(directory, "rt.sock");
    let runtime: ScriptedLocalRuntime | undefined;
    const server = createServer((socket) => runtime?.serve(socket, script));
    runtime = new ScriptedLocalRuntime(server, directory, socketPath);
    await new Promise<void>((resolve) => server.listen(socketPath, resolve));
    return runtime;
  }

  /**
   * The metadata Orca's runtime would publish for this socket.
   *
   * @param kind - The transport kind named; `unix` unless a test names a pipe.
   * @returns The metadata.
   */
  metadata(kind: "unix" | "named-pipe" = "unix"): Record<string, unknown> {
    return {
      runtimeId: SCRIPTED_RUNTIME_ID,
      pid: process.pid,
      transports: [{ kind, endpoint: this.socketPath }],
      authToken: SCRIPTED_AUTH_TOKEN,
      startedAt: 0,
    };
  }

  /** How many connections the runtime still has open. */
  openConnections(): Promise<number> {
    return new Promise((resolve, reject) =>
      this.server.getConnections((error, count) => (error ? reject(error) : resolve(count))),
    );
  }

  /** Waits until the runtime has seen every client close its connection. */
  async waitForNoConnections(): Promise<void> {
    while ((await this.openConnections()) > 0) {
      await delay(1);
    }
  }

  /** Closes every connection and the server, and removes the temp directory. */
  async close(): Promise<void> {
    for (const socket of this.connections) {
      socket.destroy();
    }
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
    rmSync(this.directory, { recursive: true, force: true });
  }

  /** Reads the first request line of a connection, then plays the script for it. */
  private serve(socket: Socket, script: Script): void {
    this.connections.add(socket);
    socket.on("close", () => this.connections.delete(socket));
    socket.on("error", () => undefined);
    let buffered = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      buffered += chunk;
      const lines = buffered.split("\n");
      buffered = lines.pop() ?? "";
      for (const line of lines) {
        this.requestLines.push(line);
        void play(socket, script(JSON.parse(line) as ScriptedRequest));
      }
    });
  }
}

/** Resolves once the socket has drained or closed, and leaves no listener behind. */
function drainedOrClosed(socket: Socket): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      socket.off("drain", done);
      socket.off("close", done);
      resolve();
    };
    socket.on("drain", done);
    socket.on("close", done);
  });
}

/** Plays steps in order on one socket; stops once the socket is gone. */
async function play(socket: Socket, steps: readonly ScriptStep[]): Promise<void> {
  for (const step of steps) {
    if (socket.destroyed) {
      return;
    }
    await playStep(socket, step);
  }
}

/**
 * Plays one step. A write waits until the socket has drained, as a runtime's would when its
 * reader stops reading, so a reader that pauses holds the runtime's later writes back.
 */
async function playStep(socket: Socket, step: ScriptStep): Promise<void> {
  if ("write" in step) {
    if (!socket.write(step.write)) {
      await drainedOrClosed(socket);
    }
    return;
  }
  if ("waitMs" in step) {
    await delay(step.waitMs);
    return;
  }
  socket.end();
}
