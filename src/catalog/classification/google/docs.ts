import { type ArgumentRule, type ClassificationEntry, entry } from "../../classification-row.js";

/** `--account` on a Google read: which signed-in account reads. */
const ACCOUNT_REASON =
  "Chooses which Google account signed in on the target reads (src/cli/google/google-call.ts:17-21).";

/** Which `docs read` calls only read one document. */
const DOCS_READ_RULE: ArgumentRule = {
  plainFlags: [
    { name: "account", reason: ACCOUNT_REASON },
    {
      name: "offset",
      reason: "Where in the document to continue reading (src/cli/google/google-files.ts:212-216).",
    },
    { name: "ref", reason: "The document to read (src/cli/google/google-files.ts:215)." },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `sheets read` calls only read one spreadsheet. */
const SHEETS_READ_RULE: ArgumentRule = {
  plainFlags: [
    { name: "account", reason: ACCOUNT_REASON },
    {
      name: "range",
      reason: "The cells to read (src/cli/google/google-files.ts:268).",
    },
    { name: "ref", reason: "The spreadsheet to read (src/cli/google/google-files.ts:267)." },
    { name: "tab", reason: "The sheet tab to read (src/cli/google/google-files.ts:268)." },
  ],
  otherFlags: [],
  otherwise: "write",
};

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
    argumentRule: DOCS_READ_RULE,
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
    argumentRule: SHEETS_READ_RULE,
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
