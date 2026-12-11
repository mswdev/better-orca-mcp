import { describe, expect, it } from "vitest";
import {
  formatOperationAddress,
  isOperationClass,
  isOperationSurface,
  isValidOperationAddress,
  MAX_OPERATION_NAME_LENGTH,
  OPERATION_CLASSES,
  parseOperationAddress,
} from "./operation.js";

describe("OPERATION_CLASSES", () => {
  it("is exactly the seven classes, in order", () => {
    expect(OPERATION_CLASSES).toEqual([
      "read",
      "message",
      "write",
      "exec",
      "destructive",
      "admin",
      "self",
    ]);
  });
});

describe("parseOperationAddress", () => {
  it.each([
    ["cli:worktree list", { surface: "cli", name: "worktree list" }],
    ["cli:status", { surface: "cli", name: "status" }],
    ["cli:serve restore resume", { surface: "cli", name: "serve restore resume" }],
    ["cli:agent-context", { surface: "cli", name: "agent-context" }],
    ["rpc:git.diff", { surface: "rpc", name: "git.diff" }],
    [
      "rpc:agentSession.respondToApproval",
      { surface: "rpc", name: "agentSession.respondToApproval" },
    ],
    ["rpc:a.b2.c.d", { surface: "rpc", name: "a.b2.c.d" }],
  ])("parses %s", (value, expected) => {
    expect(parseOperationAddress(value)).toEqual(expected);
  });

  it.each(["worktree list", "http:git.diff", ":git.diff", "cli", "CLI:status"])(
    "refuses the unknown or missing surface in %j",
    (value) => {
      expect(() => parseOperationAddress(value)).toThrow(/expected "cli:<command>"/);
    },
  );

  it.each([
    "cli:",
    "cli:Worktree list",
    "cli:worktree  list",
    "cli: worktree",
    "cli:worktree list ",
    "cli:--environment x",
    "cli:a b c d e f g",
    "rpc:git",
    "rpc:git.",
    "rpc:.diff",
    "rpc:Git.diff",
    "rpc:git.diff()",
    "rpc:git..diff",
    "rpc:git-x.diff",
  ])("refuses the malformed name in %j", (value) => {
    expect(() => parseOperationAddress(value)).toThrow(/malformed/);
  });

  it("refuses an over-long name", () => {
    const name = `a.${"b".repeat(MAX_OPERATION_NAME_LENGTH)}`;

    expect(() => parseOperationAddress(`rpc:${name}`)).toThrow(/malformed/);
  });
});

describe("formatOperationAddress", () => {
  it("round-trips with parseOperationAddress", () => {
    for (const value of ["cli:worktree list", "rpc:git.diff"]) {
      expect(formatOperationAddress(parseOperationAddress(value))).toBe(value);
    }
  });

  it("refuses an invalid address", () => {
    expect(() => formatOperationAddress({ surface: "rpc", name: "not valid" })).toThrow(
      /Invalid operation address/,
    );
  });
});

describe("isValidOperationAddress", () => {
  it("refuses an unknown surface smuggled past the type system", () => {
    const address = { surface: "shell", name: "ls" } as unknown as Parameters<
      typeof isValidOperationAddress
    >[0];

    expect(isValidOperationAddress(address)).toBe(false);
  });
});

describe("guards", () => {
  it("recognises surfaces", () => {
    expect(isOperationSurface("cli")).toBe(true);
    expect(isOperationSurface("rpc")).toBe(true);
    expect(isOperationSurface("shell")).toBe(false);
  });

  it("recognises classes", () => {
    expect(isOperationClass("destructive")).toBe(true);
    expect(isOperationClass("dangerous")).toBe(false);
  });
});
