import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkBundle } from "./bundle-checks.js";
import { oneLinkSites } from "./one-link.js";

const BUNDLE = readFileSync(
  new URL("../../../src/backend/native/vendored/orca-client.js", import.meta.url),
  "utf8",
);
/** The one link's registry and its lookup, as the vendored bundle holds them. */
const REGISTRY = "var links = /* @__PURE__ */ new Map();";
const LOOKUP = "return links.get(linkKey(connection))?.() ?? null;";

/** The bundle with one text replaced, which must be in it once. */
function replacedOnce(from: string, to: string): string {
  expect(BUNDLE.split(from)).toHaveLength(2);
  return BUNDLE.replace(from, to);
}

describe("oneLinkSites", () => {
  it("finds the one link registered nowhere in the vendored bundle", () => {
    expect(oneLinkSites(BUNDLE)).toEqual([]);
  });

  it("fails when something registers a link, and says what that breaks", () => {
    const code = `${BUNDLE}\nlinks.set(linkKey(connection), () => link);\n`;

    expect(oneLinkSites(code)).toEqual([
      expect.stringMatching(
        /^one link registration: 1 found, pinned 0\. .*Orca's own parse, not the request router's counted one, so every answer on it would go uncounted/,
      ),
    ]);
  });

  it("fails when esbuild renames the registry, since the other pins could miss it", () => {
    const code = replacedOnce(REGISTRY, "var links2 = /* @__PURE__ */ new Map();");

    expect(oneLinkSites(code)).toEqual([
      expect.stringMatching(/^one link registry: 0 found, pinned 1\./),
    ]);
  });

  it("fails when the lookup changes", () => {
    const code = replacedOnce(LOOKUP, "return links.get(linkKey(connection))?.() ?? fallback;");

    expect(oneLinkSites(code)).toEqual([expect.stringMatching(/^one link lookup: 0 found/)]);
  });

  it("is one of the checks every vendoring run makes", () => {
    const code = `${BUNDLE}\nlinks.set(key, factory);\n`;
    const bundle = { code, metafile: { inputs: {}, outputs: {} } };

    const problems = checkBundle(bundle, {
      checkout: "/path/to/orca",
      repositoryRoot: "/path/to/repo",
    });

    expect(problems).toContainEqual(expect.stringMatching(/^one link registration/));
  });
});
