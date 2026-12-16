/**
 * TEST SUPPORT ONLY: a paired Orca runtime in this process, enough of one for Orca's own client to
 * dial it and send one request per socket.
 *
 * - **Framing.** Legacy E2EE: a NaCl box keyed by the client's hello (Orca:
 *   `src/shared/remote-runtime/e2ee/node/e2ee-crypto.ts`), then token authentication.
 * - **Requests.** `status.get` is answered at once. Every other request is held for the test, which
 *   sends its frames one by one: keepalives tagged with the request's id, then the answer.
 * - **E2EE v2.** A v2 hello is refused with close code 4001, as a runtime from before E2EE v2
 *   refuses it. So the client's first dial to a new host key redials with legacy framing
 *   (`remote-runtime-client-framing.ts:174-191`), and every stand-in has a key pair of its own.
 * - **Transport.** Plain `ws:`, or `wss:` given a certificate. It can answer the next upgrade with a
 *   plain HTTP status and keep the connection open, and it counts its TCP connections and the
 *   upgrades each one carried.
 */
import { createServer as createHttpServer, type IncomingMessage, type Server } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo, Socket } from "node:net";
import type { Duplex } from "node:stream";
import nacl from "tweetnacl";
import { type WebSocket, WebSocketServer } from "ws";
import type { PairedRuntimeConnection } from "../../backend/native/vendored/orca-client.js";

/**
 * The close code of a refused v2 hello (`UNSUPPORTED_HELLO_CLOSE_CODE` in Orca's
 * `remote-runtime-client-framing.ts`).
 */
const UNSUPPORTED_HELLO_CLOSE_CODE = 4001;
/** The `_meta.runtimeId` of every answer. */
export const STAND_IN_RUNTIME_ID = "stand-in-runtime";
/** Bytes of the random device token the client authenticates with. */
const DEVICE_TOKEN_BYTES = 24;
/** Where the stand-in listens. */
const LOOPBACK = "127.0.0.1";
/**
 * JSON's own parser, taken before any test replaces `JSON.parse`, so a test that records parses
 * sees only the client's.
 */
const parseJson: (text: string) => unknown = JSON.parse.bind(JSON);

/** A certificate and key, in PEM, for a `wss:` stand-in. */
export interface StandInCertificate {
  readonly key: string;
  readonly cert: string;
}

/** A request the stand-in holds: the test sends its frames. */
export interface HeldRequest {
  readonly id: string;
  readonly method: string;
  /** Sends a keepalive frame tagged with this request's id (`pad`). */
  keepalive(): void;
  /** Sends the answer: a success envelope with this result. */
  answer(result: unknown): void;
}

/** The decrypted messages a client sends after its hello. */
interface ClientMessage {
  readonly type?: string;
  readonly deviceToken?: string;
  readonly id?: string;
  readonly method?: string;
}

/** What a client's hello carries: a v2 hello has `v: 2`. */
interface ClientHello {
  readonly v?: number;
  readonly publicKeyB64?: string;
}

/**
 * Seals a text frame the legacy way: base64 of the nonce, then the box.
 *
 * @param text - The plaintext.
 * @param key - The shared key.
 * @returns The frame.
 */
function seal(text: string, key: Uint8Array): string {
  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  const box = nacl.box.after(new TextEncoder().encode(text), nonce, key);
  return Buffer.concat([nonce, box]).toString("base64");
}

/**
 * Opens a legacy text frame.
 *
 * @param frame - The base64 frame.
 * @param key - The shared key.
 * @returns The plaintext.
 * @throws {Error} When the frame does not open with the key.
 */
function open(frame: string, key: Uint8Array): string {
  const bundle = Buffer.from(frame, "base64");
  const nonce = bundle.subarray(0, nacl.box.nonceLength);
  const plaintext = nacl.box.open.after(bundle.subarray(nacl.box.nonceLength), nonce, key);
  if (plaintext === null) {
    throw new Error("The stand-in could not open a client frame.");
  }
  return new TextDecoder().decode(plaintext);
}

/** One client socket: hello, authentication, then requests. */
class StandInSession {
  private key: Uint8Array | null = null;
  private authenticated = false;

  /**
   * @param socket - The accepted socket.
   * @param runtime - The stand-in it belongs to.
   */
  constructor(
    private readonly socket: WebSocket,
    private readonly runtime: PairedRuntimeStandIn,
  ) {
    socket.on("message", (data) => this.receive(String(data)));
  }

  /** Routes one frame by the session's state. */
  private receive(frame: string): void {
    if (this.key === null) {
      this.hello(parseJson(frame) as ClientHello);
      return;
    }
    const message = parseJson(open(frame, this.key)) as ClientMessage;
    if (!this.authenticated) {
      this.authenticate(message);
      return;
    }
    this.request(message);
  }

  /** Refuses a v2 hello; keys a legacy one and sends the ready frame. */
  private hello(hello: ClientHello): void {
    if (hello.v === 2 || hello.publicKeyB64 === undefined) {
      this.runtime.v2HellosRefused += 1;
      this.socket.close(UNSUPPORTED_HELLO_CLOSE_CODE, "E2EE v2 is not supported");
      return;
    }
    const clientKey = Buffer.from(hello.publicKeyB64, "base64");
    this.key = nacl.box.before(clientKey, this.runtime.secretKey);
    this.socket.send(JSON.stringify({ type: "e2ee_ready" }));
  }

  /** Accepts the stand-in's device token; closes the socket on any other. */
  private authenticate(message: ClientMessage): void {
    if (message.type !== "e2ee_auth" || message.deviceToken !== this.runtime.deviceToken) {
      this.socket.close();
      return;
    }
    this.authenticated = true;
    this.send({ type: "e2ee_authenticated" });
  }

  /** Answers `status.get` at once and holds any other request for the test. */
  private request(message: ClientMessage): void {
    const id = String(message.id);
    const method = String(message.method);
    if (method === "status.get") {
      this.send(successEnvelope(id, { runtimeId: STAND_IN_RUNTIME_ID, capabilities: [] }));
      return;
    }
    this.runtime.hold({
      id,
      method,
      keepalive: () => this.send({ _keepalive: true, pad: id }),
      answer: (result) => this.send(successEnvelope(id, result)),
    });
  }

  /** Seals and sends one message. */
  private send(message: object): void {
    if (this.key !== null) {
      this.socket.send(seal(JSON.stringify(message), this.key));
    }
  }
}

/**
 * A success envelope as Orca's runtime sends one.
 *
 * @param id - The request's id.
 * @param result - The result.
 * @returns The envelope.
 */
function successEnvelope(id: string, result: unknown): object {
  return { id, ok: true, result, _meta: { runtimeId: STAND_IN_RUNTIME_ID } };
}

/** A running stand-in runtime. Start it with {@link PairedRuntimeStandIn.start}. */
export class PairedRuntimeStandIn {
  /** The device token a client must send. */
  readonly deviceToken = Buffer.from(nacl.randomBytes(DEVICE_TOKEN_BYTES)).toString("hex");
  /** v2 hellos refused with close code 4001. */
  v2HellosRefused = 0;
  /** TCP connections accepted. */
  connectionsOpened = 0;
  /** The most upgrade requests any one TCP connection carried. */
  mostUpgradesOnOneConnection = 0;
  private readonly keys = nacl.box.keyPair();
  private readonly held: HeldRequest[] = [];
  private readonly waiting: ((request: HeldRequest) => void)[] = [];
  private readonly refusals: number[] = [];
  private readonly upgradesByConnection = new WeakMap<Socket, number>();
  // ws's server offers no compression unless asked to (`perMessageDeflate` is false by default).
  private readonly sockets = new WebSocketServer({ noServer: true });
  private readonly clients = new Set<WebSocket>();
  /** Connections whose upgrade was refused: Node's server no longer tracks them once upgraded. */
  private readonly refused = new Set<Duplex>();

  private constructor(
    private readonly server: Server,
    private readonly scheme: "ws" | "wss",
  ) {
    server.on("connection", () => {
      this.connectionsOpened += 1;
    });
    server.on("upgrade", (request, socket, head) => this.upgrade(request, socket, head));
  }

  /**
   * Starts a stand-in on a free loopback port.
   *
   * @param certificate - A certificate for `wss:`; without one the stand-in serves `ws:`.
   * @returns The running stand-in.
   */
  static async start(certificate?: StandInCertificate): Promise<PairedRuntimeStandIn> {
    const server = certificate === undefined ? createHttpServer() : createHttpsServer(certificate);
    const standIn = new PairedRuntimeStandIn(server, certificate === undefined ? "ws" : "wss");
    await new Promise<void>((resolve) => server.listen(0, LOOPBACK, resolve));
    return standIn;
  }

  /** The stand-in's private key, for its sessions. */
  get secretKey(): Uint8Array {
    return this.keys.secretKey;
  }

  /** The endpoint a pairing would save. */
  get endpoint(): string {
    const { port } = this.server.address() as AddressInfo;
    return `${this.scheme}://${LOOPBACK}:${port}`;
  }

  /** How Orca's client reaches and authenticates to this stand-in. */
  connection(): PairedRuntimeConnection {
    return {
      endpoint: this.endpoint,
      hostPublicKeyB64: Buffer.from(this.keys.publicKey).toString("base64"),
      credential: { kind: "token", deviceToken: this.deviceToken },
    };
  }

  /** The next request held for the test, in the order they arrived. */
  nextRequest(): Promise<HeldRequest> {
    const request = this.held.shift();
    if (request !== undefined) {
      return Promise.resolve(request);
    }
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  /**
   * Answers the next upgrade with this plain HTTP status and a keep-alive header, and keeps the
   * connection open for the client to reuse or end.
   */
  refuseNextUpgrade(status: number): void {
    this.refusals.push(status);
  }

  /** Hands a request to a waiting test, or keeps it until one asks. */
  hold(request: HeldRequest): void {
    const waiter = this.waiting.shift();
    if (waiter === undefined) {
      this.held.push(request);
      return;
    }
    waiter(request);
  }

  /** Stops the server and ends every connection. */
  async close(): Promise<void> {
    for (const client of this.clients) {
      client.terminate();
    }
    for (const socket of this.refused) {
      socket.destroy();
    }
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** Counts the upgrade on its connection, then refuses it or hands it to a session. */
  private upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    const connection = request.socket;
    const upgrades = (this.upgradesByConnection.get(connection) ?? 0) + 1;
    this.upgradesByConnection.set(connection, upgrades);
    this.mostUpgradesOnOneConnection = Math.max(this.mostUpgradesOnOneConnection, upgrades);
    const status = this.refusals.shift();
    if (status !== undefined) {
      this.refused.add(socket);
      socket.on("close", () => this.refused.delete(socket));
      // The server allows half-open connections: end ours once the client ends its side.
      socket.on("end", () => socket.end());
      socket.write(
        `HTTP/1.1 ${status} Refused\r\nConnection: keep-alive\r\nContent-Length: 0\r\n\r\n`,
      );
      return;
    }
    this.sockets.handleUpgrade(request, socket, head, (client) => {
      this.clients.add(client);
      client.on("close", () => this.clients.delete(client));
      new StandInSession(client, this);
    });
  }
}
