/**
 * TEST SUPPORT ONLY: a loopback WebSocket server that sends its frames in the same TCP write as
 * its handshake answer, so the client's socket reads them in one chunk, and a recorder of the
 * loop turn in which `ws` emits each frame. Together they show whether a socket handles one frame
 * per turn. The server also keeps each handshake request's headers, and can answer with an
 * extension the client did not offer. The recorder wraps `ws`'s `Receiver.prototype.emit` for the length of one recording
 * and restores it; product code never does this.
 */
import { createHash } from "node:crypto";
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
} from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { Receiver } from "ws";

/** RFC 6455's key suffix for the `Sec-WebSocket-Accept` answer. */
const WEBSOCKET_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
/** First byte of an unfragmented text frame (FIN and opcode 1). */
const FINAL_TEXT = 0x81;
/** First byte of a ping (FIN and opcode 9). */
const FINAL_PING = 0x89;
/** The largest payload a frame's one-byte length holds. */
const MAX_SHORT_PAYLOAD = 125;
/** How often the recorder looks for the frames it waits for. */
const POLL_MS = 5;
/** The events of one frame: data, ping and pong. */
const FRAME_EVENTS: ReadonlySet<string> = new Set(["message", "ping", "pong"]);

/** One frame's event and the loop turn it was emitted in. */
export interface FrameTurn {
  readonly event: string;
  readonly turn: number;
}

/** A running server: the address to dial, the handshake requests it saw, and how to stop it. */
export interface OneChunkServer {
  readonly url: string;
  readonly handshakes: readonly IncomingHttpHeaders[];
  close(): Promise<void>;
}

/** How the server answers a handshake. */
export interface OneChunkServerOptions {
  /** A `Sec-WebSocket-Extensions` value to answer with, whatever the client offered. */
  readonly extensions?: string;
}

/** A server-to-client text frame (unmasked). */
export function textFrame(text: string): Buffer {
  return frame(FINAL_TEXT, Buffer.from(text));
}

/** A server-to-client ping (unmasked). */
export function pingFrame(data: string): Buffer {
  return frame(FINAL_PING, Buffer.from(data));
}

function frame(firstByte: number, payload: Buffer): Buffer {
  if (payload.length > MAX_SHORT_PAYLOAD) {
    throw new Error("test frames hold at most 125 bytes");
  }
  return Buffer.concat([Buffer.from([firstByte, payload.length]), payload]);
}

/**
 * Starts a server that answers each WebSocket handshake and sends every frame in the same write.
 *
 * @param frames - The frames to send after each handshake answer, in order.
 * @param options - How to answer the handshake.
 * @returns The server's `ws://` address, the handshake requests' headers and its close function.
 */
export async function startOneChunkServer(
  frames: readonly Buffer[],
  options: OneChunkServerOptions = {},
): Promise<OneChunkServer> {
  const sockets = new Set<Duplex>();
  const handshakes: IncomingHttpHeaders[] = [];
  const server = createServer();
  server.on("upgrade", (request: IncomingMessage, socket: Duplex) => {
    sockets.add(socket);
    handshakes.push(request.headers);
    socket.on("error", () => undefined);
    socket.write(Buffer.concat([handshakeAnswer(request, options), ...frames]));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `ws://127.0.0.1:${port}`, handshakes, close: () => closeServer(server, sockets) };
}

function handshakeAnswer(request: IncomingMessage, options: OneChunkServerOptions): Buffer {
  const key = request.headers["sec-websocket-key"] ?? "";
  const accept = createHash("sha1").update(`${key}${WEBSOCKET_GUID}`).digest("base64");
  const lines = [
    "HTTP/1.1 101 Switching Protocols",
    "Upgrade: websocket",
    "Connection: Upgrade",
    `Sec-WebSocket-Accept: ${accept}`,
    ...(options.extensions === undefined
      ? []
      : [`Sec-WebSocket-Extensions: ${options.extensions}`]),
  ];
  return Buffer.from(`${lines.join("\r\n")}\r\n\r\n`);
}

async function closeServer(server: Server, sockets: ReadonlySet<Duplex>): Promise<void> {
  for (const socket of sockets) {
    socket.destroy();
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

/**
 * Runs `act` and records the loop turn of every frame event `ws` emits until `expected` have
 * been seen or `timeoutMs` passes. The turn count goes up once per check phase. A failure of
 * `act` is ignored: the client is expected to give up on a server that cannot complete its
 * handshake.
 *
 * @param act - Opens the socket under test.
 * @param expected - How many frame events to wait for.
 * @param timeoutMs - The longest wait.
 * @returns Each event in the order emitted, with its turn.
 */
export async function recordFrameTurns(
  act: () => unknown,
  expected: number,
  timeoutMs: number,
): Promise<FrameTurn[]> {
  const turns: FrameTurn[] = [];
  const counter = startTurnCounter();
  const restore = watchReceiverEvents((event) => turns.push({ event, turn: counter.turn() }));
  try {
    Promise.resolve()
      .then(act)
      .catch(() => undefined);
    await waitUntil(() => turns.length >= expected, timeoutMs);
  } finally {
    restore();
    counter.stop();
  }
  return turns;
}

/** True when some two consecutive events were emitted in the same loop turn. */
export function hasSharedTurn(turns: readonly FrameTurn[]): boolean {
  return turns.some((entry, index) => index > 0 && entry.turn === turns[index - 1]?.turn);
}

function startTurnCounter(): { turn(): number; stop(): void } {
  let turn = 0;
  let isRunning = true;
  const tick = (): void => {
    turn += 1;
    if (isRunning) {
      setImmediate(tick);
    }
  };
  setImmediate(tick);
  return { turn: () => turn, stop: () => (isRunning = false) };
}

function watchReceiverEvents(onFrameEvent: (event: string) => void): () => void {
  const prototype = Receiver.prototype;
  const ownEmit = Object.getOwnPropertyDescriptor(prototype, "emit");
  const emit = prototype.emit;
  prototype.emit = function recordFrameEvent(this: Receiver, event, ...args) {
    if (typeof event === "string" && FRAME_EVENTS.has(event)) {
      onFrameEvent(event);
    }
    return emit.call(this, event, ...args);
  };
  return () => {
    if (ownEmit === undefined) {
      Reflect.deleteProperty(prototype, "emit");
    } else {
      Object.defineProperty(prototype, "emit", ownEmit);
    }
  };
}

async function waitUntil(isDone: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!isDone() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}
