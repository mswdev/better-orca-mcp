import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the host's notifications (`notifications`): the alert stream and its catch-up, desktop presence, and phone push registration. */
export const RPC_NOTIFICATION_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:notifications.getMissedSince", "read", {
    reason:
      "Returns the buffered notifications after `lastSeenSeq`, or the whole buffer when `epoch` names an earlier counter lifetime, with the current epoch. `includeDesktopSuppressed` widens the list as it does on subscribe. With `deliveredPushes` it also returns which of those pushes the host has recorded as dismissed, a lookup in memory. It changes nothing.",
    source: rpcSource(
      "notifications/notifications.ts:96",
      "src/main/runtime/push/notifications/mobile-notification-replay.ts:40-48",
      "src/main/runtime/push/notifications/runtime-mobile-notification-controller.ts:114-118",
      "src/main/runtime/push/notifications/mobile-notification-dismissal-store.ts:155-185",
    ),
  }),
  entry("rpc:notifications.pushCoverage", "read", {
    reason:
      "A paired desktop that mirrors this host's alerts asks which of its phones, named by push token digests it already holds, this host has just pushed for the same alert subject, so it can skip them. Only a paired desktop gets an answer; any other caller gets an empty list. It returns only digests the caller sent and changes nothing.",
    source: rpcSource(
      "notifications/notifications.ts:122",
      "src/main/runtime/push/push-dispatcher.ts:125-130",
      "src/main/runtime/push/push-burst-slots.ts:59-77",
    ),
  }),
  entry("rpc:notifications.registerPush", "admin", {
    reason:
      "Orca requires pairing administration. A paired phone registers its push `token` with Orca's push gateway, under its own device row (no parameter can name another), with `filter` choosing which alerts it receives. Orca stores the gateway registration on that row, and when the row was forked from an older row of the same phone holding the same token, it removes the older row's registration so the phone is not pushed twice.",
    source: rpcSource(
      "notifications/notifications.ts:129",
      "src/main/runtime/push/desktop-push-service.ts:143-207",
      "src/main/runtime/push/linked-push-anchor.ts:52-95",
    ),
  }),
  entry("rpc:notifications.reportDesktopPresence", "write", {
    reason:
      "A paired desktop reports, for its own connection, whether its user is away; Orca ignores the call from any other caller. A desktop reported present makes phone pushes that wait for the desktop to be away hold back, for every phone this host pushes to, until the report is stale or the connection closes.",
    source: rpcSource(
      "notifications/notifications.ts:115",
      "src/main/runtime/push/notifications/runtime-mobile-notification-controller.ts:146-167",
      "src/main/runtime/push/notifications/desktop-client-presence-tracker.ts:1-31",
      "src/shared/notifications/mobile-push-alert.ts:57-65",
    ),
  }),
  entry("rpc:notifications.subscribe", "read", {
    reason:
      "Streams the host's agent and terminal notifications as Orca dispatches them, starting with an event that carries the subscription id and the notification counter's epoch. `includeDesktopSuppressed` also streams the alerts Orca held back from sockets because the desktop muted them or a cooldown dropped a repeat; it only widens what this caller sees. Subscribing registers a listener and changes nothing else.",
    source: rpcSource(
      "notifications/notifications.ts:54",
      "src/main/runtime/rpc/methods/notifications/notification-stream-policy.ts:3-8",
      "src/main/runtime/push/notifications/runtime-mobile-notification-controller.ts:168-175",
    ),
  }),
  entry("rpc:notifications.testPush", "admin", {
    reason:
      "Orca requires pairing administration. Sends Orca's fixed test notification through the push gateway to the calling phone's own registration only; no parameter names a device or text.",
    source: rpcSource(
      "notifications/notifications.ts:143",
      "src/main/runtime/push/desktop-push-service.ts:133-141",
    ),
  }),
  entry("rpc:notifications.unregisterPush", "destructive", {
    reason:
      "Orca requires pairing administration. Removes the calling phone's push registration from its device row and queues its deletion at the gateway; when the row was forked from an older row of the same phone, that row's registration goes too unless another of its forks still relies on it. The phone gets no pushes until it registers again.",
    source: rpcSource(
      "notifications/notifications.ts:155",
      "src/main/runtime/push/desktop-push-service.ts:214-246",
      "src/main/runtime/push/linked-push-anchor.ts:33-95",
    ),
  }),
  entry("rpc:notifications.unsubscribe", "write", {
    reason:
      "Ends a subscription by id through the runtime's subscription registry, which checks no owner: any registered subscription of any kind can be ended, whoever opened it.",
    source: rpcSource(
      "notifications/notifications.ts:86",
      "src/main/runtime/rpc/methods/notifications/notifications.ts:86-94",
    ),
  }),
];
