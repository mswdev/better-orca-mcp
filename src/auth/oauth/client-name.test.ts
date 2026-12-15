import { describe, expect, it } from "vitest";
import { cleanClientName, MAX_CLIENT_NAME_LENGTH } from "./client-name.js";

describe("cleanClientName", () => {
  it("keeps an ordinary name", () => {
    expect(cleanClientName("Example client")).toBe("Example client");
  });

  it("removes line breaks, escapes, zero-width characters and direction overrides", () => {
    const hostile = "Exa​mple\n\u001B[31mcl‮ient\u0000";

    expect(cleanClientName(hostile)).toBe("Example[31mclient");
  });

  it("removes the Unicode line and paragraph separators", () => {
    expect(cleanClientName("Example\u2028client\u2029")).toBe("Exampleclient");
  });

  it("cuts a long name without splitting a character", () => {
    const long = `${"a".repeat(MAX_CLIENT_NAME_LENGTH - 1)}😀😀`;

    const cleaned = cleanClientName(long);

    expect(cleaned).toBe(`${"a".repeat(MAX_CLIENT_NAME_LENGTH - 1)}😀`);
  });

  it.each([
    ["no name", undefined],
    ["a name that is not text", 42],
    ["a name of only hidden characters and spaces", " ​\n "],
  ])("gives no name for %s", (_label, name) => {
    expect(cleanClientName(name)).toBeUndefined();
  });
});
