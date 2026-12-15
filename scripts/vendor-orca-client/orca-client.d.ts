/**
 * Hand-written, minimal, read-only types for the vendored Orca client (`orca-client.js`). They
 * describe only what this server uses, often more narrowly than Orca's own declarations: the
 * request functions accept no orchestration envelope, status validator or request selection,
 * so no caller can pass one. Each declaration mirrors one Orca declaration whose fingerprint is
 * recorded in `entries.json`; when Orca changes it, vendoring fails until this file is checked
 * against the new source. The vendoring script copies this file unchanged.
 */

/** Which step of connecting failed. Orca: `src/shared/remote-runtime/remote-runtime-client-error.ts`. */
export type RemoteRuntimePairingStage = "connect" | "host-identity" | "access-grant" | "runtime";

/** One saved pairing. Opaque here except for how it is selected. */
export interface PersistedRuntimeEnvironment {
  readonly id: string;
  readonly name: string;
}

/** The saved pairings in one Orca data directory. */
export interface RuntimeEnvironmentStore {
  readonly environments: readonly PersistedRuntimeEnvironment[];
}

/** How to reach and authenticate to one paired runtime. Never logged or thrown. */
export interface PairedRuntimeConnection {
  readonly endpoint: string;
  readonly hostPublicKeyB64: string;
  readonly credential: unknown;
  readonly pairedDeviceId?: string;
}

/** A successful reply. Orca: `src/shared/remote-runtime/rpc/runtime-rpc-envelope.ts`. */
export interface RuntimeRpcSuccess<TResult> {
  readonly id: string;
  readonly ok: true;
  readonly result: TResult;
  readonly _meta: { readonly runtimeId: string };
}

/** A failed reply. Orca: `src/shared/remote-runtime/rpc/runtime-rpc-envelope.ts`. */
export interface RuntimeRpcFailure {
  readonly id: string;
  readonly ok: false;
  readonly error: { readonly code: string; readonly message: string; readonly data?: unknown };
  readonly _meta?: { readonly runtimeId: string | null };
}

/** Any reply. */
export type RuntimeRpcResponse<TResult> = RuntimeRpcSuccess<TResult> | RuntimeRpcFailure;

/** An open subscription. Orca: `remote-runtime-subscription-contract.ts`. */
export interface RemoteRuntimeTransportSubscription {
  readonly requestId: string;
  /** Closes the socket; `onClose` follows. */
  readonly close: () => void;
}

/** What a subscription reports. Orca: `remote-runtime-subscription-contract.ts`. */
export interface RemoteRuntimeTransportSubscriptionCallbacks<TResult = unknown> {
  readonly onResponse: (response: RuntimeRpcResponse<TResult>) => void;
  readonly onError: (error: RemoteRuntimeClientError) => void;
  readonly onClose?: () => void;
}

/** The subscription options this server sets. Orca: `remote-runtime-subscription-contract.ts`. */
export interface RemoteRuntimeSubscriptionOptions {
  readonly signal?: AbortSignal;
  readonly clientCapabilities?: readonly string[];
}

/** The protocol verdict. Orca: `src/shared/remote-runtime/protocol/protocol-compat.ts`. */
export type RuntimeCompatVerdict =
  | {
      readonly kind: "ok";
      readonly clientProtocolVersion: number;
      readonly serverProtocolVersion: number;
    }
  | {
      readonly kind: "blocked";
      readonly reason: "client-too-old" | "server-too-old";
      readonly clientProtocolVersion: number;
      readonly serverProtocolVersion: number;
      readonly requiredClientProtocolVersion?: number;
      readonly requiredServerProtocolVersion?: number;
    };

/**
 * The local runtime's published metadata, opaque here but for the runtime's id and its auth token,
 * which is never logged or thrown. Orca: `src/shared/remote-runtime/bootstrap/runtime-bootstrap.ts`.
 */
export interface RuntimeMetadata {
  readonly runtimeId?: string;
  readonly authToken?: string | null;
}

/** Where a runtime listens. Orca: `src/shared/remote-runtime/bootstrap/runtime-bootstrap.ts`. */
export type RuntimeTransportMetadata =
  | { readonly kind: "unix"; readonly endpoint: string }
  | { readonly kind: "named-pipe"; readonly endpoint: string }
  | { readonly kind: "websocket"; readonly endpoint: string };

/** A keepalive frame. Orca: `src/shared/remote-runtime/rpc/runtime-rpc-envelope.ts`. */
export interface RuntimeRpcKeepaliveFrame {
  readonly _keepalive: true;
}

/** Errors of the paired-runtime client. */
export declare class RemoteRuntimeClientError extends Error {
  readonly code: string;
  readonly data?: unknown;
  readonly pairingStage?: RemoteRuntimePairingStage;
  readonly closeCode?: number;
  constructor(
    code: string,
    message: string,
    details?: {
      data?: unknown;
      pairingStage?: RemoteRuntimePairingStage;
      closeCode?: number;
    },
  );
}

/** Errors of the local-socket client. */
export declare class RuntimeClientError extends Error {
  readonly code: string;
  readonly data?: unknown;
  constructor(code: string, message: string, data?: unknown);
}

/** Errors reading or selecting from the pairing store. */
export declare class RuntimeEnvironmentStoreError extends Error {
  readonly code: "invalid_argument" | "runtime_error";
  constructor(code: "invalid_argument" | "runtime_error", message: string);
}

/** Reads the saved pairings; never writes. */
export declare function readPersistedEnvironmentStore(
  userDataPath: string,
): RuntimeEnvironmentStore;

/** Selects one pairing by id or unique name, as the CLI's `--environment` does. */
export declare function resolveEnvironmentFromStore<T extends PersistedRuntimeEnvironment>(
  store: { readonly environments: readonly T[] },
  selector: string,
): T;

/** The preferred way to reach a pairing. */
export declare function getPreferredPairedRuntimeConnection(
  environment: PersistedRuntimeEnvironment,
): PairedRuntimeConnection;

/** Points the E2EE v2 host latch at a data directory; repeated calls for one are no-ops. */
export declare function configureRemoteRuntimeE2EEV2HostLatch(userDataPath: string | null): void;

/** Replaces the store reader's `console.warn` with another sink. */
export declare function setEnvironmentStoreWarningSink(sink: (message: string) => void): void;

/** Sends one request on its own socket. No envelope, validator or selection can be passed. */
export declare function sendRemoteRuntimeRequestOnSocket<TResult>(
  connection: PairedRuntimeConnection,
  method: string,
  params: unknown,
  timeoutMs: number,
  envelope: undefined,
  validateStatus: undefined,
  signal: AbortSignal | undefined,
  clientCapabilities: readonly string[],
): Promise<RuntimeRpcResponse<TResult>>;

/** Reassembles a staged reply; any other response is returned as it is. */
export declare function readRuntimeRpcStagedReply<TResult>(
  response: RuntimeRpcResponse<TResult>,
  readPart: (params: unknown) => Promise<RuntimeRpcResponse<unknown>>,
): Promise<RuntimeRpcResponse<TResult>>;

/** Asks the server to stage replies over 4 MiB instead of refusing them. */
export declare const RUNTIME_RPC_STAGED_REPLY_CLIENT_CAPABILITY: "rpc.staged-reply.v1";

/** The method that reads one part of a staged reply. */
export declare const RUNTIME_RPC_READ_STAGED_REPLY_METHOD: "rpc.readStagedReply";

/** Identifies the caller as the Orca CLI, an agent, never a person. */
export declare const CLI_AGENT_CALLER_CLIENT_CAPABILITY: "caller.orca-cli.v1";

/** Declares support for the v2 `agent.launch` contract. */
export declare const AGENT_LAUNCH_RUNTIME_CAPABILITY: "agent.launch.v2";

/** Opens a streaming request on its own socket. */
export declare function subscribeRemoteRuntimeTransport<TResult>(
  connection: PairedRuntimeConnection,
  method: string,
  params: unknown,
  timeoutMs: number,
  callbacks: RemoteRuntimeTransportSubscriptionCallbacks<TResult>,
  options?: RemoteRuntimeSubscriptionOptions,
): Promise<RemoteRuntimeTransportSubscription>;

/** True for a stream's `{ type: "end" }` result. */
export declare function isEndResult(result: unknown): boolean;

/** Decides whether this client and a server's published versions can talk. */
export declare function evaluateRuntimeCompat(input: {
  readonly clientProtocolVersion: number;
  readonly minCompatibleServerProtocolVersion: number;
  readonly serverProtocolVersion: number | undefined;
  readonly serverMinCompatibleClientProtocolVersion: number | undefined;
}): RuntimeCompatVerdict;

/** Orca's sentence for a verdict. */
export declare function describeRuntimeCompatBlock(verdict: RuntimeCompatVerdict): string;

/** This client's runtime protocol version. */
export declare const RUNTIME_PROTOCOL_VERSION: number;

/** The oldest server protocol this client accepts. */
export declare const MIN_COMPATIBLE_RUNTIME_SERVER_VERSION: number;

/** Removes orchestration compatibility secrets from a value. */
export declare function redactOrchestrationCompatibilitySecrets(value: unknown): unknown;

/**
 * The digest a chat mutation's envelope declares: SHA-256, in lowercase hex, of the method,
 * session id and fields with keys sorted and `undefined` dropped. The host computes the same
 * digest from the request and refuses a mismatch.
 */
export declare function structuredAgentSessionPayloadFingerprint(input: {
  method: string;
  sessionId: string;
  fields: Record<string, unknown>;
}): string;

/** A fresh chat mutation id: the time in milliseconds, a dash and 32 lowercase hex characters. */
export declare function createStructuredAgentSessionOperationId(
  randomUuid: () => string,
  now?: number,
): string;

/** Sends one request over the local runtime socket. No envelope or selection can be passed. */
export declare function sendRequest<TResult>(
  metadata: RuntimeMetadata,
  method: string,
  params: unknown,
  timeoutMs: number,
): Promise<RuntimeRpcResponse<TResult>>;

/** Reads the local runtime's metadata from a data directory. */
export declare function readMetadata(userDataPath: string): RuntimeMetadata;

/** The first of the metadata's transports of one of the kinds given, or `null`. */
export declare function findTransport(
  metadata: RuntimeMetadata,
  ...kinds: RuntimeTransportMetadata["kind"][]
): RuntimeTransportMetadata | null;

/**
 * False when a socket under Orca's short daemon directory (`/tmp/.orca-daemon-<uid>/`) is not in
 * directories private to this user; true for any other path.
 */
export declare function daemonSocketDirIsTrusted(socketPath: string): boolean;

/** Orca's error for a socket or file refused for permissions (`EPERM`, `EACCES`), else `null`. */
export declare function runtimeAccessDeniedError(
  error: Error,
  metadataPath?: string,
): RuntimeClientError | null;

/** Orca's validator of one reply frame: a success, a failure or a keepalive. */
export declare const RuntimeRpcEnvelopeSchema: {
  safeParse(frame: unknown):
    | {
        readonly success: true;
        readonly data: RuntimeRpcResponse<unknown> | RuntimeRpcKeepaliveFrame;
      }
    | { readonly success: false };
};

/** True for a keepalive frame. */
export declare function isKeepaliveFrame(frame: unknown): frame is RuntimeRpcKeepaliveFrame;

/** The longest request line, in UTF-8 bytes, Orca's local socket takes. */
export declare const MAX_LOCAL_RUNTIME_RPC_MESSAGE_BYTES: number;

/** The longest delay a Node timer takes, in milliseconds. */
export declare const MAX_TIMER_DELAY_MS: number;

/** True for a whole number of milliseconds a Node timer takes. */
export declare function isSafeTimerDelayMs(value: unknown): value is number;
