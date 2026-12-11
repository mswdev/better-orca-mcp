import type { TargetName } from "../../fleet/target.js";
import type { ConcurrencyLimiter } from "../_shared/concurrency-limiter.js";
import type { CallDeadline } from "./call-deadline.js";
import type { OrcaClient } from "./orca-client.js";
import {
  RuntimeClientError,
  type RuntimeMetadata,
  type RuntimeRpcResponse,
} from "./orca-client.js";
import { registerCredentialSecrets } from "./paired-connections.js";
import type { RuntimeChannel } from "./runtime-channel.js";

/** Replaces Orca's message, which names the metadata file's path. */
const LOCAL_RUNTIME_UNAVAILABLE_MESSAGE =
  "The local Orca runtime is not running, or its metadata cannot be read.";

/** What a {@link LocalRuntimeChannel} sends with. */
export interface LocalChannelOptions {
  readonly client: OrcaClient;
  /** Bounds how many requests the local target has in flight at once. */
  readonly limiter: ConcurrencyLimiter;
  /** The local target, as the limiter's key. */
  readonly target: TargetName;
  /** The Orca data directory whose runtime metadata names the socket and its auth token. */
  readonly orcaUserDataPath: string;
}

/**
 * Sends requests to this machine's Orca runtime over its local socket with Orca's own client
 * (`sendRequest` in `src/cli/runtime/connection/transport.ts`): newline-delimited JSON on the
 * unix socket or named pipe that the runtime publishes in its metadata, with the metadata's auth
 * token. The token is registered as a secret before use. The local socket serves single replies
 * only; it refuses streaming methods (`rpc-request-admission-prologue.ts:107-115`).
 */
export class LocalRuntimeChannel implements RuntimeChannel {
  /**
   * @param options - Client, limiter, target and data directory.
   */
  constructor(private readonly options: LocalChannelOptions) {}

  /** {@inheritDoc RuntimeChannel.send} */
  send(
    method: string,
    params: Readonly<Record<string, unknown>> | undefined,
    deadline: CallDeadline,
  ): Promise<RuntimeRpcResponse<unknown>> {
    const sendNow = () => {
      const reply = this.options.client.sendRequest<unknown>(
        this.readMetadata(),
        method,
        params,
        deadline.remainingMs(),
      );
      return untilAborted(reply, deadline.signal);
    };
    return this.options.limiter.run(this.options.target, sendNow, deadline.signal);
  }

  /** The runtime's metadata, with its auth token registered as a secret. */
  private readMetadata(): RuntimeMetadata {
    try {
      const metadata = this.options.client.readMetadata(this.options.orcaUserDataPath);
      registerCredentialSecrets(metadata);
      return metadata;
    } catch {
      throw new RuntimeClientError("runtime_unavailable", LOCAL_RUNTIME_UNAVAILABLE_MESSAGE);
    }
  }
}

/**
 * Settles with `work`, or rejects with the signal's reason once it aborts. Orca's local client
 * takes no signal, so an aborted request still runs to its own timeout; the call just stops
 * waiting for it. The signal is live here: the limiter refuses an aborted one before this runs.
 */
function untilAborted<Value>(work: Promise<Value>, signal: AbortSignal): Promise<Value> {
  work.catch(() => undefined);
  return new Promise<Value>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
