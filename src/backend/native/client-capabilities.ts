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
 * `src/main/runtime/rpc/methods/structured-sessions/creation/`). The structured-session
 * capability is declared only for the chat methods, by {@link clientCapabilitiesFor}. The
 * repository-search, waiting-item and wait-ended capabilities the CLI also lists are already in
 * Orca's base list.
 */
export const NATIVE_CLIENT_CAPABILITIES: readonly string[] = [
  RUNTIME_RPC_STAGED_REPLY_CLIENT_CAPABILITY,
  CLI_AGENT_CALLER_CLIENT_CAPABILITY,
  AGENT_LAUNCH_RUNTIME_CAPABILITY,
];

/**
 * The capability a paired client declares to reach Orca's chats (structured agent sessions):
 * `STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY`
 * (`src/shared/agent-session/capabilities/agent-session-runtime-capabilities.ts:41`). Without it
 * a paired caller's `agentSession.*` call or stream is refused with
 * `structured_agent_session_unsupported` (`requireStructuredCapability`,
 * `src/main/runtime/rpc/methods/structured-sessions/creation/structured-agent-session-gate.ts:26`;
 * `supportsStructuredAgentSessions`,
 * `src/main/runtime/rpc/methods/structured-sessions/structured-agent-session-policy.ts:28`). The
 * local socket is exempt: Orca sets no client kind there.
 */
export const STRUCTURED_SESSION_CAPABILITY = "agent-session.structured.v1";

/** The method family that declares {@link STRUCTURED_SESSION_CAPABILITY}: Orca's chat methods. */
export const STRUCTURED_SESSION_METHOD_PREFIX = "agentSession.";

/** {@link NATIVE_CLIENT_CAPABILITIES} with the structured-session capability. */
const STRUCTURED_SESSION_CLIENT_CAPABILITIES: readonly string[] = [
  ...NATIVE_CLIENT_CAPABILITIES,
  STRUCTURED_SESSION_CAPABILITY,
];

/**
 * The capabilities one socket declares, by the method it carries. Each socket carries one call or
 * one subscription, so what it declares lasts only as long as that request.
 *
 * A chat method (`agentSession.*`, the call and the stream alike) adds
 * {@link STRUCTURED_SESSION_CAPABILITY}. Orca's own CLI does the same, only for the requests that
 * reach chats, so other commands keep how they launch chats (`clientCapabilitiesFor`,
 * `src/cli/runtime/connection/websocket-transport.ts:53-69`). The per-agent capabilities the CLI
 * also adds there are not declared: Orca still refuses this client a `pi` chat, and leaves Claude
 * and other registered agents' chats out of restart offers (`clientRendersStructuredAgent`,
 * `structured-agent-session-policy.ts:38-58`). Every other method declares
 * {@link NATIVE_CLIENT_CAPABILITIES} exactly.
 *
 * @param method - The runtime method the socket carries.
 * @returns The capabilities to declare.
 * @example clientCapabilitiesFor("agentSession.history") // [...NATIVE_CLIENT_CAPABILITIES, "agent-session.structured.v1"]
 */
export function clientCapabilitiesFor(method: string): readonly string[] {
  return method.startsWith(STRUCTURED_SESSION_METHOD_PREFIX)
    ? STRUCTURED_SESSION_CLIENT_CAPABILITIES
    : NATIVE_CLIENT_CAPABILITIES;
}
