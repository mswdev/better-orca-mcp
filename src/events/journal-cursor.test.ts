import { describe, expect, it } from "vitest";
import type { TargetName } from "../fleet/target.js";
import { CursorError } from "../policy/access/item-pages.js";
import {
  createJournalCursor,
  INVALID_CURSOR_MESSAGE,
  MAX_JOURNAL_CURSOR_LENGTH,
  readJournalCursor,
} from "./journal-cursor.js";

const SCOPE = { epoch: "epoch-1", latest: 10 };

/** Encodes any payload the way a cursor is encoded. */
function encode(payload: unknown): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

describe("journal cursors", () => {
  it("reads back the positions it wrote", () => {
    const positions = new Map([["alpha" as TargetName, 4]]);

    const read = readJournalCursor(createJournalCursor("epoch-1", positions), SCOPE);

    expect(read).toEqual({ isFromThisProcess: true, positions });
  });

  it("reads no cursor as none", () => {
    expect(readJournalCursor(undefined, SCOPE)).toBeUndefined();
  });

  it("reads a cursor from another run as having no positions", () => {
    const cursor = createJournalCursor("epoch-0", new Map([["alpha" as TargetName, 400]]));

    expect(readJournalCursor(cursor, SCOPE)).toEqual({
      isFromThisProcess: false,
      positions: new Map(),
    });
  });

  it.each([
    ["not base64 JSON", "!!!"],
    ["JSON of the wrong shape", encode({ v: 1, e: "epoch-1" })],
    ["an unknown version", encode({ v: 2, e: "epoch-1", p: {} })],
    ["an extra field", encode({ v: 1, e: "epoch-1", p: {}, x: 1 })],
    ["a negative position", encode({ v: 1, e: "epoch-1", p: { alpha: -1 } })],
    ["an invalid target name", encode({ v: 1, e: "epoch-1", p: { "Not Valid": 1 } })],
    ["a position past the newest event", encode({ v: 1, e: "epoch-1", p: { alpha: 11 } })],
    ["an over-long cursor", "a".repeat(MAX_JOURNAL_CURSOR_LENGTH + 1)],
  ])("refuses %s", (_name, cursor) => {
    expect(() => readJournalCursor(cursor, SCOPE)).toThrow(CursorError);
    expect(() => readJournalCursor(cursor, SCOPE)).toThrow(INVALID_CURSOR_MESSAGE);
  });
});
