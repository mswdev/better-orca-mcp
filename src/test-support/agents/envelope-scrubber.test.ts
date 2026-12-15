import { describe, expect, it } from "vitest";
import {
  decodeStubRecord,
  EPOCH_MS_PLACEHOLDER,
  ISO_TIME_PLACEHOLDER,
  scrubEnvelope,
} from "./envelope-scrubber.js";
import { STUB_RECORD_GUARD } from "./stub-records.js";

const FAKE_UUID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const OTHER_FAKE_UUID = "00000000-1111-4222-8333-444444444444";
const FAKE_OPERATION_ID = "1700000000000-0123456789abcdef0123456789abcdef";
const FAKE_PAIRING_LINK = "orca://pair?code=fake-pairing-code-for-tests";

/** Base64 of a stub record payload, as the terminal stub prints it. */
function encoded(text: string): string {
  return Buffer.from(`${STUB_RECORD_GUARD}${text}`, "utf8").toString("base64");
}

describe("scrubEnvelope", () => {
  it("gives one value the same numbered placeholder everywhere it appears", () => {
    const envelope = { id: FAKE_UUID, handle: `term_${FAKE_UUID}`, other: OTHER_FAKE_UUID };

    const scrubbed = scrubEnvelope(envelope);

    expect(scrubbed).toEqual({ id: "<uuid-1>", handle: "term_<uuid-1>", other: "<uuid-2>" });
  });

  it("replaces times, operation ids and hex hashes", () => {
    const envelope = {
      fetchedAt: 1_796_953_796_656,
      count: 3,
      deliveredAt: "2026-12-11T01:50:35Z",
      operationId: FAKE_OPERATION_ID,
      head: "e83ff258fc5826a63feb2948c9f6f9b7800d029a",
      name: "mail-3f2a9c1d",
    };

    const scrubbed = scrubEnvelope(envelope);

    expect(scrubbed).toEqual({
      fetchedAt: EPOCH_MS_PLACEHOLDER,
      count: 3,
      deliveredAt: ISO_TIME_PLACEHOLDER,
      operationId: "<operation-1>",
      head: "<hex-1>",
      name: "mail-<hex-2>",
    });
  });

  it("removes secrets with the shared redactor before anything else", () => {
    const scrubbed = JSON.stringify(scrubEnvelope({ message: `use ${FAKE_PAIRING_LINK}` }));

    expect(scrubbed).not.toContain("fake-pairing-code-for-tests");
  });

  it("decodes stub records so the ids inside them are replaced too", () => {
    const line = `[stub-agent] typed ${encoded(`check --terminal term_${FAKE_UUID}`)}`;

    const scrubbed = scrubEnvelope({ tail: [line], handle: `term_${FAKE_UUID}` });

    expect(scrubbed).toEqual({
      tail: ['[stub-agent] typed (decoded) "check --terminal term_<uuid-1>"'],
      handle: "term_<uuid-1>",
    });
  });
});

describe("scrubEnvelope, records inside longer text", () => {
  it("decodes a record that is one line of a multi-line preview", () => {
    const preview = `$ claude --flag\n[stub-agent] ready ${encoded(FAKE_UUID)}\nmore output`;

    const scrubbed = scrubEnvelope({ preview, id: FAKE_UUID });

    expect(scrubbed).toEqual({
      preview: '$ claude --flag\n[stub-agent] ready (decoded) "<uuid-1>"\nmore output',
      id: "<uuid-1>",
    });
  });
});

describe("decodeStubRecord", () => {
  it("decodes a record with an empty payload", () => {
    expect(decodeStubRecord("[stub-agent] prompt")).toBe('[stub-agent] prompt (decoded) ""');
  });

  it("leaves any other line unchanged", () => {
    expect(decodeStubRecord("plain output")).toBe("plain output");
  });
});
