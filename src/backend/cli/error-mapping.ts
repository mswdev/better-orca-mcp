import {
  boundedOrcaCode,
  boundedOrcaData,
  type CallContext,
  clientSafeMessage,
} from "../_shared/error-shaping.js";
import { OrcaBackendError, type OrcaBackendErrorCode } from "../errors.js";
import type { CliFailure } from "./envelope.js";

/** Codes Orca uses when the runtime cannot be reached or is too busy to answer. */
const UNREACHABLE_CODES: ReadonlySet<string> = new Set([
  "runtime_unavailable",
  "remote_runtime_unavailable",
  "remote_runtime_busy",
  "runtime_busy",
  "runtime_rpc_queue_overloaded",
  "reconnecting",
]);

/** The two sentences `describeRuntimeCompatBlock` starts a protocol refusal with. */
const PROTOCOL_BLOCK_PREFIXES = [
  "This Orca client is too old for the selected server.",
  "The selected Orca server is too old for this client.",
] as const;

/** One row of the failure table: which Orca failures it matches, and what they become. */
interface FailureRule {
  /** Orca reference (pinned commit) for the codes and messages this row matches. */
  readonly source: string;
  readonly matches: (failure: CliFailure) => boolean;
  readonly code: OrcaBackendErrorCode;
  /**
   * This server's words for the failure, in place of the code's standard sentence. When set,
   * Orca's own message is dropped, not passed on under `untrusted`: it would mislead or name
   * another target.
   */
  readonly message?: string;
  /** False drops Orca's data entirely. */
  readonly keepsData: boolean;
}

/** True when the failure is `invalid_argument` and its message starts with a prefix. */
function isInvalidArgument(failure: CliFailure, prefixes: readonly string[]): boolean {
  const message = failure.message ?? "";
  return (
    failure.code === "invalid_argument" && prefixes.some((prefix) => message.startsWith(prefix))
  );
}

/** True when `incompatible_runtime` comes from the protocol gate, not a missing feature. */
function isProtocolBlock(failure: CliFailure): boolean {
  const message = failure.message ?? "";
  return (
    failure.code === "incompatible_runtime" &&
    PROTOCOL_BLOCK_PREFIXES.some((prefix) => message.startsWith(prefix))
  );
}

/** First match wins. Unmatched failures become `orca_error` with Orca's code. */
const FAILURE_RULES: readonly FailureRule[] = [
  {
    source: "src/cli/arguments/args.ts:236,245; src/cli/dispatch/dispatch.ts:40",
    matches: (failure) => isInvalidArgument(failure, ["Unknown command: ", "Missing subcommand"]),
    code: "not_supported",
    message: "The target's Orca has no such command.",
    keepsData: true,
  },
  {
    // Callers can never pass --environment, so a command that needs it cannot run here.
    source: "src/cli/arguments/flags.ts:55; src/cli/specs/environment.ts",
    matches: (failure) => isInvalidArgument(failure, ["Missing required --environment"]),
    code: "not_supported",
    message: "This command needs an environment selector, which callers cannot pass.",
    keepsData: false,
  },
  {
    // The pairing this target was built from is gone from Orca's store, or its name is shared.
    source: "src/cli/hosts/execution-host-flag.ts:282,306",
    matches: (failure) =>
      isInvalidArgument(failure, [
        "Unknown Orca server in --environment",
        "Ambiguous Orca server in --environment",
      ]),
    code: "target_unauthenticated",
    message: "No single saved pairing matches this target; list the targets again or re-pair it.",
    keepsData: false,
  },
  {
    source: "src/cli/arguments/args.ts:269; RuntimeClientError('invalid_argument') under src/cli",
    matches: (failure) => failure.code === "invalid_argument" || failure.code === "invalid_params",
    code: "invalid_arguments",
    keepsData: true,
  },
  {
    source: "src/main/runtime/rpc/dispatch/rpc-request-admission-prologue.ts:79",
    matches: (failure) => failure.code === "method_not_found",
    code: "not_supported",
    keepsData: true,
  },
  {
    source:
      "src/cli/runtime/connection/remote-runtime-compat-gate.ts:108; src/shared/remote-runtime/protocol/protocol-compat.ts:53-61",
    matches: isProtocolBlock,
    code: "incompatible_protocol",
    keepsData: true,
  },
  {
    // An older target lacks a feature, for example src/cli/terminals/terminal-send.ts:50.
    source: "RuntimeClientError('incompatible_runtime') under src/cli",
    matches: (failure) => failure.code === "incompatible_runtime",
    code: "not_supported",
    keepsData: true,
  },
  {
    // At the pin only a failed recipe-VM wake sets this code, and on this server's calls only the
    // Orca app on this machine, which the CLI asks to wake the target's VM, can answer with it:
    // the target runs local and ssh: hosts itself and relays neither
    // (src/main/runtime/rpc/server/runtime-client-relay-admission.ts:65-67). The row keys on the
    // code alone, so a later target that sent it would be described as this machine's app.
    source:
      "src/shared/remote-runtime/recipe-vm-wake.ts:36; src/main/ipc/runtime-environments/managed-orcad/runtime-environment-recipe-vm-wake.ts:144-148; src/cli/runtime/pairing/recipe-vm-wake-gate.ts:106-108",
    matches: (failure) => failure.code === "runtime_environment_wake_failed",
    code: "target_unreachable",
    message: "The Orca app on this server's machine could not wake the target's VM.",
    keepsData: false,
  },
  {
    source:
      "src/shared/remote-runtime/remote-runtime-client-error-classification.ts:7-16; src/cli/runtime/connection/transport.ts:55",
    matches: (failure) => UNREACHABLE_CODES.has(failure.code ?? ""),
    code: "target_unreachable",
    keepsData: true,
  },
  {
    source:
      "src/cli/runtime/pairing/environment-pairing-exchange.ts:53-59; src/shared/remote-runtime/remote-runtime-client-framing.ts:238",
    matches: (failure) => failure.code === "unauthorized",
    code: "target_unauthenticated",
    keepsData: true,
  },
  {
    source: "src/cli/runtime/connection/transport.ts:90",
    matches: (failure) => failure.code === "runtime_timeout" || failure.code === "timeout",
    code: "timeout",
    keepsData: true,
  },
];

/**
 * Turns an `ok: false` envelope into the backend's error. Its `message` is this server's words:
 * the row's own sentence, or the code's standard one. Orca's message, redacted at the strict level
 * and cut to {@link MAX_ORCA_MESSAGE_LENGTH}, goes in `orcaMessage` (the target's words) unless the
 * row replaced it. Orca's code is kept in `orcaCode` when it is a plain code; its data is redacted
 * at the content level and bounded.
 *
 * @param failure - The parsed failure.
 * @param context - The call it belongs to.
 * @returns The mapped error.
 */
export function mapCliFailure(failure: CliFailure, context: CallContext): OrcaBackendError {
  const rule = FAILURE_RULES.find((candidate) => candidate.matches(failure));
  const orcaData = rule?.keepsData === false ? undefined : boundedOrcaData(failure.data);
  const orcaMessage = rule?.message === undefined ? clientSafeMessage(failure.message) : undefined;
  const orcaCode = boundedOrcaCode(failure.code);
  return new OrcaBackendError({
    code: rule?.code ?? "orca_error",
    ...(rule?.message === undefined ? {} : { message: rule.message }),
    target: context.target,
    operation: context.operation,
    ...(orcaCode === undefined ? {} : { orcaCode }),
    ...(orcaMessage === undefined ? {} : { orcaMessage }),
    ...(orcaData === undefined ? {} : { orcaData }),
  });
}
