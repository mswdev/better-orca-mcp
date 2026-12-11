import { type ClassificationEntry, entry, self } from "../../classification-row.js";

/** Classification of `orca drive`, one row per command path and alias. */
export const DRIVE_ROWS: readonly ClassificationEntry[] = [
  entry("cli:drive list", "read", {
    reason: "Lists a Drive folder (google.drive.list).",
    source: "src/cli/specs/google-files.ts:32; src/cli/google/google-files.ts",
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
