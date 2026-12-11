import { type ClassificationEntry, self } from "../../classification-row.js";

/** Classification of `orca account`, `orca auth` and `orca artifacts`, one row per command path and alias. */
export const ACCOUNTS_ROWS: readonly ClassificationEntry[] = [
  self("cli:account add", {
    reason: "Signs a managed agent account in on this machine.",
    source: "src/cli/dispatch/remote-selection-scope.ts:4; src/cli/specs/account.ts:7",
  }),
  self("cli:account list", {
    reason: "Lists this machine's managed agent accounts.",
    source: "src/cli/dispatch/remote-selection-scope.ts:4; src/cli/specs/account.ts:31",
  }),
  self("cli:account remove", {
    reason: "Alias of account rm.",
    source:
      "src/cli/dispatch/remote-selection-scope.ts:4; alias of `account rm` in src/cli/specs/account.ts:58",
  }),
  self("cli:account rm", {
    reason: "Removes a managed agent account and its data from this machine.",
    source:
      "src/cli/dispatch/remote-selection-scope.ts:4; src/cli/specs/account.ts:58 (destructive)",
  }),
  self("cli:account select", {
    reason: "Selects the account this machine's agent launches use.",
    source: "src/cli/dispatch/remote-selection-scope.ts:4; src/cli/specs/account.ts:42",
  }),
  self("cli:artifacts delete", {
    reason: "Deletes an artifact of this machine's Orca account.",
    source:
      "src/cli/dispatch/remote-selection-scope.ts:6; src/cli/specs/artifacts.ts:37 (destructive)",
  }),
  self("cli:artifacts list", {
    reason: "Lists the artifacts of this machine's Orca account.",
    source: "src/cli/dispatch/remote-selection-scope.ts:6; src/cli/specs/artifacts.ts:31",
  }),
  self("cli:artifacts rm", {
    reason: "Alias of artifacts delete.",
    source:
      "src/cli/dispatch/remote-selection-scope.ts:6; alias of `artifacts delete` in src/cli/specs/artifacts.ts:37",
  }),
  self("cli:artifacts share", {
    reason: "Publishes a file from this machine with its Orca account.",
    source: "src/cli/dispatch/remote-selection-scope.ts:6; src/cli/specs/artifacts.ts:8",
  }),
  self("cli:artifacts unshare", {
    reason: "Deletes the artifact of a file shared from this machine.",
    source:
      "src/cli/dispatch/remote-selection-scope.ts:6; src/cli/specs/artifacts.ts:23 (destructive)",
  }),
  self("cli:artifacts update", {
    reason: "Republishes a file shared from this machine's profile.",
    source: "src/cli/dispatch/remote-selection-scope.ts:6; src/cli/specs/artifacts.ts:16",
  }),
  self("cli:auth login", {
    reason: "Signs this machine's Orca in to an Orca account.",
    source: "src/cli/dispatch/remote-selection-scope.ts:5; src/cli/specs/auth.ts:7",
  }),
  self("cli:auth logout", {
    reason: "Signs this machine's Orca out of its Orca account.",
    source: "src/cli/dispatch/remote-selection-scope.ts:5; src/cli/specs/auth.ts:27",
  }),
  self("cli:auth status", {
    reason: "Shows this machine's Orca account.",
    source: "src/cli/dispatch/remote-selection-scope.ts:5; src/cli/specs/auth.ts:19",
  }),
];
