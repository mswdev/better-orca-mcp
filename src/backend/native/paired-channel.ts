import type { TargetName } from "../../fleet/target.js";
import type { ConcurrencyLimiter } from "../_shared/concurrency-limiter.js";
import type { CallDeadline } from "./call-deadline.js";
import { clientCapabilitiesFor } from "./client-capabilities.js";
import type { OrcaClient } from "./orca-client.js";
import {
  type PairedRuntimeConnection,
  RUNTIME_RPC_READ_STAGED_REPLY_METHOD,
  type RuntimeRpcResponse,
  readRuntimeRpcStagedReply,
} from "./orca-client.js";
import type { RuntimeChannel } from "./runtime-channel.js";

/** What a {@link PairedRuntimeChannel} sends with. */
export interface PairedChannelOptions {
  readonly client: OrcaClient;
  /** Bounds how many sockets one target has open at once. */
  readonly limiter: ConcurrencyLimiter;
  /** The target, as the limiter's key. */
  readonly target: TargetName;
  /** Read from the pairing store by the backend; never from a request. */
  readonly connection: PairedRuntimeConnection;
}

/**
 * Sends requests to a paired runtime, one socket per request, the way Orca's own client does
 * (`sendRemoteRuntimeRequestOnSocket`). Every socket declares the capabilities of the method it
 * carries ({@link clientCapabilitiesFor}), passes no orchestration envelope, and waits for a slot in the target's dial limit. A reply
 * over 4 MiB arrives staged and is read back in parts with Orca's own reader, each part on its own
 * socket under the same deadline. Orca's client errors keep their `pairingStage`.
 */
export class PairedRuntimeChannel implements RuntimeChannel {
  /**
   * @param options - Client, limiter, target and connection.
   */
  constructor(private readonly options: PairedChannelOptions) {}

  /** {@inheritDoc RuntimeChannel.send} */
  async send(
    method: string,
    params: Readonly<Record<string, unknown>> | undefined,
    deadline: CallDeadline,
  ): Promise<RuntimeRpcResponse<unknown>> {
    const reply = await this.dial(method, params, deadline);
    return readRuntimeRpcStagedReply(reply, (partParams) =>
      this.dial(RUNTIME_RPC_READ_STAGED_REPLY_METHOD, partParams, deadline),
    );
  }

  /** One request on its own socket, once the target has a free slot. */
  private dial(
    method: string,
    params: unknown,
    deadline: CallDeadline,
  ): Promise<RuntimeRpcResponse<unknown>> {
    const { client, connection, limiter, target } = this.options;
    const sendOnSocket = () =>
      client.sendRemoteRuntimeRequestOnSocket<unknown>(
        connection,
        method,
        params,
        deadline.remainingMs(),
        undefined,
        undefined,
        deadline.signal,
        clientCapabilitiesFor(method),
      );
    return limiter.run(target, sendOnSocket, deadline.signal);
  }
}
