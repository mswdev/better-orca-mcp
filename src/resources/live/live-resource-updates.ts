/**
 * Tells subscribed clients that a live resource changed, at most once per resource per interval:
 * the journal can store many events a second, and a client re-reads the whole resource on each
 * update. The timer it starts only publishes a notification; it never calls Orca.
 */
import type { EventJournal, JournalFeed } from "../../events/event-journal.js";
import type { ResourceChangePublisher } from "../_shared/resource-context.js";
import { ORCA_AGENTS_STATUS_RESOURCE_URI } from "./orca-agents-status-resource.js";
import { ORCA_NOTIFICATIONS_RESOURCE_URI } from "./orca-notifications-resource.js";

/** The shortest time between two updates of one resource. */
export const LIVE_UPDATE_INTERVAL_MS = 1000;

/** The resource each feed of the journal changes. */
const URI_OF_FEED: Readonly<Record<JournalFeed, string>> = {
  agents: ORCA_AGENTS_STATUS_RESOURCE_URI,
  notifications: ORCA_NOTIFICATIONS_RESOURCE_URI,
};

/** What the updates are made from. */
export interface LiveUpdateOptions {
  readonly journal: EventJournal;
  readonly publisher: ResourceChangePublisher;
  /** The shortest time between two updates of one resource; {@link LIVE_UPDATE_INTERVAL_MS} by default. */
  readonly intervalMs?: number;
}

/**
 * Publishes `resourceUpdated` for a live resource once its feed changed, coalescing the changes
 * of one interval into one update sent at its end.
 *
 * @param options - The journal, the publisher and the interval.
 * @returns A function that stops the updates and clears any pending one.
 */
export function startLiveResourceUpdates(options: LiveUpdateOptions): () => void {
  const intervalMs = options.intervalMs ?? LIVE_UPDATE_INTERVAL_MS;
  const pending = new Map<JournalFeed, NodeJS.Timeout>();
  const stopListening = options.journal.onChange((feed) => {
    if (pending.has(feed)) {
      return;
    }
    const timer = setTimeout(() => {
      pending.delete(feed);
      options.publisher.resourceUpdated(URI_OF_FEED[feed]);
    }, intervalMs);
    timer.unref();
    pending.set(feed, timer);
  });
  return () => {
    stopListening();
    for (const timer of pending.values()) {
      clearTimeout(timer);
    }
    pending.clear();
  };
}
