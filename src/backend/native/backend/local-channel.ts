import type { TargetName } from "../../../fleet/target.js";
import type { AnswerAccount } from "../../_shared/answer-budget.js";
import type { AnswerSlots } from "../../_shared/answer-slots.js";
import type { AnswerRun } from "../../_shared/answer-turns.js";
import type { ConcurrencyLimiter } from "../../_shared/concurrency-limiter.js";
import type { CallDeadline } from "../call-deadline.js";
import type { OrcaClient } from "../orca-client.js";
import {
  RuntimeClientError,
  type RuntimeMetadata,
  type RuntimeRpcResponse,
} from "../orca-client.js";
import { registerCredentialSecrets } from "../paired-connections.js";
import { holdToSend, type RuntimeChannel } from "../runtime-channel.js";
import {
  type LocalReplyLimits,
  type LocalSender,
  sendLocalRequest,
} from "./local-socket-request.js";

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
  /** The server's slots for large answers, shared with the other paths. */
  readonly slots: AnswerSlots;
  /** How long a reply may be, and what it may hold; the defaults outside tests. */
  readonly limits?: LocalReplyLimits;
  /** Sends one request; {@link sendLocalRequest} outside tests. */
  readonly send?: LocalSender;
  /**
   * The call's answer turns: the reply is parsed in the call's turn, and the target's slot is kept
   * until the run closes. Every channel has one; a protocol check has a run of its own.
   */
  readonly run: AnswerRun;
  /** The run's account in the server's budget for answer text: each whole line is charged to it. */
  readonly account: AnswerAccount;
}

/**
 * Sends requests to this machine's Orca runtime over its local socket: newline-delimited JSON on
 * the unix socket or named pipe that the runtime publishes in its metadata, with the metadata's
 * auth token, which is registered as a secret before use. The reply is read by this server's own
 * bounded reader ({@link sendLocalRequest}) in place of Orca's `sendRequest`, which reads a reply
 * of any size. The local socket serves single replies only; it refuses streaming methods
 * (`rpc-request-admission-prologue.ts:107-115`), so there is no local subscription to bound.
 */
export class LocalRuntimeChannel implements RuntimeChannel {
  /** {@inheritDoc RuntimeChannel.run} */
  get run(): AnswerRun {
    return this.options.run;
  }

  /**
   * @param options - Client, limiter, target and data directory.
   */
  constructor(private readonly options: LocalChannelOptions) {}

  /**
   * {@inheritDoc RuntimeChannel.send}
   *
   * The target's slot is kept until the call's run closes, as a paired call's is: the next call is
   * not sent until an answer already here has run its steps, so the answers parsed and waiting
   * for their turns are at most the slots.
   */
  async send(
    method: string,
    params: Readonly<Record<string, unknown>> | undefined,
    deadline: CallDeadline,
  ): Promise<RuntimeRpcResponse<unknown>> {
    const { slots, limits, run, account, send = sendLocalRequest } = this.options;
    const release = await holdToSend(this.options.limiter, this.options.target, deadline);
    try {
      const reply = await send({ metadata: this.readMetadata(), method, params }, deadline, {
        slots,
        limits,
        target: this.options.target,
        run,
        account,
      });
      run.keep(release);
      return reply;
    } catch (error) {
      release();
      throw error;
    }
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
