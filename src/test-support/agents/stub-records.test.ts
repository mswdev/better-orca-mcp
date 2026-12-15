import { describe, expect, it } from "vitest";
import { redactText } from "../../redaction.js";
import {
  decodeStubPayload,
  encodeStubPayload,
  parseStubRecords,
  STUB_RECORD_GROUP_LENGTH,
  typedText,
} from "./stub-records.js";

const FAKE_SESSION_ID = "0f0f0f0f-0000-4000-8000-0f0f0f0f0f0f";

/** One record line, as the terminal stub prints it. */
function recordLine(label: string, text: string): string {
  return `[stub-agent] ${label} ${encodeStubPayload(text)}`;
}

/** The fewest characters of base64 the shared redactor judges as a run. */
const SHORTEST_JUDGED_RUN = 12;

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

  it("keeps a session id's record through the strict redactor, because it relies on the redactor never judging a base64 run shorter than 12 characters", () => {
    const line = recordLine("ready", FAKE_SESSION_ID);

    const records = parseStubRecords([redactText(line)]);

    expect(STUB_RECORD_GROUP_LENGTH).toBeLessThan(SHORTEST_JUDGED_RUN);
    expect(records).toEqual([{ label: "ready", text: FAKE_SESSION_ID }]);
  });
});

describe("decodeStubPayload", () => {
  it("drops the guard", () => {
    expect(decodeStubPayload(Buffer.from("~hi").toString("base64"))).toBe("hi");
  });

  it("reads a payload in groups", () => {
    const text = "a record long enough for several groups";

    expect(decodeStubPayload(encodeStubPayload(text))).toBe(text);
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
