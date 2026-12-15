import { describe, expect, it } from "vitest";
import { CursorError } from "../../policy/access/item-pages.js";
import { MAX_ORCA_SEARCH_CURSOR_LENGTH } from "../../policy/access/operations/session-search.js";
import { redactContentText } from "../../redaction.js";
import { SEARCH_CURSOR_PREFIX, unwrapSearchCursor, wrapSearchCursor } from "./search-cursor.js";

/** A cursor in Orca's shape: `ss2.` and base64url JSON with no credential in it. */
const ORCA_CURSOR = `ss2.${Buffer.from(JSON.stringify({ v: 2, generation: 42, offset: 2 })).toString("base64url")}`;
const BINDING = { target: "alpha", query: "probe words", scope: "conversation" } as const;

describe("wrapSearchCursor and unwrapSearchCursor", () => {
  it("gives Orca's cursor back unchanged for the same target, query and scope", () => {
    const cursor = wrapSearchCursor(ORCA_CURSOR, BINDING);

    expect(cursor).toMatch(new RegExp(`^${SEARCH_CURSOR_PREFIX}\\.[0-9a-f]{16}\\.ss2\\.`));
    expect(unwrapSearchCursor(String(cursor), BINDING)).toBe(ORCA_CURSOR);
  });

  it("is left alone by the content-level redactor, so it survives a result", () => {
    const cursor = String(wrapSearchCursor(ORCA_CURSOR, BINDING));

    expect(redactContentText(cursor)).toBe(cursor);
  });

  it("does not reveal the query", () => {
    expect(wrapSearchCursor(ORCA_CURSOR, BINDING)).not.toContain("probe");
  });

  it.each([
    ["another target", { ...BINDING, target: "beta" }],
    ["another query", { ...BINDING, query: "other words" }],
    ["another scope", { ...BINDING, scope: "all" as const }],
  ])("refuses the cursor for %s", (_label, binding) => {
    const cursor = String(wrapSearchCursor(ORCA_CURSOR, BINDING));

    expect(() => unwrapSearchCursor(cursor, binding)).toThrow(/another target, query or scope/);
  });

  it.each([
    ["Orca's own cursor, unwrapped", ORCA_CURSOR],
    ["another prefix", `osc9.0123456789abcdef.${ORCA_CURSOR}`],
    ["no fingerprint", SEARCH_CURSOR_PREFIX],
    ["a cursor not in Orca's shape", `${SEARCH_CURSOR_PREFIX}.0123456789abcdef.--limit=1`],
  ])("refuses %s as not valid", (_label, cursor) => {
    expect(() => unwrapSearchCursor(cursor, BINDING)).toThrow(CursorError);
    expect(() => unwrapSearchCursor(cursor, BINDING)).toThrow(/not valid/);
  });

  it.each([
    ["a redacted cursor", "ss2.[redacted]"],
    ["a flag", "--environment=other"],
    ["an over-long cursor", `ss2.${"a".repeat(MAX_ORCA_SEARCH_CURSOR_LENGTH)}`],
  ])("offers no cursor for %s from Orca", (_label, orcaCursor) => {
    expect(wrapSearchCursor(orcaCursor, BINDING)).toBeUndefined();
  });
});
