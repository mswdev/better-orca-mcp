import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket, { WebSocketServer } from "ws";
import {
  type FrameTurn,
  hasSharedTurn,
  pingFrame,
  recordFrameTurns,
  startOneChunkServer,
  textFrame,
} from "../../../test-support/native/one-chunk-frames.js";
import { VENDORED_ORCA_CLIENT } from "../orca-client.js";
import type { PairedRuntimeConnection } from "../vendored/orca-client.js";
import DeferredWebSocket, {
  ONE_FRAME_PER_TURN,
  oneFramePerTurnArguments,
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

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    await cleanup();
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

async function serveOneChunk(): Promise<string> {
  const server = await startOneChunkServer(ONE_CHUNK);
  cleanups.push(() => server.close());
  return server.url;
}

function closeLater(socket: WebSocket): void {
  cleanups.push(() => socket.terminate());
}

function eventsOf(turns: readonly FrameTurn[]): string[] {
  return turns.map((entry) => entry.event);
}

describe("oneFramePerTurnArguments", () => {
  it("adds the option to options given in place of the subprotocols", () => {
    const options = { maxPayload: 1024 };

    const result = oneFramePerTurnArguments("ws://orca.example.com", options, undefined);

    expect(result).toEqual([undefined, { maxPayload: 1024, allowSynchronousEvents: false }]);
    expect(options).toEqual({ maxPayload: 1024 });
  });

  it("adds it to options given third and keeps the subprotocols", () => {
    const result = oneFramePerTurnArguments("ws://orca.example.com", ["v1"], { maxPayload: 1 });

    expect(result).toEqual([["v1"], { maxPayload: 1, allowSynchronousEvents: false }]);
  });

  it("adds it when no options are given, and overrides a caller's own value", () => {
    expect(oneFramePerTurnArguments(new URL("ws://orca.example.com"), "v1", undefined)).toEqual([
      "v1",
      ONE_FRAME_PER_TURN,
    ]);
    expect(
      oneFramePerTurnArguments(
        "ws://orca.example.com",
        { allowSynchronousEvents: true },
        undefined,
      ),
    ).toEqual([undefined, ONE_FRAME_PER_TURN]);
  });

  it("passes the server's end of a socket through unchanged", () => {
    const options = { maxPayload: 1 };

    expect(oneFramePerTurnArguments(null, undefined, options)).toEqual([undefined, options]);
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
    const url = await serveOneChunk();
    const socket = new DeferredWebSocket(url);
    await once(socket, "open");
    const closed = once(socket, "close");

    socket.terminate();

    expect((await closed)[0]).toBe(1006);
    expect(socket.readyState).toBe(WebSocket.CLOSED);
  });

  it("handles each frame of one chunk in a loop turn of its own, where ws handles them in one", async () => {
    const url = await serveOneChunk();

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

  it("handle a call socket's frames one per loop turn", async () => {
    const url = await serveOneChunk();

    const turns = await recordFrameTurns(
      () =>
        VENDORED_ORCA_CLIENT.sendRemoteRuntimeRequestOnSocket(
          connectionTo(url),
          "status.get",
          {},
          CALL_TIMEOUT_MS,
          undefined,
          undefined,
          undefined,
          [],
        ),
      CLIENT_FRAMES,
      WAIT_MS,
    );

    expect(eventsOf(turns).slice(0, CLIENT_FRAMES)).toEqual(["ping", "ping", "message"]);
    expect(hasSharedTurn(turns)).toBe(false);
  });

  it("handle a stream socket's frames one per loop turn", async () => {
    const url = await serveOneChunk();
    const callbacks = { onResponse: () => undefined, onError: () => undefined };

    const turns = await recordFrameTurns(
      () =>
        VENDORED_ORCA_CLIENT.subscribeRemoteRuntimeTransport(
          connectionTo(url),
          "agentSession.subscribeStatus",
          {},
          CALL_TIMEOUT_MS,
          callbacks,
        ),
      CLIENT_FRAMES,
      WAIT_MS,
    );

    expect(eventsOf(turns).slice(0, CLIENT_FRAMES)).toEqual(["ping", "ping", "message"]);
    expect(hasSharedTurn(turns)).toBe(false);
  });
});
