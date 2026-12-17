import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket, { WebSocketServer } from "ws";
import { parseTargetName } from "../../../fleet/target.js";
import {
  type FrameTurn,
  hasSharedTurn,
  type OneChunkServer,
  type OneChunkServerOptions,
  pingFrame,
  recordFrameTurns,
  startOneChunkServer,
  textFrame,
} from "../../../test-support/native/one-chunk-frames.js";
import {
  AnswerBudget,
  callAccounts,
  frameAccounts,
  type SocketAccount,
} from "../../_shared/answer-budget.js";
import { mapThrown } from "../native-errors.js";
import { RemoteRuntimeClientError, VENDORED_ORCA_CLIENT } from "../orca-client.js";
import type { PairedRuntimeConnection } from "../vendored/orca-client.js";
import DeferredWebSocket, {
  CLIENT_SOCKET_OPTIONS,
  clientSocketArguments,
} from "./deferred-web-socket.js";

/** Two pings and two data frames, sent in one write after the handshake answer. */
const ONE_CHUNK = [pingFrame("1"), pingFrame("2"), textFrame("{}"), textFrame("{}")];
/** Frame events to wait for: the client gives up after the first data frame, so three. */
const CLIENT_FRAMES = 3;
const WAIT_MS = 2_000;
const CALL_TIMEOUT_MS = 2_000;
/** The vendored bundle, as committed. */
const BUNDLE = readFileSync(new URL("../vendored/orca-client.js", import.meta.url), "utf8");
/** Any import of `ws` itself, as an import, a require or a dynamic import. */
const BARE_WS_IMPORT = /(?:from\s*|require\(\s*|import\(\s*)["']ws(?:\/[^"']*)?["']/;
/** Orca modules at the pin that import `ws`: the call socket, the stream dial and its outbound queue. */
const ORCA_WS_IMPORTS = 3;
/** What both options add to a client socket's own. */
const ADDED = { allowSynchronousEvents: false, perMessageDeflate: false };
/** A server that answers with permessage-deflate whatever the client offered. */
const FORCES_DEFLATE: OneChunkServerOptions = { extensions: "permessage-deflate" };
const CALL_CONTEXT = {
  target: parseTargetName("alpha"),
  operation: { surface: "rpc" as const, name: "status.get" },
};

/** Loop turns to let pass after a test: more than the frames a server sends, one a turn each. */
const DRAIN_TURNS = 2 * ONE_CHUNK.length;

const cleanups: (() => Promise<void> | void)[] = [];

// A closed socket can still have frames waiting for their turn; let them go before the next test
// records, since the recorder sees every socket's frames.
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    await cleanup();
  }
  for (let turn = 0; turn < DRAIN_TURNS; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
});

/** A pairing for a server that never completes Orca's handshake: no real key or token. */
function connectionTo(url: string): PairedRuntimeConnection {
  return {
    endpoint: url,
    hostPublicKeyB64: Buffer.alloc(32, 1).toString("base64"),
    credential: "not-a-real-device-token",
  };
}

async function serveOneChunk(options: OneChunkServerOptions = {}): Promise<OneChunkServer> {
  return serve(ONE_CHUNK, options);
}

/**
 * A server that sends no frames: for tests that record none, so no frame of theirs is still
 * waiting for its turn when a later test records.
 */
async function serveHandshakeOnly(options: OneChunkServerOptions = {}): Promise<OneChunkServer> {
  return serve([], options);
}

async function serve(
  frames: readonly Buffer[],
  options: OneChunkServerOptions,
): Promise<OneChunkServer> {
  const server = await startOneChunkServer(frames, options);
  cleanups.push(() => server.close());
  return server;
}

/** A `status.get` on a call socket of its own, as this server sends every call. */
function callOn(url: string): Promise<unknown> {
  return VENDORED_ORCA_CLIENT.sendRemoteRuntimeRequestOnSocket(
    connectionTo(url),
    "status.get",
    {},
    CALL_TIMEOUT_MS,
    undefined,
    undefined,
    undefined,
    [],
  );
}

/** A stream socket, as this server opens each of a target's streams. */
function streamOn(url: string): Promise<unknown> {
  const callbacks = { onResponse: () => undefined, onError: () => undefined };
  return VENDORED_ORCA_CLIENT.subscribeRemoteRuntimeTransport(
    connectionTo(url),
    "agentSession.subscribeStatus",
    {},
    CALL_TIMEOUT_MS,
    callbacks,
  );
}

/** The permessage-deflate offers of every handshake the server saw. */
function offersOf(server: OneChunkServer): (string | undefined)[] {
  return server.handshakes.map((headers) => headers["sec-websocket-extensions"]);
}

/** What a dial refused by the client throws, and what this server reports for it. */
async function refusal(dial: Promise<unknown>) {
  const error = await dial.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  return { error, reported: mapThrown(error, CALL_CONTEXT) };
}

function closeLater(socket: WebSocket): void {
  cleanups.push(() => socket.terminate());
}

async function openAndCloseLater(socket: WebSocket): Promise<void> {
  closeLater(socket);
  await once(socket, "open");
}

function eventsOf(turns: readonly FrameTurn[]): string[] {
  return turns.map((entry) => entry.event);
}

describe("clientSocketArguments", () => {
  it("adds both options to options given in place of the subprotocols", () => {
    const options = { maxPayload: 1024 };

    const result = clientSocketArguments("ws://orca.example.com", options, undefined);

    expect(result).toEqual([undefined, { maxPayload: 1024, ...ADDED }]);
    expect(options).toEqual({ maxPayload: 1024 });
  });

  it("adds them to options given third and keeps the subprotocols", () => {
    const result = clientSocketArguments("ws://orca.example.com", ["v1"], { maxPayload: 1 });

    expect(result).toEqual([["v1"], { maxPayload: 1, ...ADDED }]);
  });

  it("adds them when no options are given", () => {
    const result = clientSocketArguments(new URL("ws://orca.example.com"), "v1", undefined);

    expect(result).toEqual(["v1", CLIENT_SOCKET_OPTIONS]);
    expect(CLIENT_SOCKET_OPTIONS).toEqual(ADDED);
  });

  it("overrides a caller's own value of either", () => {
    const callers = [
      { allowSynchronousEvents: true },
      { perMessageDeflate: true },
      { perMessageDeflate: { threshold: 0 } },
    ];

    const results = callers.map((options) =>
      clientSocketArguments("ws://orca.example.com", options, undefined),
    );

    expect(results).toEqual(callers.map(() => [undefined, ADDED]));
  });

  it("passes the server's end of a socket through unchanged", () => {
    const options = { maxPayload: 1 };

    expect(clientSocketArguments(null, undefined, options)).toEqual([undefined, options]);
  });
});

describe("DeferredWebSocket", () => {
  it("is ws's WebSocket, with its static members", () => {
    expect(DeferredWebSocket.CONNECTING).toBe(WebSocket.CONNECTING);
    expect(DeferredWebSocket.OPEN).toBe(WebSocket.OPEN);
    expect(DeferredWebSocket.CLOSING).toBe(WebSocket.CLOSING);
    expect(DeferredWebSocket.CLOSED).toBe(WebSocket.CLOSED);
    expect(Object.getPrototypeOf(DeferredWebSocket)).toBe(WebSocket);
  });

  it("opens, sends, pings, answers pings, receives and closes as ws does", async () => {
    const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    const serverSide = once(server, "connection") as Promise<[WebSocket]>;

    const socket = new DeferredWebSocket(`ws://127.0.0.1:${port}`, { handshakeTimeout: WAIT_MS });
    await once(socket, "open");
    const [peer] = await serverSide;
    const received = once(peer, "message");
    socket.send("from the client");
    const pinged = once(peer, "ping");
    const ponged = once(socket, "pong");
    socket.ping("p");
    const clientPinged = once(socket, "ping");
    peer.ping("q");
    const clientReceived = once(socket, "message");
    peer.send("from the server");

    expect(String((await received)[0])).toBe("from the client");
    expect(String((await pinged)[0])).toBe("p");
    expect(String((await ponged)[0])).toBe("p");
    expect(String((await clientPinged)[0])).toBe("q");
    expect(String((await clientReceived)[0])).toBe("from the server");
    expect(socket.readyState).toBe(DeferredWebSocket.OPEN);
    const closed = once(socket, "close");
    socket.close(1000, "done");
    expect((await closed)[0]).toBe(1000);
  });

  it("ends a socket at once on terminate", async () => {
    const { url } = await serveHandshakeOnly();
    const socket = new DeferredWebSocket(url);
    await once(socket, "open");
    const closed = once(socket, "close");

    socket.terminate();

    expect((await closed)[0]).toBe(1006);
    expect(socket.readyState).toBe(WebSocket.CLOSED);
  });

  it("offers no permessage-deflate, where ws offers it", async () => {
    const server = await serveHandshakeOnly();

    await openAndCloseLater(new WebSocket(server.url));
    await openAndCloseLater(new DeferredWebSocket(server.url));

    expect(offersOf(server)).toEqual([expect.stringContaining("permessage-deflate"), undefined]);
  });

  it("fails the handshake of a server that answers with permessage-deflate anyway", async () => {
    const { url } = await serveHandshakeOnly(FORCES_DEFLATE);
    const socket = new DeferredWebSocket(url);

    const [error] = await once(socket, "error");

    expect(String(error)).toMatch(/no extension was requested/);
  });

  it("handles each frame of one chunk in a loop turn of its own, where ws handles them in one", async () => {
    const { url } = await serveOneChunk();

    const plain = await recordFrameTurns(() => closeLater(new WebSocket(url)), 4, WAIT_MS);
    const deferred = await recordFrameTurns(
      () => closeLater(new DeferredWebSocket(url)),
      4,
      WAIT_MS,
    );

    expect(eventsOf(plain)).toEqual(["ping", "ping", "message", "message"]);
    expect(hasSharedTurn(plain)).toBe(true);
    expect(eventsOf(deferred)).toEqual(["ping", "ping", "message", "message"]);
    expect(hasSharedTurn(deferred)).toBe(false);
  });
});

describe("the vendored Orca client's sockets", () => {
  it("are all built from this module: the bundle imports ws nowhere else", () => {
    const substituteImports = BUNDLE.split('from "../socket/deferred-web-socket.js"').length - 1;

    expect(substituteImports).toBe(ORCA_WS_IMPORTS);
    expect(BUNDLE).not.toMatch(BARE_WS_IMPORT);
  });

  it("handle a call socket's frames one per loop turn, with no permessage-deflate offer", async () => {
    const server = await serveOneChunk();

    const turns = await recordFrameTurns(() => callOn(server.url), CLIENT_FRAMES, WAIT_MS);

    expect(eventsOf(turns).slice(0, CLIENT_FRAMES)).toEqual(["ping", "ping", "message"]);
    expect(hasSharedTurn(turns)).toBe(false);
    expect(offersOf(server)).toEqual([undefined]);
  });

  it("handle a stream socket's frames one per loop turn, with no permessage-deflate offer", async () => {
    const server = await serveOneChunk();

    const turns = await recordFrameTurns(() => streamOn(server.url), CLIENT_FRAMES, WAIT_MS);

    expect(eventsOf(turns).slice(0, CLIENT_FRAMES)).toEqual(["ping", "ping", "message"]);
    expect(hasSharedTurn(turns)).toBe(false);
    expect(offersOf(server)).toEqual([undefined]);
  });
});

describe("a runtime that answers with permessage-deflate anyway", () => {
  // The client fails the handshake, so no frame is read. A call fails with Orca's
  // remote_runtime_unavailable, which this server reports as target_unreachable. A stream's
  // opening fails the same way (NativeBackend maps it with mapThrown), and since the error is
  // retryable the journal marks the stream ended (target_unreachable, willRetry) and opens it
  // again on its own schedule, ORCA_MCP_EVENTS_RETRY_MS.
  it("fails a call as target_unreachable", async () => {
    const { url } = await serveHandshakeOnly(FORCES_DEFLATE);

    const { error, reported } = await refusal(callOn(url));

    expect(error).toBeInstanceOf(RemoteRuntimeClientError);
    expect(error).toMatchObject({ code: "remote_runtime_unavailable" });
    expect(reported).toMatchObject({ code: "target_unreachable", retryable: true });
  });

  it("fails a stream's opening as target_unreachable, which is retried", async () => {
    const { url } = await serveHandshakeOnly(FORCES_DEFLATE);

    const { error, reported } = await refusal(streamOn(url));

    expect(error).toBeInstanceOf(RemoteRuntimeClientError);
    expect(error).toMatchObject({ code: "remote_runtime_unavailable" });
    expect(reported).toMatchObject({ code: "target_unreachable", retryable: true });
  });
});

describe("the account a socket carries", () => {
  /** Options for a socket's server end, which `ws` builds with no address and never connects. */
  const SERVER_END = {};

  /** A plain `ws` server, closed after the test, and its first connection's server end. */
  async function plainServer(): Promise<{ url: string; peer: Promise<[WebSocket]> }> {
    const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    const connections: WebSocket[] = [];
    server.on("connection", (connection: WebSocket) => connections.push(connection));
    cleanups.push(() => {
      for (const connection of connections) connection.terminate();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    });
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    return {
      url: `ws://127.0.0.1:${port}`,
      peer: once(server, "connection") as Promise<[WebSocket]>,
    };
  }

  /** The frame account a socket's next message's listener sees. */
  function nextMessageAccount(socket: WebSocket): Promise<SocketAccount | undefined> {
    return new Promise((resolve) =>
      socket.once("message", () => resolve(frameAccounts.getStore())),
    );
  }

  it("takes the dial's account once, when it is built, and sets it around each message", async () => {
    const { url, peer } = await plainServer();
    const account = new AnswerBudget().accountFor({ keep: () => undefined }, "alpha");
    const socket = callAccounts.run(account, () => new DeferredWebSocket(url));
    closeLater(socket);
    await once(socket, "open");
    const [server] = await peer;

    const seen = nextMessageAccount(socket);
    callAccounts.run(new AnswerBudget().accountFor({ keep: () => undefined }, "beta"), () =>
      server.send("a frame"),
    );

    expect((await seen)?.account).toBe(account);
  });

  it("carries no account when it is built outside any dial", async () => {
    const { url, peer } = await plainServer();
    const socket = new DeferredWebSocket(url);
    closeLater(socket);
    await once(socket, "open");
    const [server] = await peer;

    const seen = nextMessageAccount(socket);
    server.send("a frame");

    expect(await seen).toEqual({ account: undefined });
  });

  it("sets nothing around any other event, and returns ws's own emit value", () => {
    const account = new AnswerBudget().accountFor({ keep: () => undefined }, "alpha");
    const socket = callAccounts.run(
      account,
      () => new DeferredWebSocket(null, undefined, SERVER_END),
    );
    const seen: (SocketAccount | undefined)[] = [];
    socket.on("ping", () => seen.push(frameAccounts.getStore()));

    const returned = [socket.emit("ping"), socket.emit("pong"), socket.emit("message")];

    expect({ seen, returned }).toEqual({ seen: [undefined], returned: [true, false, false] });
  });

  it("lets a message listener's throw out of emit as ws's own would", () => {
    const socket = new DeferredWebSocket(null, undefined, SERVER_END);
    const thrown = new Error("from a listener");
    socket.on("message", () => {
      throw thrown;
    });

    expect(() => socket.emit("message", Buffer.from("{}"), false)).toThrow(thrown);
  });
});
