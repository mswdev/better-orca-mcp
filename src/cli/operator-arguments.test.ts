import { describe, expect, it } from "vitest";
import { OperatorUsageError, parseOperatorOptions, requireName } from "./operator-arguments.js";

describe("parseOperatorOptions", () => {
  it("reads --name and --json", () => {
    expect(parseOperatorOptions(["--name", "build-server"], ["name"])).toEqual({
      json: false,
      name: "build-server",
    });
    expect(parseOperatorOptions(["--json"], ["json"])).toEqual({ json: true });
    expect(parseOperatorOptions(["--name=x", "--json"], ["name", "json"])).toEqual({
      json: true,
      name: "x",
    });
  });

  it.each([[["--pairing-code=fake-secret"]], [["positional"]], [["--name"]], [["--json=yes"]]])(
    "refuses %j without quoting it",
    (args) => {
      const parse = () => parseOperatorOptions(args, ["name", "json"]);

      expect(parse).toThrow(OperatorUsageError);
      expect(parse).not.toThrow(/fake-secret/);
    },
  );

  it("refuses an option the command does not take", () => {
    expect(() => parseOperatorOptions(["--json"], ["name"])).toThrow(/does not take/);
    expect(() => parseOperatorOptions(["--name", "x"], ["json"])).toThrow(/does not take/);
  });
});

describe("requireName", () => {
  it("returns --name or refuses its absence", () => {
    expect(requireName({ json: false, name: "x" })).toBe("x");
    expect(() => requireName({ json: false })).toThrow(/--name is required/);
  });
});
