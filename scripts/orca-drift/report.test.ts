import { describe, expect, it } from "vitest";
import type { OrcaPin } from "../../src/config/orca-pin.js";
import type { CatalogChanges, SurfaceChanges } from "./regeneration/catalog-changes.js";
import {
  buildReport,
  code,
  codeBlock,
  counted,
  eachOf,
  fitToBudget,
  type ReportInput,
  type StepReport,
} from "./report.js";

/** A pin at a version, with obviously fake values. */
function pinAt(version: string, fill: string): OrcaPin {
  return {
    version,
    tag: `v${version}`,
    commit: fill.repeat(40),
    serverTarballs: {
      x64: { file: "orca-server-linux-x64.tar.gz", sha256: fill.repeat(64) },
      arm64: { file: "orca-server-linux-arm64.tar.gz", sha256: fill.repeat(64) },
    },
  };
}

const NO_CHANGES: SurfaceChanges = {
  before: 1,
  after: 1,
  added: [],
  removed: [],
  changed: [],
  reorderedOnly: 0,
};

/** A step that ran. */
function step(command: string, status: StepReport["status"], output = ""): StepReport {
  return { title: `Run ${command}`, command, status, output, reportOnly: false };
}

/** A report input where everything went well and nothing changed. */
function quietInput(): ReportInput {
  const to = pinAt("1.4.312", "b");
  return {
    from: pinAt("1.4.302", "a"),
    to,
    tarballs: (["x64", "arm64"] as const).map((architecture) => ({
      architecture,
      file: to.serverTarballs[architecture].file,
      sha256: to.serverTarballs[architecture].sha256,
      confirmedBy: ["checksum file", "asset digest"],
    })),
    steps: [step("npm run vendor", "done"), step("npm run catalog", "done")],
    catalog: {
      changes: { cli: NO_CHANGES, rpc: NO_CHANGES, unclassified: [], staleRows: [] },
      fromPreview: false,
    },
    vendor: { watched: [], declarations: [] },
    bundle: { status: "unchanged", source: "regenerated" },
  };
}

/** The checklist under "Before merging". */
function checklist(report: string): string[] {
  const section = report.split("## Before merging\n\n")[1]?.split("\n\n")[0] ?? "";
  return section.split("\n");
}

describe("code", () => {
  it("turns a backtick into a quote mark and a line ending into a space", () => {
    expect(code("a`b\rc\nd")).toBe("`a'b c d`");
  });
});

describe("codeBlock", () => {
  it("indents every line, at every line ending, so none leaves the block", () => {
    const block = codeBlock("one\rtwo\r\nthree\nfour");

    expect(block).toBe("\n    one\n    two\n    three\n    four\n");
  });

  it("drops control characters but keeps a tab", () => {
    expect(codeBlock("a\u0007b\tc")).toBe("\n    ab\tc\n");
  });

  it("says when there was no output", () => {
    expect(codeBlock("")).toBe("\n    (no output)\n");
  });
});

describe("eachOf", () => {
  it("names one thing with the, and several with each of and their count", () => {
    expect(eachOf(1, "changed declaration")).toBe("the changed declaration");
    expect(eachOf(29, "changed watched Orca file")).toBe(
      "each of the 29 changed watched Orca files",
    );
  });
});

describe("counted", () => {
  it("makes the noun plural unless the count is one", () => {
    expect(counted(1, "changed declaration")).toBe("1 changed declaration");
    expect(counted(2, "changed declaration")).toBe("2 changed declarations");
  });
});

describe("buildReport", () => {
  it("opens with the move, then the checklist, ending with the checks and CI", () => {
    const report = buildReport(quietInput());

    expect(report.startsWith("# Orca v1.4.302 → v1.4.312\n\nThis moves `orca-pin.json`")).toBe(
      true,
    );
    expect(checklist(report)).toEqual([
      "- [ ] See `npm test`, `npm run vendor:check`, `npm run catalog:check` and CI pass.",
    ]);
  });

  it("asks for each kind of work, with its count", () => {
    const changes: CatalogChanges = {
      cli: NO_CHANGES,
      rpc: NO_CHANGES,
      unclassified: ["cli:window list", "rpc:window.list"],
      staleRows: ["cli:terminal stop"],
    };
    const input: ReportInput = {
      ...quietInput(),
      steps: [step("npm run vendor", "failed", "it broke"), step("npm run catalog", "done")],
      catalog: { changes, fromPreview: false },
      vendor: {
        watched: [{ module: "src/a.ts", dependent: "src/b.ts", note: "copied", current: "c" }],
        declarations: [{ module: "src/c.ts", name: "D", current: "d", problem: undefined }],
      },
    };

    const items = checklist(buildReport(input));

    expect(items).toHaveLength(6);
    expect(items[0]).toContain("Classify the 2 unclassified operations listed below");
    expect(items[1]).toContain("Remove the 1 classification row for operations Orca no longer has");
    expect(items[2]).toContain("Compare the changed watched Orca file below");
    expect(items[3]).toContain("Compare the changed declaration below");
    expect(items[4]).toContain("Fix what `npm run vendor` failed on");
  });

  it("asks for classification without a list when no catalog could be built", () => {
    const report = buildReport({ ...quietInput(), catalog: undefined });

    expect(checklist(report)[0]).toContain("this report cannot list them");
    expect(report).toContain("are not known yet");
  });

  it("leaves a failed step run for the report only out of the checklist", () => {
    const candidate = { ...step("npm run vendor", "failed"), reportOnly: true };
    const input = { ...quietInput(), steps: [...quietInput().steps, candidate] };

    expect(checklist(buildReport(input))).toHaveLength(1);
  });

  it("shows a failed step's output in a code block, where a mention renders as text", () => {
    const input = { ...quietInput(), steps: [step("npm run catalog", "failed", "one\r@someone")] };

    const report = buildReport(input);

    expect(report).toContain(
      "### Run npm run catalog (`npm run catalog`): failed\n\n    one\n    @someone\n",
    );
  });

  it("says when the lists come from the preview", () => {
    const input: ReportInput = {
      ...quietInput(),
      catalog: {
        changes: (quietInput().catalog as { changes: CatalogChanges }).changes,
        fromPreview: true,
      },
    };

    expect(buildReport(input)).toContain("These lists come from a preview of the new catalogs");
  });

  it("says when the bundle verdict comes from a candidate build", () => {
    const input: ReportInput = {
      ...quietInput(),
      bundle: { status: "changed", source: "candidate" },
    };

    expect(buildReport(input)).toContain(
      "The bundle's bytes change. This comes from a candidate build",
    );
  });

  it("says when no build of the vendored client finished", () => {
    const input: ReportInput = {
      ...quietInput(),
      bundle: { status: "unknown", source: undefined },
    };

    expect(buildReport(input)).toContain("Unknown: no build of the vendored client");
  });

  it("says when nothing the release publishes confirms a checksum", () => {
    const input = quietInput();
    const tarballs = input.tarballs.map((tarball) => ({ ...tarball, confirmedBy: [] }));

    expect(buildReport({ ...input, tarballs })).toContain("the computed one is unconfirmed");
  });

  it("escapes a bar in a table cell", () => {
    const input: ReportInput = {
      ...quietInput(),
      vendor: {
        watched: [{ module: "src/a.ts", dependent: "src/b.ts", note: "x | y", current: undefined }],
        declarations: [],
      },
    };

    expect(buildReport(input)).toContain("| `src/a.ts` (gone) | `src/b.ts` | x \\| y |");
  });

  it("lists added, removed and changed operations with the changed fields", () => {
    const cli: SurfaceChanges = {
      ...NO_CHANGES,
      added: ["window list"],
      removed: ["terminal stop"],
      changed: [{ name: "open", fields: ["summary", "flags"] }],
      reorderedOnly: 3,
    };
    const changes: CatalogChanges = { cli, rpc: NO_CHANGES, unclassified: [], staleRows: [] };

    const report = buildReport({ ...quietInput(), catalog: { changes, fromPreview: false } });

    expect(report).toContain("### CLI commands added (1)\n\n- `window list`");
    expect(report).toContain("### CLI commands removed (1)\n\n- `terminal stop`");
    expect(report).toContain("### CLI commands changed (1)\n\n- `open`: summary, flags");
    expect(report).toContain("Another 3 entries differ only in their place");
  });

  it("stays within its budget", () => {
    const unclassified = Array.from({ length: 5000 }, (_, index) => `rpc:method.number${index}`);
    const changes: CatalogChanges = {
      cli: NO_CHANGES,
      rpc: NO_CHANGES,
      unclassified,
      staleRows: [],
    };

    const report = buildReport(
      { ...quietInput(), catalog: { changes, fromPreview: false } },
      10_000,
    );

    expect(report.length).toBeLessThanOrEqual(10_000);
    expect(report).toContain("The report was cut here");
  });
});

describe("fitToBudget", () => {
  it("leaves a report within the budget alone", () => {
    expect(fitToBudget("short\n", { budget: 100, tag: "v1.4.312" })).toBe("short\n");
  });

  it("cuts at a line break and says where the whole report is", () => {
    const text = `${"line\n".repeat(100)}`;

    const fitted = fitToBudget(text, { budget: 300, tag: "v1.4.312" });

    expect(fitted.length).toBeLessThanOrEqual(300);
    expect(fitted.startsWith("line\nline\n")).toBe(true);
    expect(fitted).toContain("`npm run orca-drift -- --dry-run --release v1.4.312` prints it");
  });
});
