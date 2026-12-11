import {
  type ArgumentRule,
  type ClassificationEntry,
  entry,
  self,
} from "../../classification-row.js";

/** `--account` on a Google read: which signed-in account reads. */
const ACCOUNT_REASON =
  "Chooses which Google account signed in on the target reads (src/cli/google/google-call.ts:17-21).";

/** `--limit` on a Drive listing. */
const DRIVE_LIMIT_REASON = "How many files per page (src/cli/google/google-files.ts:109,126).";

/** `--page` on a Drive listing. */
const DRIVE_PAGE_REASON =
  "Continues from an earlier page's token (src/cli/google/google-files.ts:113,131).";

/** Which `drive list` calls only read one folder. */
const DRIVE_LIST_RULE: ArgumentRule = {
  plainFlags: [
    { name: "account", reason: ACCOUNT_REASON },
    { name: "folder", reason: "The folder to list (src/cli/google/google-files.ts:125)." },
    { name: "limit", reason: DRIVE_LIMIT_REASON },
    { name: "page", reason: DRIVE_PAGE_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `drive search` calls only read: a query, a folder and paging. */
const DRIVE_SEARCH_RULE: ArgumentRule = {
  plainFlags: [
    { name: "account", reason: ACCOUNT_REASON },
    { name: "in", reason: "Keeps files in one folder (src/cli/google/google-files.ts:113)." },
    { name: "limit", reason: DRIVE_LIMIT_REASON },
    { name: "page", reason: DRIVE_PAGE_REASON },
    { name: "query", reason: "The text to search for (src/cli/google/google-files.ts:110,113)." },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Classification of `orca drive`, one row per command path and alias. */
export const DRIVE_ROWS: readonly ClassificationEntry[] = [
  entry("cli:drive list", "read", {
    reason: "Lists a Drive folder (google.drive.list).",
    source: "src/cli/specs/google-files.ts:32; src/cli/google/google-files.ts",
    argumentRule: DRIVE_LIST_RULE,
  }),
  entry("cli:drive mkdir", "write", {
    reason: "Makes a Drive folder (google.drive.mkdir).",
    source: "src/cli/specs/google-files.ts:69; src/cli/google/google-files.ts",
  }),
  entry("cli:drive move", "write", {
    reason: "Moves a Drive file into a folder (google.drive.move).",
    source: "src/cli/specs/google-files.ts:78; src/cli/google/google-files.ts",
  }),
  self("cli:drive read", {
    reason:
      "Reads or writes a caller-named file on the machine running this server through a flag the backend does not pin (--download, --out).",
    source:
      "src/cli/specs/google-files.ts:41; src/cli/google/google-files.ts; src/cli/google/google-files.ts:147",
  }),
  entry("cli:drive search", "read", {
    reason: "Searches Drive (google.drive.search).",
    source: "src/cli/specs/google-files.ts:18; src/cli/google/google-files.ts",
    argumentRule: DRIVE_SEARCH_RULE,
  }),
  entry("cli:drive share", "destructive", {
    reason:
      "Grants people access to a Drive file and notifies them; what they saw cannot be taken back (google.drive.share).",
    source: "src/cli/specs/google-files.ts:87; src/cli/google/google-files.ts",
  }),
  self("cli:drive upload", {
    reason:
      "Reads or writes a caller-named file on the machine running this server through a flag the backend does not pin (--path).",
    source:
      "src/cli/specs/google-files.ts:56; src/cli/google/google-files.ts; src/cli/google/google-files.ts:169",
  }),
];
