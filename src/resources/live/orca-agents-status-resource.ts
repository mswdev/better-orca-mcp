/**
 * `orca://agents/status`: the latest status of every agent on the paired targets the caller may
 * use, kept by the server's own subscriptions (each terminal agent from the tab feed, each chat
 * from the agent-session status feed). Reading it starts watching those targets; it never polls.
 */
import type { AgentStatusItem } from "../../events/agent-status-view.js";
import { UNTRUSTED_CONTENT_NOTE } from "../../policy/access/untrusted-text.js";
import { defineResource, type ResourceRead } from "../_shared/define-resource.js";
import { fitItems } from "../_shared/fit-items.js";
import { hasPairedTarget, isLiveReadError, prepareLiveRead, readRecorded } from "./live-reads.js";

/** The resource's URI. It names no target: one body covers every target the caller may use. */
export const ORCA_AGENTS_STATUS_RESOURCE_URI = "orca://agents/status";

/** The resource's name, as `resources/list` and the audit log show it. */
export const ORCA_AGENTS_STATUS_RESOURCE_NAME = "orca-agents-status";

const DESCRIPTION = [
  "The latest status of every coding agent on the paired Orca machines this client may use, kept live by the server's own",
  "subscriptions: each terminal agent (`t.<terminal handle>`) and each chat (`s.<session id>`), with its state, and under",
  "`untrusted` its worktree id (`worktreeId`, which holds a path) and last prompt and reply. `stale: true` marks an agent",
  "whose feed ended or whose Orca restarted since it was reported. Subscribe to it to be told when it changes. The local",
  "machine is never watched.",
  UNTRUSTED_CONTENT_NOTE,
].join(" ");

/** `orca://agents/status`. */
export const ORCA_AGENTS_STATUS_RESOURCE = defineResource({
  name: ORCA_AGENTS_STATUS_RESOURCE_NAME,
  uri: ORCA_AGENTS_STATUS_RESOURCE_URI,
  title: "Orca agent status",
  description: DESCRIPTION,
  read: readAgentStatus,
  isListed: hasPairedTarget,
});

/** Reads the agents the caller may see, within the output limit. */
async function readAgentStatus(read: ResourceRead): Promise<Record<string, unknown>> {
  const prepared = await prepareLiveRead(read);
  if (isLiveReadError(prepared)) {
    return { ...prepared };
  }
  const result = await readRecorded(() => prepared.journal.readAgentStatus(prepared.request));
  if (isLiveReadError(result)) {
    return { ...result };
  }
  return fitItems<AgentStatusItem>({
    items: result.agents,
    limitBytes: read.dependencies.env.ORCA_MCP_OUTPUT_LIMIT_BYTES,
    render: (agents, cut) => ({
      agents,
      ...(cut + result.omittedCount > 0 ? { omittedCount: cut + result.omittedCount } : {}),
      targets: result.targets,
    }),
  });
}
