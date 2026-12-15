import { describe, expect, it } from "vitest";
import {
  findMisshapenValues,
  fitsValueShape,
  RPC_VALUE_SHAPE_RULES,
  type ValueShapeRule,
} from "./rpc-value-shapes.js";

const PR_FILE = "github.prFileContents";
const WORK_ITEM = "github.workItemByOwnerRepo";

/** The parameters each call breaks a shape rule for, by path. */
function misshapen(method: string, params: Record<string, unknown>, rules?: ValueShapeRule[]) {
  return findMisshapenValues(method, params, rules).map((rule) => rule.parameter);
}

describe("fitsValueShape: url-path", () => {
  it.each([
    "src/index.ts",
    ".github/workflows/ci.yml",
    "docs/..notes/a..b.md",
    "a%2fb.txt",
    "docs/100%25.md",
    "deep/%E2%9C%93.md",
  ])("accepts the file path %s", (value) => {
    expect(fitsValueShape("url-path", value)).toBe(true);
  });

  it.each([
    ["a step up", "../../../../user/emails"],
    ["a step up in the middle", "src/../../user"],
    ["a dot segment", "src/./a.ts"],
    ["a lone dot pair", ".."],
    ["a leading slash", "/user/emails"],
    ["an empty segment", "src//a.ts"],
    ["a trailing slash", "src/"],
    ["an empty path", ""],
    ["backslash separators", "..\\..\\user"],
  ])("refuses %s", (_case, value) => {
    expect(fitsValueShape("url-path", value)).toBe(false);
  });

  it.each([
    ["percent-escaped dots", "%2e%2e/user"],
    ["upper-case escapes", "%2E%2E/%2e/x"],
    ["one escaped dot", "src/.%2e/x"],
    ["an escaped separator", "src/..%2f..%2fuser"],
    ["an escaped backslash", "src\\..%5cuser"],
    ["escapes escaped again", "%252e%252e/user"],
    ["escapes escaped three times", "%25252e%25252e/user"],
  ])("refuses %s, which a later decoding would turn into a step", (_case, value) => {
    expect(fitsValueShape("url-path", value)).toBe(false);
  });

  it("refuses a value still escaped after four decodings, which no file's path needs", () => {
    /** A dot escaped `times` times over: `%2e`, `%252e`, `%25252e`, ... */
    const escapedDot = (times: number) => `%${"25".repeat(times - 1)}2e`;

    expect(fitsValueShape("url-path", `docs/${escapedDot(4)}x.md`)).toBe(true);
    expect(fitsValueShape("url-path", `docs/${escapedDot(5)}x.md`)).toBe(false);
  });
});

describe("fitsValueShape: GitHub owner and repository", () => {
  it.each(["stablyai", "Org-1", "my_org", "a"])("accepts the owner %s", (value) => {
    expect(fitsValueShape("github-owner", value)).toBe(true);
  });

  it.each(["", "-org", "_org", "a.b", "..", "x/../y", "x?", "a b", "a%2fb"])(
    "refuses the owner %j",
    (value) => {
      expect(fitsValueShape("github-owner", value)).toBe(false);
    },
  );

  it.each(["orca", "my.repo", ".github", "a-b_c", "..."])("accepts the repository %s", (value) => {
    expect(fitsValueShape("github-repository", value)).toBe(true);
  });

  it.each(["", ".", "..", "../../user?", "a/b", "repo?x", "a b", "a%2fb"])(
    "refuses the repository %j",
    (value) => {
      expect(fitsValueShape("github-repository", value)).toBe(false);
    },
  );
});

describe("findMisshapenValues", () => {
  it("refuses the pull-request file paths the sweep describes, and keeps a real one", () => {
    const climbing = { repo: "id:r", path: "../../../../user/emails", status: "added" };
    const renamed = { repo: "id:r", path: "src/b.ts", oldPath: "%2e%2e/user/emails" };
    const plain = { repo: "id:r", path: "src/b.ts", oldPath: "src/a.ts" };

    expect(misshapen(PR_FILE, climbing)).toEqual(["path"]);
    expect(misshapen(PR_FILE, renamed)).toEqual(["oldPath"]);
    expect(misshapen(PR_FILE, plain)).toEqual([]);
  });

  it("refuses the work-item owner and repository the sweep describes, and keeps a real pair", () => {
    const preview = { repo: "id:r", host: "github.com", preview: true, type: "pr", number: 1 };

    expect(misshapen(WORK_ITEM, { ...preview, owner: "x", ownerRepo: "../../user?" })).toEqual([
      "ownerRepo",
    ]);
    expect(misshapen(WORK_ITEM, { ...preview, owner: "x?y", ownerRepo: "r" })).toEqual(["owner"]);
    expect(misshapen(WORK_ITEM, { ...preview, owner: "stablyai", ownerRepo: "orca" })).toEqual([]);
  });

  it("checks every string in a list or object at the path, and leaves other types to Orca", () => {
    expect(misshapen(PR_FILE, { path: ["src/a.ts", ".."] })).toEqual(["path"]);
    expect(misshapen(WORK_ITEM, { owner: { name: "x/../y" } })).toEqual(["owner"]);
    expect(misshapen(WORK_ITEM, { owner: 5, ownerRepo: null })).toEqual([]);
  });

  it("follows a nested path through lists and maps, as the other rules do", () => {
    const rules: ValueShapeRule[] = [
      { method: "m", parameter: "files[].path", shape: "url-path", reason: "r", source: "s.ts:1" },
      {
        method: "m",
        parameter: "repos{}.owner",
        shape: "github-owner",
        reason: "r",
        source: "s.ts:1",
      },
    ];
    const bad = { files: [{ path: "a.ts" }, { path: "../x" }], repos: { one: { owner: "-x" } } };
    const good = { files: [{ path: "a.ts" }], repos: { one: { owner: "x" } } };

    expect(misshapen("m", bad, rules)).toEqual(["files[].path", "repos{}.owner"]);
    expect(misshapen("m", good, rules)).toEqual([]);
    expect(misshapen("other", bad, rules)).toEqual([]);
  });

  it("covers both sinks' every caller string, each with its Orca source", () => {
    const keys = RPC_VALUE_SHAPE_RULES.map((rule) => `${rule.method} ${rule.parameter}`);

    expect(keys).toEqual([
      `${PR_FILE} path`,
      `${PR_FILE} oldPath`,
      `${WORK_ITEM} owner`,
      `${WORK_ITEM} ownerRepo`,
    ]);
    for (const rule of RPC_VALUE_SHAPE_RULES) {
      expect(rule.source).toMatch(/^src\/main\/\S+\.ts:\d/);
    }
  });
});
