import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of `orca calendar`, one row per command path and alias. */
export const CALENDAR_ROWS: readonly ClassificationEntry[] = [
  entry("cli:calendar create", "write", {
    reason: "Creates an event and can invite guests, who are notified (google.calendar.create).",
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
  }),
  entry("cli:calendar list", "read", {
    reason: "Lists events or calendars (google.calendar.list, google.calendar.calendars).",
    source: "src/cli/specs/google-read.ts:47; src/cli/google/google-read.ts",
  }),
  entry("cli:calendar respond", "write", {
    reason: "Answers an invitation as the account owner (google.calendar.respond).",
    source: "src/cli/specs/google-write.ts:195; src/cli/google/google-write.ts",
  }),
  entry("cli:calendar rm", "destructive", {
    reason: "Alias of calendar delete.",
    source:
      "src/cli/specs/google-write.ts:178; src/cli/google/google-write.ts (alias of calendar delete)",
  }),
  entry("cli:calendar show", "read", {
    reason: "Alias of calendar get.",
    source:
      "src/cli/specs/google-read.ts:67; src/cli/google/google-read.ts (alias of calendar get)",
  }),
  entry("cli:calendar suggest-time", "read", {
    reason: "Finds free times from calendars; books nothing (google.calendar.suggestTime).",
    source: "src/cli/specs/google-write.ts:206; src/cli/google/google-write.ts",
  }),
  entry("cli:calendar update", "write", {
    reason: "Changes an event, notifying its guests unless --no-notify (google.calendar.update).",
    source: "src/cli/specs/google-write.ts:139; src/cli/google/google-write.ts",
  }),
];
