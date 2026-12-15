import { describe, expect, it } from "vitest";
import { redactText } from "../../redaction.js";
import {
  decodeStubPayload,
  parseStubRecords,
  STUB_RECORD_GUARD,
  typedText,
} from "./stub-records.js";

const FAKE_SESSION_ID = "0f0f0f0f-0000-4000-8000-0f0f0f0f0f0f";

/** One record line, as the terminal stub prints it. */
function recordLine(label: string, text: string): string {
  const encoded = Buffer.from(`${STUB_RECORD_GUARD}${text}`, "utf8").toString("base64");
  return `[stub-agent] ${label} ${encoded}`;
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

  it("keeps a session id's record through the strict redactor", () => {
    const line = recordLine("ready", FAKE_SESSION_ID);

    const records = parseStubRecords([redactText(line)]);

    expect(records).toEqual([{ label: "ready", text: FAKE_SESSION_ID }]);
  });
});

describe("decodeStubPayload", () => {
  it("drops the guard", () => {
    expect(decodeStubPayload(Buffer.from("~hi").toString("base64"))).toBe("hi");
  });

  it("reads a payload recorded without the guard whole", () => {
    expect(decodeStubPayload(Buffer.from("hi").toString("base64"))).toBe("hi");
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
