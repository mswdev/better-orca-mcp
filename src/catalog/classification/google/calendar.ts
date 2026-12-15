import { type ArgumentRule, type ClassificationEntry, entry } from "../../classification-row.js";

/** `--account` on a Google read: which signed-in account reads. */
const ACCOUNT_REASON =
  "Chooses which Google account signed in on the target reads (src/cli/google/google-call.ts:17-21).";

/** Which `calendar get` calls only read one event. */
const CALENDAR_GET_RULE: ArgumentRule = {
  plainFlags: [
    { name: "account", reason: ACCOUNT_REASON },
    {
      name: "calendar",
      reason: "The calendar the event is in (src/cli/google/google-read.ts:100-104).",
    },
    { name: "ref", reason: "The event to read (src/cli/google/google-read.ts:102)." },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `calendar list` calls only read events or calendars. */
const CALENDAR_LIST_RULE: ArgumentRule = {
  plainFlags: [
    { name: "account", reason: ACCOUNT_REASON },
    {
      name: "calendar",
      reason: "Keeps one calendar's events (src/cli/google/google-read.ts:90-91).",
    },
    {
      name: "calendars",
      reason:
        "Lists the account's calendars instead of events (src/cli/google/google-read.ts:76-84).",
    },
    { name: "from", reason: "Start of the window (src/cli/google/google-read.ts:92)." },
    {
      name: "page",
      reason: "Continues from an earlier page's token (src/cli/google/google-read.ts:87,94).",
    },
    { name: "to", reason: "End of the window (src/cli/google/google-read.ts:93)." },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `calendar suggest-time` calls only read free/busy times. */
const CALENDAR_SUGGEST_TIME_RULE: ArgumentRule = {
  plainFlags: [
    { name: "account", reason: ACCOUNT_REASON },
    {
      name: "duration",
      reason:
        "How long a slot must be; slots come from a free/busy query only (src/cli/google/google-write.ts:201; src/main/google/google-calendar-free-time.ts:100-110).",
    },
    {
      name: "from",
      reason: "Start of the search window (src/cli/google/google-write.ts:202).",
    },
    {
      name: "hours",
      reason: "The working hours to search within (src/cli/google/google-write.ts:202).",
    },
    { name: "to", reason: "End of the search window (src/cli/google/google-write.ts:202)." },
    {
      name: "with",
      reason:
        "People whose free/busy is read too; nobody is invited (src/cli/google/google-write.ts:200; src/main/google/google-calendar-free-time.ts:108).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Classification of `orca calendar`, one row per command path and alias. */
export const CALENDAR_ROWS: readonly ClassificationEntry[] = [
  entry("cli:calendar create", "destructive", {
    reason:
      "Creates an event and sends invitations to its guests, which cannot be recalled (google.calendar.create).",
    source: "src/cli/specs/google-write.ts:102; src/cli/google/google-write.ts",
  }),
  entry("cli:calendar delete", "destructive", {
    reason:
      "Cancels an event or takes it off the calendar; Orca marks it destructive (google.calendar.delete).",
    source: "src/cli/specs/google-write.ts:178; src/cli/google/google-write.ts",
  }),
  entry("cli:calendar get", "read", {
    reason: "Shows one event (google.calendar.get).",
    source: "src/cli/specs/google-read.ts:67; src/cli/google/google-read.ts",
    argumentRule: CALENDAR_GET_RULE,
  }),
  entry("cli:calendar list", "read", {
    reason: "Lists events or calendars (google.calendar.list, google.calendar.calendars).",
    source: "src/cli/specs/google-read.ts:47; src/cli/google/google-read.ts",
    argumentRule: CALENDAR_LIST_RULE,
  }),
  entry("cli:calendar respond", "destructive", {
    reason:
      "Sends the account owner's answer to an invitation to its organizer, which cannot be recalled (google.calendar.respond).",
    source: "src/cli/specs/google-write.ts:195; src/cli/google/google-write.ts",
  }),
  entry("cli:calendar rm", "destructive", {
    reason: "Alias of calendar delete.",
    source:
      "src/cli/specs/google-write.ts:178; src/cli/google/google-write.ts (alias of calendar delete)",
  }),
  entry("cli:calendar show", "read", {
    reason: "Alias of calendar get: shows one event (google.calendar.get).",
    source:
      "src/cli/specs/google-read.ts:67; src/cli/google/google-read.ts:99-104 (alias of calendar get)",
    argumentRule: CALENDAR_GET_RULE,
  }),
  entry("cli:calendar suggest-time", "read", {
    reason: "Finds free times from calendars; books nothing (google.calendar.suggestTime).",
    source: "src/cli/specs/google-write.ts:206; src/cli/google/google-write.ts",
    argumentRule: CALENDAR_SUGGEST_TIME_RULE,
  }),
  entry("cli:calendar update", "destructive", {
    reason:
      "Changes an event and notifies its guests unless --no-notify; sent notices cannot be recalled (google.calendar.update).",
    source: "src/cli/specs/google-write.ts:139; src/cli/google/google-write.ts",
  }),
];
