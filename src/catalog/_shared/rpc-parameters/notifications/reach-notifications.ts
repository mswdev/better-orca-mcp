import { type RpcParameterReach, valueReach } from "../reach-row.js";

/** What the parameters of the runtime's notification methods reach, by method, then by parameter. */
export const RPC_NOTIFICATION_PARAMETER_REACH: readonly RpcParameterReach[] = [
  valueReach("notifications.registerPush", "token", {
    kind: "secret",
    detail:
      "the calling phone's push token, which Orca hands to its push gateway; it keeps only the token's digest, on the phone's own device row",
    source:
      "src/main/runtime/push/desktop-push-service.ts:186-199; src/main/runtime/push/linked-push-anchor.ts:12-31",
  }),
];
