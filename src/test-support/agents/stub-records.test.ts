import { describe, expect, it } from "vitest";
import { parseStubRecords, typedText } from "./stub-records.js";

/** One record line, as the terminal stub prints it. */
function recordLine(label: string, text: string): string {
  return `[stub-agent] ${label} ${Buffer.from(text, "utf8").toString("base64")}`;
}

describe("parseStubRecords", () => {
  it("decodes record lines and skips every other line", () => {
    const tail = ["$ claude", recordLine("ready", "session-1"), "", recordLine("prompt", "hi")];

    const records = parseStubRecords(tail);

    expect(records).toEqual([
      { label: "ready", text: "session-1" },
      { label: "prompt", text: "hi" },
    ]);
  });

  it("reads a record with no payload as empty text", () => {
    expect(parseStubRecords(["[stub-agent] typed"])).toEqual([{ label: "typed", text: "" }]);
  });
});

describe("typedText", () => {
  it("joins only the typed records, in order", () => {
    const records = parseStubRecords([
      recordLine("typed", "\nYou have mail\n"),
      recordLine("prompt", "You have mail"),
      recordLine("typed", "\r"),
    ]);

    expect(typedText(records)).toBe("\nYou have mail\n\r");
  });
});
