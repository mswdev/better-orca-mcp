import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of `orca docs` and `orca sheets`, one row per command path and alias. */
export const DOCS_ROWS: readonly ClassificationEntry[] = [
  entry("cli:docs append", "write", {
    reason: "Appends to a Google Doc (google.docs.append).",
    source: "src/cli/specs/google-files.ts:124; src/cli/google/google-files.ts",
  }),
  entry("cli:docs comment", "write", {
    reason: "Comments on a Google Doc as the account owner (google.docs.comment).",
    source: "src/cli/specs/google-files.ts:156; src/cli/google/google-files.ts",
  }),
  entry("cli:docs create", "write", {
    reason: "Creates a Google Doc (google.docs.create).",
    source: "src/cli/specs/google-files.ts:114; src/cli/google/google-files.ts",
  }),
  entry("cli:docs read", "read", {
    reason: "Reads a Google Doc (google.docs.read).",
    source: "src/cli/specs/google-files.ts:101; src/cli/google/google-files.ts",
  }),
  entry("cli:docs replace", "write", {
    reason:
      "Replaces text in a Google Doc, directly or as suggestions; the doc's history keeps the old text (google.docs.replace).",
    source: "src/cli/specs/google-files.ts:137; src/cli/google/google-files.ts",
  }),
  entry("cli:sheets append", "write", {
    reason: "Appends rows to a Google Sheet (google.sheets.append).",
    source: "src/cli/specs/google-files.ts:205; src/cli/google/google-files.ts",
  }),
  entry("cli:sheets create", "write", {
    reason: "Creates a Google Sheet (google.sheets.create).",
    source: "src/cli/specs/google-files.ts:169; src/cli/google/google-files.ts",
  }),
  entry("cli:sheets read", "read", {
    reason: "Reads Google Sheet cells (google.sheets.read).",
    source: "src/cli/specs/google-files.ts:178; src/cli/google/google-files.ts",
  }),
  entry("cli:sheets upsert", "write", {
    reason: "Updates or adds a row in a Google Sheet (google.sheets.upsert).",
    source: "src/cli/specs/google-files.ts:217; src/cli/google/google-files.ts",
  }),
  entry("cli:sheets write", "write", {
    reason:
      "Overwrites cells in a Google Sheet; the sheet's version history keeps the old values (google.sheets.write).",
    source: "src/cli/specs/google-files.ts:193; src/cli/google/google-files.ts",
  }),
];
