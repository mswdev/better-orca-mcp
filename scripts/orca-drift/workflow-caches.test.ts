/**
 * No workflow in this repository restores or saves an Actions cache. The Orca drift workflow runs
 * code built from an Orca release nobody here has reviewed, in scheduled and dispatched runs from
 * the default branch, which GitHub gives write access to that branch's cache; a cache entry it saved
 * under a key another job restores would be unpacked over that job's checkout before any check
 * ran. These tests read the workflow files as text and fail when one of them gains a cache, leaves
 * an action's own cache on, uses an action nobody has read for cache inputs, or writes its steps in
 * a shape the line rules cannot read.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const WORKFLOWS = new URL("../../.github/workflows/", import.meta.url);

/**
 * Every action the workflows use, at the commit they pin, each read there for an input that turns
 * on a cache by default. A new action, or a new commit of one, fails the tests until someone has
 * read its inputs at that commit and listed it here.
 */
const REVIEWED_ACTIONS: readonly string[] = [
  "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
  "actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333",
  "actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce",
  "actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9",
  "docker/build-push-action@c3c9e263c25d99ce0380d002d59b67737d91b0dc",
  "docker/setup-buildx-action@f87e5991a6d7451dcb8d9637bfbc97413f497069",
  "docker/setup-qemu-action@99012661954931238ded8c8b007157a8430204e1",
];

/** An action that caches unless told not to, and the input that tells it not to. */
interface CacheSwitch {
  readonly action: string;
  readonly input: string;
}

/** The reviewed actions whose own cache is on by default: every step that uses one sets its input to false. */
const CACHE_SWITCHES: readonly CacheSwitch[] = [
  { action: "actions/setup-node", input: "package-manager-cache" },
  { action: "docker/setup-qemu-action", input: "cache-image" },
  { action: "docker/setup-buildx-action", input: "cache-binary" },
];

/** A key, bare or quoted, at the start of a line or of a list item. */
function keyPattern(name: string): string {
  return `^[ \\t]*(?:-[ \\t]+)?["']?${name}["']?[ \\t]*:`;
}

/** A step's `uses:`, with the action reference it names. */
const USES = new RegExp(`${keyPattern("uses")}[ \\t]*["']?([^"'\\s#]+)`, "gim");

/** A step's `with:`. */
const WITH = new RegExp(keyPattern("with"), "i");

/**
 * Shapes of YAML the line rules cannot read, refused so that they stay sound: a job list, step list
 * or inputs written inline (flow style, an alias or an anchor); a step in flow style or behind an
 * alias or anchor; a step's key or a cache key that is not first on its line (inside any flow
 * mapping or list, such as a job written in flow style); a value in flow style that starts on the
 * line after its key; an alias or anchor as a value; a merge key; and a `uses:` with no value on its line.
 */
const UNREADABLE_SHAPES: readonly RegExp[] = [
  new RegExp(`${keyPattern("(?:jobs|steps|with)")}[ \\t]*[^ \\t#\\r\\n]`, "im"),
  /^[ \t]*(?:-[ \t]*)?[&*][\w-]|^[ \t]*-[ \t]*[[{]/m,
  /[{[,][ \t]*["']?(?:uses|with|steps|cache[\w-]*)["']?[ \t]*:/i,
  /:[ \t]*(?:#.*)?\n(?:[ \t]*(?:#.*)?\n)*[ \t]*[[{]/,
  /:[ \t]+[&*][\w-]/,
  /^[ \t]*["']?<<["']?[ \t]*:/m,
  new RegExp(`${keyPattern("uses")}[ \\t]*(?:#.*)?$`, "im"),
];

/** One rule a workflow's text must keep, and the problem it reports when broken. */
interface CacheRule {
  readonly problem: string;
  readonly isBroken: (text: string) => boolean;
}

/** A step's `uses:` on one line, with the action reference it names. */
const USES_LINE = new RegExp(USES.source, "i");

/** How many times a pattern occurs in a text. */
function occurrences(text: string, pattern: RegExp): number {
  return [...text.matchAll(pattern)].length;
}

/** The leading spaces of a line. */
function indentOf(line: string): number {
  return /^[ \t]*/.exec(line)?.[0].length ?? 0;
}

/** Where a line's key starts: after its indent and, on a list item, after the dash. */
function keyColumnOf(line: string): number {
  return /^[ \t]*(?:-[ \t]+)?/.exec(line)?.[0].length ?? 0;
}

/** Whether a line holds no YAML: empty, or only a comment. */
function isBlank(line: string): boolean {
  const trimmed = line.trim();
  return trimmed === "" || trimmed.startsWith("#");
}

/**
 * The lines of the block under one line: those after it that hold YAML and are indented deeper
 * than `column`, up to the first that is not.
 *
 * @param lines - The workflow's lines.
 * @param start - The index of the line that opens the block.
 * @param column - The column the block's lines must be indented past.
 * @returns The indices of the block's lines.
 */
function blockBelow(lines: readonly string[], start: number, column: number): number[] {
  const block: number[] = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (isBlank(lines[index])) continue;
    if (indentOf(lines[index]) <= column) break;
    block.push(index);
  }
  return block;
}

/** The index of the list item's dash line that a step key at `index` belongs to. */
function stepStartOf(lines: readonly string[], index: number): number {
  const column = keyColumnOf(lines[index]);
  let start = index;
  while (start > 0 && !(/^[ \t]*-[ \t]/.test(lines[start]) && indentOf(lines[start]) < column)) {
    start -= 1;
  }
  return start;
}

/**
 * The lines of the inputs a step gives its action: the keys directly under its `with:`.
 *
 * @param lines - The workflow's lines.
 * @param usesIndex - The index of the step's `uses:` line.
 * @returns The input lines, empty when the step has no `with:`.
 */
function inputLinesOf(lines: readonly string[], usesIndex: number): string[] {
  const start = stepStartOf(lines, usesIndex);
  const keyColumn = keyColumnOf(lines[start]);
  const stepKeys = [start, ...blockBelow(lines, start, indentOf(lines[start]))].filter(
    (index) => keyColumnOf(lines[index]) === keyColumn,
  );
  const withIndex = stepKeys.find((index) => WITH.test(lines[index]));
  if (withIndex === undefined) return [];
  const inputs = blockBelow(lines, withIndex, keyColumn);
  const depth = inputs.length > 0 ? indentOf(lines[inputs[0]]) : 0;
  return inputs.filter((index) => indentOf(lines[index]) === depth).map((index) => lines[index]);
}

/** The action a `uses:` reference names, without its version, in lower case as GitHub matches it. */
function actionOf(reference: string): string {
  return reference.split("@")[0].toLowerCase();
}

/** The `uses:` references in a workflow, one entry per step, with the action's name in lower case. */
function referencesIn(text: string): string[] {
  return [...text.matchAll(USES)].map((match) => {
    const [action, ...version] = match[1].split("@");
    return [action.toLowerCase(), ...version].join("@");
  });
}

/** The indices of the `uses:` lines that name one action. */
function usesLinesOf(lines: readonly string[], action: string): number[] {
  return lines.flatMap((line, index) => {
    const match = USES_LINE.exec(line);
    return match !== null && actionOf(match[1]) === action ? [index] : [];
  });
}

/**
 * Whether a step using the switch's action leaves its cache on: its inputs do not set the switch to false.
 *
 * @param text - A workflow file.
 * @param cacheSwitch - The action and the input that turns its cache off.
 * @returns Whether any step using the action lacks the input set to false.
 */
function leavesCacheOn(text: string, cacheSwitch: CacheSwitch): boolean {
  const lines = text.split("\n");
  const switchedOff = new RegExp(
    `${keyPattern(cacheSwitch.input)}[ \\t]*["']?false["']?[ \\t]*(?:#.*)?$`,
    "i",
  );
  return usesLinesOf(lines, cacheSwitch.action).some(
    (index) => !inputLinesOf(lines, index).some((line) => switchedOff.test(line)),
  );
}

const RULES: readonly CacheRule[] = [
  {
    problem: "no workflow-level cache-mode: none",
    isBroken: (text) =>
      occurrences(text, /^["']?cache-mode["']?[ \t]*:/gim) !== 1 ||
      !/^["']?cache-mode["']?[ \t]*:[ \t]*["']?none["']?[ \t]*(?:#.*)?$/im.test(text),
  },
  {
    problem: "a job sets its own cache-mode",
    isBroken: (text) => /^[ \t]+(?:-[ \t]+)?["']?cache-mode["']?[ \t]*:/im.test(text),
  },
  {
    problem: "a step sets a cache input",
    isBroken: (text) => new RegExp(keyPattern("cache"), "im").test(text),
  },
  {
    problem: "a build uses the Actions cache (type=gha)",
    isBroken: (text) => /type=gha/i.test(text),
  },
  {
    problem: "a step is written in a shape these rules cannot read",
    isBroken: (text) => UNREADABLE_SHAPES.some((shape) => shape.test(text)),
  },
  {
    problem: "uses an action at a commit nobody has read for cache inputs",
    isBroken: (text) =>
      referencesIn(text).some((reference) => !REVIEWED_ACTIONS.includes(reference)),
  },
  ...CACHE_SWITCHES.map((cacheSwitch) => ({
    problem: `a step using ${cacheSwitch.action} leaves ${cacheSwitch.input} on`,
    isBroken: (text: string) => leavesCacheOn(text, cacheSwitch),
  })),
];

/**
 * The cache rules a workflow's text breaks.
 *
 * @param text - A workflow file.
 * @returns The problems, empty when it keeps every rule.
 */
function cacheProblems(text: string): string[] {
  return RULES.filter((rule) => rule.isBroken(text)).map((rule) => rule.problem);
}

/** The reviewed reference of an action, failing the test if the action is not on the list. */
function reviewed(action: string): string {
  const reference = REVIEWED_ACTIONS.find((entry) => entry.startsWith(`${action}@`));
  if (reference === undefined) throw new Error(`${action} is not on the reviewed list`);
  return reference;
}

const NODE = reviewed("actions/setup-node");
const QEMU = reviewed("docker/setup-qemu-action");
const BUILDX = reviewed("docker/setup-buildx-action");
const UNREAD_PIN = "0000000000000000000000000000000000000000";

/** A workflow that keeps every rule, with one step of each action that caches by default. */
const CLEAN = `name: t
on: push
permissions: {}
cache-mode: none
jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      - uses: ${NODE} # v7
        with:
          node-version: "24"
          package-manager-cache: false
      - if: matrix.arch == 'amd64'
        uses: ${QEMU} # v4
        with:
          platforms: arm64
          cache-image: false
      - uses: ${BUILDX} # v4
        with:
          # Comments and blank lines inside a block are read past.

          cache-binary: false
      - run: npm ci
`;

/** CLEAN with one piece of text replaced, failing the test if the piece is not there. */
function cleanWith(piece: string, replacement: string): string {
  expect(CLEAN).toContain(piece);
  return CLEAN.replace(piece, replacement);
}

const NODE_STEP = `      - uses: ${NODE} # v7\n`;
const QEMU_SWITCH = "          cache-image: false\n";
const BUILDX_SWITCH = "          cache-binary: false\n";
const RUN_STEP = "      - run: npm ci\n";

describe("the repository's workflows", () => {
  const files = readdirSync(WORKFLOWS).filter((name) => /\.ya?ml$/.test(name));

  it("include the CI and drift workflows", () => {
    expect(files).toEqual(expect.arrayContaining(["ci.yml", "orca-drift.yml"]));
  });

  it.each(files)("%s restores and saves no Actions cache", (name) => {
    const text = readFileSync(new URL(name, WORKFLOWS), "utf8");

    expect(cacheProblems(text)).toEqual([]);
  });
});

describe("cacheProblems", () => {
  it("finds nothing in a workflow that keeps every rule", () => {
    expect(cacheProblems(CLEAN)).toEqual([]);
  });

  it.each([
    [
      "quoted keys and values",
      cleanWith("cache-mode: none", `"cache-mode": 'none'`).replace(
        "cache-image: false",
        `'cache-image': "false"`,
      ),
    ],
    ["a comment after a switch", cleanWith("cache-binary: false", "cache-binary: false # off")],
    [
      "a step's with: before its uses:",
      cleanWith(`      - uses: ${BUILDX} # v4\n        with:\n`, `      - with:\n`).replace(
        BUILDX_SWITCH,
        `${BUILDX_SWITCH}        uses: ${BUILDX}\n`,
      ),
    ],
  ])("accepts %s", (_name, text) => {
    expect(cacheProblems(text)).toEqual([]);
  });

  it.each([
    ["no cache-mode", cleanWith("cache-mode: none\n", ""), "no workflow-level cache-mode: none"],
    [
      "a readable cache",
      cleanWith("cache-mode: none", "cache-mode: read"),
      "no workflow-level cache-mode: none",
    ],
    [
      "a quoted writable cache",
      cleanWith("cache-mode: none", `'cache-mode': "write"`),
      "no workflow-level cache-mode: none",
    ],
    [
      "a second cache-mode",
      cleanWith("cache-mode: none\n", "cache-mode: none\ncache-mode: write\n"),
      "no workflow-level cache-mode: none",
    ],
    [
      "a job's own cache-mode",
      cleanWith("    runs-on:", "    cache-mode: write\n    runs-on:"),
      "a job sets its own cache-mode",
    ],
    [
      "a job's own quoted cache-mode",
      cleanWith("    runs-on:", `    "cache-mode": write\n    runs-on:`),
      "a job sets its own cache-mode",
    ],
    [
      "setup-node's cache input",
      cleanWith('node-version: "24"', 'node-version: "24"\n          cache: "npm"'),
      "a step sets a cache input",
    ],
    [
      "a quoted cache input",
      cleanWith('node-version: "24"', 'node-version: "24"\n          "cache": npm'),
      "a step sets a cache input",
    ],
    [
      "a cache input in capitals",
      cleanWith('node-version: "24"', 'node-version: "24"\n          Cache: npm'),
      "a step sets a cache input",
    ],
    [
      "a build cache",
      cleanWith(RUN_STEP, "      - run: docker buildx build --cache-from type=gha .\n"),
      "a build uses the Actions cache (type=gha)",
    ],
    [
      "inputs in flow style",
      cleanWith(
        "        with:\n          node-version",
        "        with: { cache: npm }\n        env:\n          node-version",
      ),
      "a step is written in a shape these rules cannot read",
    ],
    [
      "inputs from an alias",
      cleanWith(
        "        with:\n          node-version",
        "        with: *inputs\n        env:\n          node-version",
      ),
      "a step is written in a shape these rules cannot read",
    ],
    [
      "inputs merged from an alias",
      cleanWith('          node-version: "24"', "          <<: *inputs"),
      "a step is written in a shape these rules cannot read",
    ],
    [
      "a step in flow style",
      cleanWith(RUN_STEP, `      - { uses: "actions/cache@v5", with: { path: x } }\n`),
      "a step is written in a shape these rules cannot read",
    ],
    [
      "a step behind an alias",
      cleanWith(RUN_STEP, "      - *cache\n"),
      "a step is written in a shape these rules cannot read",
    ],
    [
      "steps in flow style",
      cleanWith("    steps:\n", "    steps: [{ run: x }]\n    other:\n"),
      "a step is written in a shape these rules cannot read",
    ],
    [
      "a uses: on the next line",
      cleanWith(`uses: ${NODE} # v7`, `uses:\n          ${NODE}`),
      "a step is written in a shape these rules cannot read",
    ],
    [
      "actions/cache",
      cleanWith(RUN_STEP, `      - uses: actions/cache@v5\n${RUN_STEP}`),
      "uses an action at a commit nobody has read for cache inputs",
    ],
    [
      "actions/cache/restore",
      cleanWith(RUN_STEP, `      - uses: actions/cache/restore@v5\n${RUN_STEP}`),
      "uses an action at a commit nobody has read for cache inputs",
    ],
    [
      "a quoted actions/cache",
      cleanWith(RUN_STEP, `      - "uses": 'actions/cache@v5'\n${RUN_STEP}`),
      "uses an action at a commit nobody has read for cache inputs",
    ],
    [
      "an action nobody has read",
      cleanWith(RUN_STEP, `      - uses: example/setup-tool@${UNREAD_PIN}\n${RUN_STEP}`),
      "uses an action at a commit nobody has read for cache inputs",
    ],
    [
      "a job in flow style",
      `${CLEAN}  b: { runs-on: ubuntu-latest, steps: [{ uses: actions/cache@v5 }] }\n`,
      "a step is written in a shape these rules cannot read",
    ],
    [
      "a job in flow style whose step gives a cache input",
      `${CLEAN}  b: { runs-on: x, steps: [{ uses: "${NODE}", with: { cache: npm } }] }\n`,
      "a step is written in a shape these rules cannot read",
    ],
    [
      "steps in flow style on the line after steps:",
      cleanWith("    steps:\n", "    steps:\n      [{ uses: actions/cache@v5 }]\n    other:\n"),
      "a step is written in a shape these rules cannot read",
    ],
    [
      "inputs in flow style on the line after with:",
      cleanWith(
        '        with:\n          node-version: "24"',
        '        with:\n          { cache: npm }\n        env:\n          node-version: "24"',
      ),
      "a step is written in a shape these rules cannot read",
    ],
    [
      "a reviewed action at a commit nobody has read",
      cleanWith(NODE, `actions/setup-node@${UNREAD_PIN}`),
      "uses an action at a commit nobody has read for cache inputs",
    ],
    [
      "a local action",
      cleanWith(RUN_STEP, `      - uses: ./.github/actions/setup\n${RUN_STEP}`),
      "uses an action at a commit nobody has read for cache inputs",
    ],
    [
      "setup-node's automatic cache",
      cleanWith("          package-manager-cache: false\n", ""),
      "a step using actions/setup-node leaves package-manager-cache on",
    ],
    [
      "setup-node's automatic cache, with a quoted uses:",
      cleanWith("          package-manager-cache: false\n", "").replace(
        NODE_STEP,
        `      - uses: "${NODE}"\n`,
      ),
      "a step using actions/setup-node leaves package-manager-cache on",
    ],
    [
      "setup-qemu-action's image cache",
      cleanWith(QEMU_SWITCH, ""),
      "a step using docker/setup-qemu-action leaves cache-image on",
    ],
    [
      "setup-qemu-action's image cache turned on",
      cleanWith("cache-image: false", "cache-image: true"),
      "a step using docker/setup-qemu-action leaves cache-image on",
    ],
    [
      "setup-qemu-action's switch on another step",
      cleanWith(QEMU_SWITCH, "").replace(BUILDX_SWITCH, `${BUILDX_SWITCH}${QEMU_SWITCH}`),
      "a step using docker/setup-qemu-action leaves cache-image on",
    ],
    [
      "setup-qemu-action's switch under env:",
      cleanWith(QEMU_SWITCH, `        env:\n${QEMU_SWITCH}`),
      "a step using docker/setup-qemu-action leaves cache-image on",
    ],
    [
      "setup-qemu-action's switch inside another input's text",
      cleanWith(QEMU_SWITCH, `          image: |\n            cache-image: false\n`),
      "a step using docker/setup-qemu-action leaves cache-image on",
    ],
    [
      "a second setup-qemu-action step without the switch",
      cleanWith(
        RUN_STEP,
        `      - uses: Docker/Setup-QEMU-Action@${QEMU.split("@")[1]}\n${RUN_STEP}`,
      ),
      "a step using docker/setup-qemu-action leaves cache-image on",
    ],
    [
      "setup-buildx-action's binary cache",
      cleanWith(BUILDX_SWITCH, ""),
      "a step using docker/setup-buildx-action leaves cache-binary on",
    ],
    [
      "setup-buildx-action with no inputs",
      cleanWith(
        `        with:\n          # Comments and blank lines inside a block are read past.\n\n${BUILDX_SWITCH}`,
        "",
      ),
      "a step using docker/setup-buildx-action leaves cache-binary on",
    ],
  ])("refuses %s", (_name, text, problem) => {
    expect(cacheProblems(text)).toContain(problem);
  });
});
