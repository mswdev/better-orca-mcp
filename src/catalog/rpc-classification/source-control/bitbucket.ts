import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the Bitbucket connection (`bitbucket`): the credential the runtime uses for Bitbucket, stored on the host. */
export const RPC_BITBUCKET_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:bitbucket.connect", "admin", {
    reason: "Saves a Bitbucket credential and its server address on the host.",
    source: rpcSource("source-control/bitbucket/bitbucket.ts:13"),
  }),
  entry("rpc:bitbucket.disconnect", "destructive", {
    reason: "Deletes the stored Bitbucket credential, which Orca cannot recover.",
    source: rpcSource("source-control/bitbucket/bitbucket.ts:27"),
  }),
  entry("rpc:bitbucket.status", "read", {
    reason:
      "Shows whether Bitbucket is connected, its account, sign-in mode and server address; never the secret.",
    source: rpcSource("source-control/bitbucket/bitbucket.ts:38"),
  }),
];
