import { type ArgumentRule, type ClassificationEntry, entry } from "../../classification-row.js";

/** `--account` on a Google read: which signed-in account reads. */
const ACCOUNT_REASON =
  "Chooses which Google account signed in on the target reads (src/cli/google/google-call.ts:17-21).";

/** Which `contacts find` calls only read. */
const CONTACTS_FIND_RULE: ArgumentRule = {
  plainFlags: [
    { name: "account", reason: ACCOUNT_REASON },
    {
      name: "query",
      reason: "The name or address to look up (src/cli/google/google-read.ts:111).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `gmail search` calls only read: a query and paging; nothing is marked read. */
const GMAIL_SEARCH_RULE: ArgumentRule = {
  plainFlags: [
    { name: "account", reason: ACCOUNT_REASON },
    { name: "limit", reason: "How many threads per page (src/cli/google/google-read.ts:35,40)." },
    {
      name: "page",
      reason: "Continues from an earlier page's token (src/cli/google/google-read.ts:34,39).",
    },
    {
      name: "query",
      reason:
        "The Gmail search; listing results marks nothing read (src/cli/google/google-read.ts:33-38).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** `gmail read` reads a message unless a flag saves an attachment to the CLI's machine. */
const GMAIL_READ_RULE: ArgumentRule = {
  plainFlags: [
    { name: "ref", reason: "The message or thread to read (google-read.ts:66)." },
    { name: "offset", reason: "Where in the text to start (google-read.ts:67)." },
    { name: "account", reason: ACCOUNT_REASON },
  ],
  otherFlags: [
    {
      name: "download",
      reason:
        "Saves an attachment on the machine running the CLI, under its own name when --out is absent (google-read.ts:45,54).",
    },
    {
      name: "out",
      reason: "Names the path the attachment is saved to on the CLI's machine (google-read.ts:54).",
    },
  ],
  otherwise: "exec",
};

/** Classification of `orca gmail` and `orca contacts`, one row per command path and alias. */
export const GMAIL_ROWS: readonly ClassificationEntry[] = [
  entry("cli:contacts find", "read", {
    reason: "Looks a person's email up by name (google.contacts.find).",
    source: "src/cli/specs/google-read.ts:78; src/cli/google/google-read.ts",
    argumentRule: CONTACTS_FIND_RULE,
  }),
  entry("cli:gmail archive", "write", {
    reason: "Archives mail; it can be moved back (google.gmail.modify).",
    source: "src/cli/specs/google-write.ts:62; src/cli/google/google-write.ts",
  }),
  entry("cli:gmail draft", "write", {
    reason:
      "Saves a draft, which sends nothing (google.gmail.draft); --attach and --body-file are local paths, which the gate refuses on a paired target and raises to exec on local.",
    source:
      "src/cli/specs/google-write.ts:15; src/cli/google/google-write.ts:104; src/cli/google/google-write.ts:113; src/cli/google/google-write.ts:141",
  }),
  entry("cli:gmail label", "write", {
    reason: "Adds or removes Gmail labels (google.gmail.modify).",
    source: "src/cli/specs/google-write.ts:74; src/cli/google/google-write.ts",
  }),
  entry("cli:gmail mark-read", "write", {
    reason: "Marks mail read (google.gmail.modify).",
    source: "src/cli/specs/google-write.ts:90; src/cli/google/google-write.ts",
  }),
  entry("cli:gmail read", "read", {
    reason:
      "Reads a message (google.gmail.read); --download and --out save an attachment on the CLI's machine instead.",
    source:
      "src/cli/specs/google-read.ts:28; src/cli/google/google-read.ts:44; src/cli/google/google-read.ts:54",
    argumentRule: GMAIL_READ_RULE,
  }),
  entry("cli:gmail search", "read", {
    reason: "Searches mail (google.gmail.search).",
    source: "src/cli/specs/google-read.ts:11; src/cli/google/google-read.ts",
    argumentRule: GMAIL_SEARCH_RULE,
  }),
  entry("cli:gmail send", "destructive", {
    reason:
      "Sends a saved draft as the account owner; sent mail cannot be recalled (google.gmail.send).",
    source: "src/cli/specs/google-write.ts:50; src/cli/google/google-write.ts",
  }),
];
