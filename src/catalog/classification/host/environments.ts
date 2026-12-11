import { type ClassificationEntry, entry, self } from "../../classification-row.js";

/** Classification of `orca environment`, `orca host`, `orca pair`, `orca serve` and `orca vm`, one row per command path and alias. */
export const ENVIRONMENTS_ROWS: readonly ClassificationEntry[] = [
  self("cli:environment add", {
    reason: "Writes a new pairing into this machine's environment store.",
    source: "src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/environment.ts:52",
  }),
  self("cli:environment cancel-stop", {
    reason: "Withdraws a pending stop of a server this machine manages.",
    source: "src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/managed-server.ts:87",
  }),
  self("cli:environment forget", {
    reason: "Unlinks a managed server from this machine's store.",
    source:
      "src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/managed-server.ts:71 (destructive)",
  }),
  self("cli:environment list", {
    reason: "Lists this machine's saved pairings.",
    source: "src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/environment.ts:59",
  }),
  self("cli:environment recover", {
    reason: "Finishes or undoes an interrupted change to a managed server.",
    source: "src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/managed-server.ts:40",
  }),
  self("cli:environment rm", {
    reason: "Removes a saved pairing from this machine's store.",
    source:
      "src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/environment.ts:74 (destructive)",
  }),
  self("cli:environment rollback", {
    reason: "Rolls a server this machine manages back a version.",
    source:
      "src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/managed-server.ts:32 (destructive)",
  }),
  self("cli:environment show", {
    reason: "Shows one of this machine's saved pairings.",
    source: "src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/environment.ts:68",
  }),
  self("cli:environment status", {
    reason: "Shows a server this machine manages.",
    source: "src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/managed-server.ts:11",
  }),
  self("cli:environment stop", {
    reason: "Stops and unlinks a server this machine manages.",
    source:
      "src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/managed-server.ts:56 (destructive)",
  }),
  self("cli:environment update", {
    reason: "Updates a server this machine manages.",
    source: "src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/managed-server.ts:19",
  }),
  self("cli:host list", {
    reason: "Lists the machines this machine's Orca can target.",
    source: "src/cli/dispatch/remote-selection-scope.ts:9; src/cli/specs/environment.ts:18",
  }),
  entry("cli:host name", "admin", {
    reason:
      "Sets the runtime's machine name in its settings; it honours --environment, so it is not self.",
    source:
      "src/cli/specs/environment.ts:7; src/cli/hosts/environment.ts:33 (calls settings.update on the selected runtime)",
  }),
  self("cli:host rm", {
    reason: "Removes a saved SSH target from this machine's Orca.",
    source:
      "src/cli/dispatch/remote-selection-scope.ts:11; src/cli/specs/environment.ts:36 (destructive)",
  }),
  self("cli:pair", {
    reason: "Creates a pairing offer on this machine's Orca.",
    source:
      "src/cli/specs/pair.ts:6; src/main/runtime/rpc/methods/pairing/pairing.ts:51 (pairing-admin, never granted to a paired client)",
  }),
  self("cli:pair devices", {
    reason: "Lists the devices paired with this machine's Orca.",
    source: "src/cli/specs/pair.ts:38; src/cli/server/pair.ts:77 (requirePairingOwner)",
  }),
  self("cli:pair revoke", {
    reason: "Revokes a device paired with this machine's Orca.",
    source:
      "src/cli/specs/pair.ts:45 (destructive); src/cli/server/pair.ts:77 (requirePairingOwner)",
  }),
  self("cli:serve", {
    reason: "Starts an Orca runtime server on this machine.",
    source: "src/cli/dispatch/remote-selection-scope.ts:12; src/cli/specs/serve.ts:6",
  }),
  self("cli:serve reset-identity", {
    reason: "Gives this machine's Orca server a new pairing identity.",
    source: "src/cli/dispatch/remote-selection-scope.ts:12; src/cli/specs/serve.ts:70",
  }),
  self("cli:serve restore resume", {
    reason: "Resumes this machine's paused terminal restores.",
    source: "src/cli/dispatch/remote-selection-scope.ts:12; src/cli/specs/serve.ts:58",
  }),
  self("cli:serve service install", {
    reason: "Installs a background Orca server service on this machine.",
    source: "src/cli/dispatch/remote-selection-scope.ts:12; src/cli/specs/serve.ts:82",
  }),
  self("cli:serve service status", {
    reason: "Shows this machine's Orca server service.",
    source: "src/cli/dispatch/remote-selection-scope.ts:12; src/cli/specs/serve.ts:110",
  }),
  self("cli:serve service uninstall", {
    reason: "Removes this machine's Orca server service.",
    source: "src/cli/dispatch/remote-selection-scope.ts:12; src/cli/specs/serve.ts:120",
  }),
  self("cli:vm env doctor", {
    reason: "Checks this machine's per-workspace environment.",
    source: "src/cli/dispatch/remote-selection-scope.ts:17; src/cli/specs/vm-env.ts:6",
  }),
  self("cli:vm recipe doctor", {
    reason: "Validates an environment recipe on this machine.",
    source: "src/cli/dispatch/remote-selection-scope.ts:17; src/cli/specs/vm.ts:6",
  }),
];
