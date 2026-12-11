import { describe, expect, it } from "vitest";
import { z } from "zod";
import { TARGET_SELECTION_FLAGS } from "../../backend/request.js";
import { parseOperationAddress } from "../../catalog/operation.js";
import { buildCliArgs, CuratedArgumentError, type CuratedOperation } from "./curated-operation.js";

/** An operation with one strict positional and three flags. */
const READ_TERMINAL: CuratedOperation<unknown> = {
  address: parseOperationAddress("cli:terminal read"),
  positionals: [{ name: "terminal handle", pattern: /term_[a-z0-9-]+/ }],
  flags: {
    json: { kind: "switch" },
    lines: { kind: "value", pattern: /[1-9][0-9]{0,3}/ },
    title: { kind: "value", pattern: /.{1,64}/ },
  },
  answer: z.unknown(),
};

describe("buildCliArgs", () => {
  it("passes positionals in order and flags by name", () => {
    const args = buildCliArgs(READ_TERMINAL, {
      positionals: ["term_abc-1"],
      flags: { lines: "40", json: true },
    });

    expect(args).toEqual({
      kind: "cli",
      positionals: ["term_abc-1"],
      flags: { lines: "40", json: true },
    });
  });

  it("puts client text in a flag value, where the backend renders it as one --name=value token", () => {
    const args = buildCliArgs(READ_TERMINAL, {
      positionals: ["term_abc"],
      flags: { title: "--environment other; rm -rf /" },
    });

    expect(args.positionals).toEqual(["term_abc"]);
    expect(args.flags).toEqual({ title: "--environment other; rm -rf /" });
  });

  it("refuses a positional that is not wholly in the declared form, even when it contains one", () => {
    const attempt = () => buildCliArgs(READ_TERMINAL, { positionals: ["--json term_abc"] });

    expect(attempt).toThrow(CuratedArgumentError);
    expect(attempt).toThrow("The terminal handle is not in the form this operation takes.");
  });

  it("anchors a pattern written without ^ and $", () => {
    expect(() => buildCliArgs(READ_TERMINAL, { positionals: ["xterm_abc"] })).toThrow(
      CuratedArgumentError,
    );
  });

  it("refuses a missing or an extra positional", () => {
    expect(() => buildCliArgs(READ_TERMINAL, {})).toThrow("takes 1 positional argument(s), not 0");
    expect(() => buildCliArgs(READ_TERMINAL, { positionals: ["term_a", "term_b"] })).toThrow(
      "takes 1 positional argument(s), not 2",
    );
  });

  it("refuses a NUL character in any value", () => {
    expect(() => buildCliArgs(READ_TERMINAL, { positionals: ["term_a\u0000"] })).toThrow(
      CuratedArgumentError,
    );
    expect(() =>
      buildCliArgs(READ_TERMINAL, { positionals: ["term_a"], flags: { title: "a\u0000b" } }),
    ).toThrow(CuratedArgumentError);
  });

  it("refuses a flag outside the operation's allow-list, without naming it", () => {
    const attempt = () =>
      buildCliArgs(READ_TERMINAL, { positionals: ["term_a"], flags: { "dangerous-flag": "1" } });

    expect(attempt).toThrow("A flag is not allowed for this operation.");
  });

  it.each(TARGET_SELECTION_FLAGS)("refuses the target-selection flag --%s", (flag) => {
    const attempt = () =>
      buildCliArgs(READ_TERMINAL, { positionals: ["term_a"], flags: { [flag]: "x" } });

    expect(attempt).toThrow(CuratedArgumentError);
  });

  it("refuses an inherited property name as a flag", () => {
    const attempt = () =>
      buildCliArgs(READ_TERMINAL, { positionals: ["term_a"], flags: { toString: "x" } });

    expect(attempt).toThrow("A flag is not allowed for this operation.");
  });

  it("refuses a value for a switch and a switch for a valued flag", () => {
    expect(() =>
      buildCliArgs(READ_TERMINAL, { positionals: ["term_a"], flags: { json: "yes" } }),
    ).toThrow("The value of --json is not in the form this operation takes.");
    expect(() =>
      buildCliArgs(READ_TERMINAL, { positionals: ["term_a"], flags: { lines: true } }),
    ).toThrow("The value of --lines is not in the form this operation takes.");
  });

  it("refuses a value outside the flag's pattern", () => {
    const attempt = () =>
      buildCliArgs(READ_TERMINAL, { positionals: ["term_a"], flags: { lines: "0" } });

    expect(attempt).toThrow("The value of --lines is not in the form this operation takes.");
  });

  it("ignores global and sticky flags on a pattern", () => {
    const operation = {
      ...READ_TERMINAL,
      flags: { lines: { kind: "value", pattern: /[0-9]+/gy } },
    } as const;

    const args = buildCliArgs(operation, { positionals: ["term_a"], flags: { lines: "12" } });

    expect(args.flags).toEqual({ lines: "12" });
  });
});
