import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of webhooks (`webhooks`). The Orca cloud keeps each hook and its calls; reads go to it with this host's Orca account. A hook's URL is half a credential (the CLI never prints it, `src/cli/webhooks/webhooks.ts:24`), so a method that returns it is admin, like one that returns the key. */
export const RPC_WEBHOOKS_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:webhooks.call", "read", {
    reason:
      "Shows one call a webhook received, as the Orca cloud kept it with the hook's key scrubbed out, fenced as the caller's words; changes nothing.",
    source: rpcSource(
      "webhooks.ts:54",
      "src/main/webhooks/webhook-call-inspection.ts:23",
      "src/shared/connector-webhook-routes.ts:71",
    ),
  }),
  entry("rpc:webhooks.calls", "read", {
    reason:
      "Lists a webhook's recent calls from the Orca cloud's log, with what this host did with each; changes nothing.",
    source: rpcSource("webhooks.ts:47", "src/main/webhooks/webhook-host-service.ts:270"),
  }),
  entry("rpc:webhooks.card", "admin", {
    reason:
      "Shows a webhook and its last call; the answer holds the hook's URL, which the CLI withholds as half a credential.",
    source: rpcSource(
      "webhooks.ts:40",
      "src/main/webhooks/webhook-host-service.ts:262",
      "src/shared/rpc-contract/webhooks-params.ts:119",
      "src/cli/webhooks/webhooks.ts:24",
    ),
  }),
  entry("rpc:webhooks.check", "read", {
    reason:
      "Sorts the calls the Orca cloud still keeps by the given filters or the hook's own, fetching their bodies; changes nothing.",
    source: rpcSource("webhooks.ts:61", "src/main/webhooks/webhook-call-inspection.ts:42"),
  }),
  entry("rpc:webhooks.delete", "destructive", {
    reason:
      "Deletes a webhook: the Orca cloud drops it, and its automation goes too when nothing else starts it.",
    source: rpcSource("webhooks.ts:88", "src/main/webhooks/webhook-hooks.ts:59"),
  }),
  entry("rpc:webhooks.list", "admin", {
    reason:
      "Lists a bot's webhooks; each holds the hook's URL, which the CLI withholds as half a credential.",
    source: rpcSource(
      "webhooks.ts:33",
      "src/main/webhooks/webhook-host-service.ts:248",
      "src/shared/rpc-contract/webhooks-params.ts:119",
      "src/cli/webhooks/webhooks.ts:24",
    ),
  }),
  entry("rpc:webhooks.pause", "write", {
    reason: "Pauses or resumes a webhook's automation, and so the hook.",
    source: rpcSource("webhooks.ts:76", "src/shared/rpc-contract/webhooks-params.ts:76"),
  }),
  entry("rpc:webhooks.reveal", "admin", {
    reason:
      "Returns a webhook's key and its full URL, a credential; Orca keeps it to its own UI and no CLI command calls it.",
    source: rpcSource("webhooks.ts:102", "src/main/webhooks/webhook-host-service.ts:295"),
  }),
  entry("rpc:webhooks.rotate", "destructive", {
    reason:
      "Gives a webhook a new key; with `stopNow` the old key fails at once and the calls still queued under it are cancelled, so senders break and those calls are lost.",
    source: rpcSource(
      "webhooks.ts:109",
      "src/main/webhooks/webhook-host-service.ts:319",
      "src/shared/rpc-contract/webhooks-params.ts:80",
    ),
  }),
  entry("rpc:webhooks.sample", "exec", {
    reason:
      "Has the Orca cloud send the webhook a sample call, which this host takes like any call and runs the hook's automation and its agent on.",
    source: rpcSource(
      "webhooks.ts:68",
      "src/main/webhooks/webhook-host-service.ts:314",
      "src/main/webhooks/webhook-call-runs.ts:106",
    ),
  }),
  entry("rpc:webhooks.secret", "admin", {
    reason:
      "Sets the signing secret a webhook's calls must carry, pasted or generated; a generated one comes back once.",
    source: rpcSource(
      "webhooks.ts:116",
      "src/main/webhooks/webhook-host-service.ts:327",
      "src/shared/connector-webhook-routes.ts:63",
    ),
  }),
];
