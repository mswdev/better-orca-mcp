import { type ClassificationEntry, self } from "../../classification-row.js";

/** Classification of `orca google`, one row per command path and alias. */
export const GOOGLE_ACCOUNT_ROWS: readonly ClassificationEntry[] = [
  self("cli:google bot", {
    reason: "Changes which Google accounts this machine's bots use.",
    source: "src/cli/specs/google.ts:92; src/cli/google/google.ts:33",
  }),
  self("cli:google client export", {
    reason: "Saves this machine's Google client as a file.",
    source: "src/cli/specs/google.ts:36; src/cli/google/google.ts:33",
  }),
  self("cli:google client import", {
    reason: "Adds a Google client to this machine.",
    source: "src/cli/specs/google.ts:23; src/cli/google/google.ts:33",
  }),
  self("cli:google connect", {
    reason: "Signs a Google account in on this machine.",
    source: "src/cli/specs/google.ts:48; src/cli/google/google.ts:33",
  }),
  self("cli:google default", {
    reason: "Shows or sets this machine's default Google account.",
    source: "src/cli/specs/google.ts:79; src/cli/google/google-default-account.ts:11",
  }),
  self("cli:google disconnect", {
    reason: "Removes a Google account from this machine.",
    source: "src/cli/specs/google.ts:66; src/cli/google/google.ts:33",
  }),
  self("cli:google status", {
    reason: "Shows this machine's Google client and accounts.",
    source:
      "src/cli/specs/google.ts:10; src/cli/google/google.ts:33 (prepare rejects remote selection)",
  }),
];
