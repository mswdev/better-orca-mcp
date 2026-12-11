import {
  AGENT_LAUNCH_RUNTIME_CAPABILITY,
  CLI_AGENT_CALLER_CLIENT_CAPABILITY,
  RUNTIME_RPC_STAGED_REPLY_CLIENT_CAPABILITY,
} from "./orca-client.js";

/**
 * The client capabilities the native backend declares in every socket's auth frame: calls,
 * staged-reply part reads, the protocol check's `status.get` and subscriptions alike. Orca's
 * transport always adds its own base list (`remoteRuntimeClientCapabilities` in
 * `src/shared/remote-runtime/remote-runtime-client-capabilities.ts`), which no caller can drop;
 * the entries below are the ones this server chooses. Orca references are at the pinned commit.
 *
 * - `rpc.staged-reply.v1`: a reply over 4 MiB (`REMOTE_RUNTIME_MAX_OUTBOUND_JSON_BYTES`) is
 *   staged for reading in parts instead of failing with `reply_too_large`
 *   (`stagerFor`, `src/main/runtime/rpc/server/runtime-rpc-staged-replies.ts:216`).
 * - `caller.orca-cli.v1`: the server records the caller as `{ kind: "paired-device", agent: true }`
 *   (`src/main/runtime/rpc/callers/rpc-caller-identity.ts:40`). Without it a paired caller counts
 *   as the person who owns the device: it could answer worker approvals as that person
 *   (`isPersonCaller`, `src/main/runtime/rpc/methods/orchestration/access/worker-approval-access.ts`)
 *   and take pages or tabs back from agents. This server acts for an agent, so it says so and
 *   fails closed.
 * - `agent.launch.v2`: `agent.launch` from a paired runtime client is refused with
 *   `agent_launch_unsupported` without it (`supportsAgentLaunch`,
 *   `src/main/runtime/rpc/methods/agent-launch/agent-launch-target-authorization.ts:28-35`). On
 *   attach the server also marks agent launching ready
 *   (`src/main/runtime/rpc/server/runtime-rpc-lifecycle.ts:288`).
 *
 * Not declared: `agent-session.rename-only.v1`, which lets a runtime client rename chats without
 * structured-session support (`requireRenameStructuredHost`, under
 * `src/main/runtime/rpc/methods/structured-sessions/creation/`),
 * and the structured-session read capabilities the CLI adds for `agent read`; no chat operation
 * uses this backend yet. The repository-search, waiting-item and wait-ended capabilities the CLI
 * also lists are already in Orca's base list.
 */
export const NATIVE_CLIENT_CAPABILITIES: readonly string[] = [
  RUNTIME_RPC_STAGED_REPLY_CLIENT_CAPABILITY,
  CLI_AGENT_CALLER_CLIENT_CAPABILITY,
  AGENT_LAUNCH_RUNTIME_CAPABILITY,
];
