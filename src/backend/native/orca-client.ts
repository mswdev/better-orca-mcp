import * as vendored from "./vendored/orca-client.js";

/**
 * The parts of Orca's vendored client that read files, open sockets or keep state: the seam the
 * native backend reaches Orca through, so tests can stand in a hand-written fake. Pure helpers
 * (error classes, the protocol verdict, staged-reply reassembly) are imported directly where they
 * are used. Each member has the vendored function's own type (`vendored/orca-client.d.ts`).
 */
export interface OrcaClient {
  /** Points the E2EE v2 host latch at a data directory. */
  readonly configureRemoteRuntimeE2EEV2HostLatch: typeof vendored.configureRemoteRuntimeE2EEV2HostLatch;
  /** Replaces the pairing store reader's `console.warn`. */
  readonly setEnvironmentStoreWarningSink: typeof vendored.setEnvironmentStoreWarningSink;
  /** Reads the saved pairings of a data directory; never writes. */
  readonly readPersistedEnvironmentStore: typeof vendored.readPersistedEnvironmentStore;
  /** Selects one pairing by id or unique name, as the CLI's `--environment` does. */
  readonly resolveEnvironmentFromStore: typeof vendored.resolveEnvironmentFromStore;
  /** The preferred endpoint and credential of a pairing. */
  readonly getPreferredPairedRuntimeConnection: typeof vendored.getPreferredPairedRuntimeConnection;
  /** One request on its own socket. */
  readonly sendRemoteRuntimeRequestOnSocket: typeof vendored.sendRemoteRuntimeRequestOnSocket;
  /** One streaming request on its own socket. */
  readonly subscribeRemoteRuntimeTransport: typeof vendored.subscribeRemoteRuntimeTransport;
  /** The local runtime's published metadata. */
  readonly readMetadata: typeof vendored.readMetadata;
}

/** The real client: Orca's own functions from the vendored bundle. */
export const VENDORED_ORCA_CLIENT: OrcaClient = {
  configureRemoteRuntimeE2EEV2HostLatch: vendored.configureRemoteRuntimeE2EEV2HostLatch,
  setEnvironmentStoreWarningSink: vendored.setEnvironmentStoreWarningSink,
  readPersistedEnvironmentStore: vendored.readPersistedEnvironmentStore,
  resolveEnvironmentFromStore: vendored.resolveEnvironmentFromStore,
  getPreferredPairedRuntimeConnection: vendored.getPreferredPairedRuntimeConnection,
  sendRemoteRuntimeRequestOnSocket: vendored.sendRemoteRuntimeRequestOnSocket,
  subscribeRemoteRuntimeTransport: vendored.subscribeRemoteRuntimeTransport,
  readMetadata: vendored.readMetadata,
};

export type {
  PairedRuntimeConnection,
  RemoteRuntimeTransportSubscription,
  RemoteRuntimeTransportSubscriptionCallbacks,
  RuntimeCompatVerdict,
  RuntimeMetadata,
  RuntimeRpcResponse,
  RuntimeRpcSuccess,
} from "./vendored/orca-client.js";
/*
 * The pieces of Orca's local-socket client (`src/cli/runtime/connection/transport.ts`) that this
 * server's own local reader uses as they are, rather than copying them: the transport lookup, the
 * private-socket-directory check, the access-denied error, the frame validator and the limits.
 */
/*
 * Orca's pure helpers, constants and types, re-exported so the rest of the native backend reaches
 * the vendored bundle through this one module. Their documentation is in
 * `vendored/orca-client.d.ts`.
 */
export {
  AGENT_LAUNCH_RUNTIME_CAPABILITY,
  CLI_AGENT_CALLER_CLIENT_CAPABILITY,
  createStructuredAgentSessionOperationId,
  daemonSocketDirIsTrusted,
  describeRuntimeCompatBlock,
  evaluateRuntimeCompat,
  findTransport,
  isEndResult,
  isKeepaliveFrame,
  isSafeTimerDelayMs,
  MAX_LOCAL_RUNTIME_RPC_MESSAGE_BYTES,
  MAX_TIMER_DELAY_MS,
  MIN_COMPATIBLE_RUNTIME_SERVER_VERSION,
  RemoteRuntimeClientError,
  RUNTIME_PROTOCOL_VERSION,
  RUNTIME_RPC_READ_STAGED_REPLY_METHOD,
  RUNTIME_RPC_STAGED_REPLY_CLIENT_CAPABILITY,
  RuntimeClientError,
  RuntimeRpcEnvelopeSchema,
  redactOrchestrationCompatibilitySecrets,
  runtimeAccessDeniedError,
  structuredAgentSessionPayloadFingerprint,
} from "./vendored/orca-client.js";

/** How {@link readRuntimeRpcStagedReply} reads; the options this backend uses. */
export interface StagedReplyReadOptions {
  /**
   * The longest reply read, in UTF-16 code units of its JSON text, as the reply's handle counts
   * it. A longer one answers `reply_too_large` before any part is requested.
   */
  readonly maxLength?: number;
  /**
   * Parses the joined reply; Orca's own count-then-parse (`parseRemoteRuntimeJsonText`) by
   * default. Whatever it throws, the reader throws an invalid staged reply instead.
   */
  readonly parse?: (text: string) => unknown;
}

/**
 * Orca's staged-reply reader: swaps a `reply_staged` answer for the reply it names, read in
 * parts; any other answer is returned as it is. Orca's function takes an options argument
 * (`src/shared/remote-runtime/requests/runtime-rpc-staged-reply-read.ts:17-24,27-34` at the
 * pinned commit; `orca-client.js:4335` in the bundle) that the vendored declaration leaves out,
 * so it is typed here; a function of fewer parameters is assignable to this type.
 */
export const readRuntimeRpcStagedReply: <TResult>(
  response: vendored.RuntimeRpcResponse<TResult>,
  readPart: (params: unknown) => Promise<vendored.RuntimeRpcResponse<unknown>>,
  options: StagedReplyReadOptions,
) => Promise<vendored.RuntimeRpcResponse<TResult>> = vendored.readRuntimeRpcStagedReply;
