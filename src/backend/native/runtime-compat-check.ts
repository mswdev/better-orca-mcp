import type { TargetName } from "../../fleet/target.js";
import { type CallContext, clientSafeMessage } from "../_shared/error-shaping.js";
import { OrcaBackendError } from "../errors.js";
import type { CallDeadline } from "./call-deadline.js";
import { mapOrcaFailure } from "./native-errors.js";
import {
  describeRuntimeCompatBlock,
  evaluateRuntimeCompat,
  MIN_COMPATIBLE_RUNTIME_SERVER_VERSION,
  RUNTIME_PROTOCOL_VERSION,
  type RuntimeCompatVerdict,
} from "./orca-client.js";
import type { RuntimeChannel } from "./runtime-channel.js";

/** How long a passing verdict is trusted before the next call checks again. */
export const COMPAT_VERDICT_TTL_MS = 10 * 60 * 1000;

/** The method whose result publishes a runtime's protocol versions. */
export const STATUS_METHOD = "status.get";

/** A target's last passing check. */
interface PassedCheck {
  readonly runtimeId: string;
  readonly checkedAt: number;
}

/**
 * The protocol version check. Before the first call to a target, after its runtime id changes,
 * and once a passing verdict is older than {@link COMPAT_VERDICT_TTL_MS}, it calls `status.get`
 * and runs Orca's own `evaluateRuntimeCompat` on the published versions, reading them the way
 * Orca's CLI does (its `noteVerifiedStatus`, under `src/cli/runtime/connection/`). A blocked verdict throws
 * `incompatible_protocol`, so no further call is sent.
 */
export class RuntimeCompatCheck {
  private readonly passed = new Map<TargetName, PassedCheck>();

  /**
   * @param now - The clock, in milliseconds; `performance.now` by default.
   */
  constructor(private readonly now: () => number = () => performance.now()) {}

  /**
   * Checks the target's protocol unless a fresh passing verdict is cached.
   *
   * @param channel - The target's channel.
   * @param deadline - The call's deadline.
   * @param context - The call; its target keys the cache.
   * @returns The id of the runtime that passed the check.
   * @throws OrcaBackendError `incompatible_protocol` when blocked, or the mapped failure of
   *   `status.get`.
   */
  async ensureCompatible(
    channel: RuntimeChannel,
    deadline: CallDeadline,
    context: CallContext & { readonly target: TargetName },
  ): Promise<string> {
    const cached = this.passed.get(context.target);
    if (cached !== undefined && this.now() - cached.checkedAt < COMPAT_VERDICT_TTL_MS) {
      return cached.runtimeId;
    }
    const reply = await channel.send(STATUS_METHOD, undefined, deadline);
    if (!reply.ok) {
      // Orca's error data can be large: shaping it is a step of the channel's run.
      await channel.run?.turn("error-shaping");
      throw mapOrcaFailure(reply.error, context);
    }
    const verdict = verdictFor(reply.result);
    if (verdict.kind === "blocked") {
      this.passed.delete(context.target);
      throw incompatibleProtocol(verdict, context);
    }
    this.passed.set(context.target, { runtimeId: reply._meta.runtimeId, checkedAt: this.now() });
    return reply._meta.runtimeId;
  }

  /**
   * Notes which runtime answered a call; a different one than the checked one makes the next
   * call check again.
   *
   * @param target - The target.
   * @param runtimeId - The answering runtime's id.
   */
  noteRuntimeId(target: TargetName, runtimeId: string): void {
    if (this.passed.get(target)?.runtimeId !== runtimeId) {
      this.passed.delete(target);
    }
  }

  /**
   * Drops the target's verdict, so the next call checks again; used when a connection is lost.
   *
   * @param target - The target.
   */
  forget(target: TargetName): void {
    this.passed.delete(target);
  }
}

/** Orca's verdict for a `status.get` result, reading old and new field names. */
function verdictFor(status: unknown): RuntimeCompatVerdict {
  const fields = typeof status === "object" && status !== null ? status : {};
  return evaluateRuntimeCompat({
    clientProtocolVersion: RUNTIME_PROTOCOL_VERSION,
    minCompatibleServerProtocolVersion: MIN_COMPATIBLE_RUNTIME_SERVER_VERSION,
    serverProtocolVersion: numberField(fields, "runtimeProtocolVersion", "protocolVersion"),
    serverMinCompatibleClientProtocolVersion: numberField(
      fields,
      "minCompatibleRuntimeClientVersion",
      "minCompatibleMobileVersion",
    ),
  });
}

/** The first of two fields that holds a number. */
function numberField(fields: object, name: string, fallback: string): number | undefined {
  const values = fields as Record<string, unknown>;
  const value = values[name] ?? values[fallback];
  return typeof value === "number" ? value : undefined;
}

/**
 * The error for a blocked verdict: this server's words for the code, and Orca's own description of
 * which side is too old as `orcaMessage`. That description is the vendored client's text built
 * from the versions the target reported, so it is the target's words, never this server's.
 */
function incompatibleProtocol(
  verdict: RuntimeCompatVerdict,
  context: CallContext,
): OrcaBackendError {
  return new OrcaBackendError({
    code: "incompatible_protocol",
    target: context.target,
    operation: context.operation,
    orcaMessage: clientSafeMessage(describeRuntimeCompatBlock(verdict)),
  });
}
