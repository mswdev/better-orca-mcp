import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the runtime's saved SSH connections (`ssh`). */
export const RPC_SSH_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:ssh.addTarget", "admin", {
    reason:
      "Adds a saved SSH connection, which can name an identity file and a proxy command the runtime runs to connect.",
    source: rpcSource("ssh/ssh.ts:153"),
  }),
  entry("rpc:ssh.browseDir", "write", {
    reason:
      "Lists a caller-named folder on a saved SSH connection the runtime already holds, reaching that host; it opens no connection and returns names only.",
    source: rpcSource("ssh/ssh.ts:196", "src/main/ssh/filesystem/ssh-remote-directory-browse.ts:9"),
  }),
  entry("rpc:ssh.connect", "admin", {
    reason: "Connects to a saved SSH connection with the runtime's own keys and agent.",
    source: rpcSource("ssh/ssh.ts:105"),
  }),
  entry("rpc:ssh.getState", "read", {
    reason: "Reports a saved SSH connection's state.",
    source: rpcSource("ssh/ssh.ts:96"),
  }),
  entry("rpc:ssh.listEditableTargets", "admin", {
    reason:
      "Lists saved SSH connections with their addresses, users, identity files, jump hosts and proxy commands, which Orca keeps out of its display-only listings.",
    source: rpcSource("ssh/ssh.ts:146"),
  }),
  entry("rpc:ssh.listRemovedTargetLabels", "read", {
    reason: "Lists the labels of removed SSH connections.",
    source: rpcSource("ssh/ssh.ts:138"),
  }),
  entry("rpc:ssh.listTargetSummaries", "read", {
    reason: "Lists saved SSH connections by display name only.",
    source: rpcSource("ssh/ssh.ts:130"),
  }),
  entry("rpc:ssh.listTargets", "read", {
    reason: "Lists saved SSH connections by display name only.",
    source: rpcSource("ssh/ssh.ts:122"),
  }),
  entry("rpc:ssh.removeTarget", "destructive", {
    reason:
      "Removes a saved SSH connection and disconnects it; its address, jump chain and settings are gone.",
    source: rpcSource("ssh/ssh.ts:186"),
  }),
  entry("rpc:ssh.updateTarget", "admin", {
    reason:
      "Replaces a saved SSH connection's settings, including its identity file and proxy command.",
    source: rpcSource("ssh/ssh.ts:169"),
  }),
];
