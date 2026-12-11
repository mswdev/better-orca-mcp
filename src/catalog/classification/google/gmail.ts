import { type ClassificationEntry, entry, self } from "../../classification-row.js";

/** Classification of `orca gmail` and `orca contacts`, one row per command path and alias. */
export const GMAIL_ROWS: readonly ClassificationEntry[] = [
  entry("cli:contacts find", "read", {
    reason: "Looks a person's email up by name (google.contacts.find).",
    source: "src/cli/specs/google-read.ts:78; src/cli/google/google-read.ts",
  }),
  entry("cli:gmail archive", "write", {
    reason: "Archives mail; it can be moved back (google.gmail.modify).",
    source: "src/cli/specs/google-write.ts:62; src/cli/google/google-write.ts",
  }),
  self("cli:gmail draft", {
    reason:
      "Reads or writes a caller-named file on the machine running this server through a flag the backend does not pin (--attach).",
    source:
      "src/cli/specs/google-write.ts:15; src/cli/google/google-write.ts; src/cli/google/google-write.ts:113",
  }),
  entry("cli:gmail label", "write", {
    reason: "Adds or removes Gmail labels (google.gmail.modify).",
    source: "src/cli/specs/google-write.ts:74; src/cli/google/google-write.ts",
  }),
  entry("cli:gmail mark-read", "write", {
    reason: "Marks mail read (google.gmail.modify).",
    source: "src/cli/specs/google-write.ts:90; src/cli/google/google-write.ts",
  }),
  self("cli:gmail read", {
    reason:
      "Reads or writes a caller-named file on the machine running this server through a flag the backend does not pin (--download, --out).",
    source:
      "src/cli/specs/google-read.ts:28; src/cli/google/google-read.ts; src/cli/google/google-read.ts:54",
  }),
  entry("cli:gmail search", "read", {
    reason: "Searches mail (google.gmail.search).",
    source: "src/cli/specs/google-read.ts:11; src/cli/google/google-read.ts",
  }),
  entry("cli:gmail send", "destructive", {
    reason:
      "Sends a saved draft as the account owner; sent mail cannot be recalled (google.gmail.send).",
    source: "src/cli/specs/google-write.ts:50; src/cli/google/google-write.ts",
  }),
];
