/**
 * `orca://notifications`: the recent notifications Orca showed on the paired targets the caller
 * may use and has not taken back, kept by the server's own subscription to each target's
 * notification feed. Reading it starts watching those targets; it never polls.
 */
import type { JournalEvent } from "../../events/journal-types.js";
import { UNTRUSTED_CONTENT_NOTE } from "../../policy/access/untrusted-text.js";
import { defineResource, type ResourceRead } from "../_shared/define-resource.js";
import { fitItems } from "../_shared/fit-items.js";
import { hasPairedTarget, isLiveReadError, prepareLiveRead, readRecorded } from "./live-reads.js";

/** The resource's URI. It names no target: one body covers every target the caller may use. */
export const ORCA_NOTIFICATIONS_RESOURCE_URI = "orca://notifications";

/** The resource's name, as `resources/list` and the audit log show it. */
export const ORCA_NOTIFICATIONS_RESOURCE_NAME = "orca-notifications";

const DESCRIPTION = [
  "Recent notifications from the paired Orca machines this client may use (an agent finished, needs input or asks",
  "permission), newest last, without the ones Orca took back. Kept live by the server's own subscriptions; subscribe to",
  "it to be told when it changes. The local machine is never watched. Each notification's ids (`notificationId`,",
  "`worktreeId`, `paneKey`) and its title and body are under `untrusted`.",
  UNTRUSTED_CONTENT_NOTE,
].join(" ");

/** `orca://notifications`. */
export const ORCA_NOTIFICATIONS_RESOURCE = defineResource({
  name: ORCA_NOTIFICATIONS_RESOURCE_NAME,
  uri: ORCA_NOTIFICATIONS_RESOURCE_URI,
  title: "Orca notifications",
  description: DESCRIPTION,
  read: readNotifications,
  isListed: hasPairedTarget,
});

/** Reads the notifications the caller may see, the newest kept when they do not all fit. */
async function readNotifications(read: ResourceRead): Promise<Record<string, unknown>> {
  const prepared = await prepareLiveRead(read);
  if (isLiveReadError(prepared)) {
    return { ...prepared };
  }
  const result = await readRecorded(() => prepared.journal.readNotifications(prepared.request));
  if (isLiveReadError(result)) {
    return { ...result };
  }
  const newestFirst = [...result.notifications].reverse();
  return fitItems<JournalEvent>({
    items: newestFirst,
    limitBytes: read.dependencies.env.ORCA_MCP_OUTPUT_LIMIT_BYTES,
    render: (kept, omittedCount) => ({
      notifications: [...kept].reverse(),
      ...(omittedCount > 0 ? { omittedCount } : {}),
      targets: result.targets,
    }),
  });
}
