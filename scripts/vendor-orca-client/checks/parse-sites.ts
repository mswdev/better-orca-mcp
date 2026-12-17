/**
 * Every place the vendored client parses text, counted in the bundle, so that a pin bump that adds
 * a parse fails vendoring until a person has looked at it. The server charges each answer frame
 * to its call before Orca's request router parses it (`FRAMES_SUBSTITUTE` in `client-bundle.ts`):
 * a new parse of a frame's text could read an answer the budget never counted.
 *
 * Three counts, each pinned with what a person checks before changing it:
 * - the references to Orca's frame parse, `parseRemoteRuntimeJsonText`, by site; the request
 *   router's must be the counted one, and any other reference fails;
 * - the bundle's `JSON.parse` calls, by site, so a parse written around Orca's function is seen;
 * - every other reference to `JSON`, so `JSON.parse` read by another name is seen too.
 *
 * What it cannot see: a parse by another name (a schema's own, a hand-written reader) of text a
 * socket carries. The modules holding the request router and its frames are watched by hash
 * (`entries.json`), so a change inside them is reviewed with the regenerated bundle.
 */
import { FRAMES_SUBSTITUTE } from "../client-bundle.js";

/** One pinned site: how to find it, how often it occurs at the pinned commit, and why it may. */
export interface ParseSite {
  readonly pattern: RegExp;
  readonly count: number;
  /** References to Orca's frame parse at the site; 0 for a `JSON.parse` site. */
  readonly references: number;
  /** What the site parses, and why it needs no charge of its own. */
  readonly why: string;
}

/** The function the counted parse wraps. */
const FRAME_PARSE = "parseRemoteRuntimeJsonText";
/** Every reference to Orca's frame parse, by its own name or an alias esbuild numbered. */
const FRAME_PARSE_REFERENCE = new RegExp(`\\b${FRAME_PARSE}\\d*\\b`, "g");
/** Every `JSON.parse` call or reference. */
const JSON_PARSE = /\bJSON\.parse\b/g;

/**
 * Every reference to `JSON` but `JSON.parse` and `JSON.stringify`. At the pinned commit: the word
 * in seven error messages (two in one) and one comment, and `JSON.isRawJSON` in Orca's serializer.
 * Reading `parse` by destructuring or by a computed key would add one.
 */
const OTHER_JSON_REFERENCE = /\bJSON\b(?!\.(?:parse|stringify)\b)/g;
/** The other references to `JSON` at the pinned commit. */
const OTHER_JSON_REFERENCES = 10;

/** What to check before changing a pinned site. */
const PARSE_CHECK =
  "Look at the site: if it parses a request socket's frame, it must go through the counted parse; change the pin only when it does, or when what it parses is no answer.";

/** The counted parse's binding: the alias the request router calls. */
const COUNTED_BINDING = new RegExp(
  `\\bvar (${FRAME_PARSE}\\d+) = ${FRAMES_SUBSTITUTE.wrapper}\\(${FRAME_PARSE}\\);`,
  "g",
);

/** The references to Orca's frame parse at the pinned commit, beside the request router's. */
export const FRAME_PARSE_SITES: Readonly<Record<string, ParseSite>> = {
  definition: {
    pattern: new RegExp(`\\bfunction ${FRAME_PARSE}\\(`, "g"),
    count: 1,
    references: 1,
    why: "Orca's function itself.",
  },
  handshake: {
    pattern: new RegExp(`\\bparseJson: ${FRAME_PARSE},`, "g"),
    count: 1,
    references: 1,
    why: "The handshake's messages, read before any request is sent: framing, not an answer.",
  },
  "counted binding": {
    pattern: COUNTED_BINDING,
    count: 1,
    references: 2,
    why: "The counted parse wrapping Orca's, for the request router.",
  },
  "staged answer": {
    pattern: new RegExp(
      `\\(options\\.parse \\?\\? ${FRAME_PARSE}\\)\\(parts\\.join\\(""\\)\\)`,
      "g",
    ),
    count: 1,
    references: 1,
    why: "A staged answer's joined parts: this server always passes its own parse, and the answer's reservation covers them.",
  },
  stream: {
    pattern: new RegExp(`\\braw = ${FRAME_PARSE}\\(plaintext\\);`, "g"),
    count: 1,
    references: 1,
    why: "A stream's frames, in the subscription router: events, not answers.",
  },
};

/** The `JSON.parse` sites at the pinned commit. */
export const JSON_PARSE_SITES: Readonly<Record<string, ParseSite>> = {
  "pairing store": {
    pattern: /StoreEnvelopeSchema\.parse\(JSON\.parse\(text\)\)/g,
    count: 1,
    references: 0,
    why: "The saved pairings file.",
  },
  "latched hosts": {
    pattern: /const parsed = JSON\.parse\(\s*readNodeFileSyncWithinLimit\(/g,
    count: 1,
    references: 0,
    why: "The E2EE v2 latch file.",
  },
  "frame parse": {
    pattern: /assertJsonTextStructureWithinLimits\([^)]*\);\s*return JSON\.parse\(content\);/g,
    count: 1,
    references: 0,
    why: "Inside Orca's frame parse: every frame reaches it through a pinned reference.",
  },
  "handshake default": {
    pattern: /const parseJson = args\.parseJson \?\? JSON\.parse;/g,
    count: 2,
    references: 0,
    why: "The handshake's fallback when no parse is given; the request dial gives Orca's frame parse.",
  },
  "local transport": {
    pattern: /raw = JSON\.parse\(line\);/g,
    count: 1,
    references: 0,
    why: "Orca's own local reader, which this server does not call: its local reader charges each line.",
  },
  "runtime metadata": {
    pattern: /JSON\.parse\(readFileSync\(metadataPath, "utf8"\)\)/g,
    count: 1,
    references: 0,
    why: "The local runtime's metadata file.",
  },
};

/**
 * Checks the bundle's parses against the pinned sites.
 *
 * @param code - The bundle.
 * @returns One message per problem; empty when every parse is a pinned one.
 */
export function parseSites(code: string): string[] {
  return [
    ...pinnedSiteProblems(code, FRAME_PARSE_SITES, "reference to Orca's frame parse"),
    ...countedRouterProblems(code),
    ...totalProblems(code, FRAME_PARSE_REFERENCE, frameParseReferences(), FRAME_PARSE),
    ...pinnedSiteProblems(code, JSON_PARSE_SITES, "JSON.parse site"),
    ...totalProblems(code, JSON_PARSE, siteTotal(JSON_PARSE_SITES), "JSON.parse"),
    ...totalProblems(
      code,
      OTHER_JSON_REFERENCE,
      OTHER_JSON_REFERENCES,
      "JSON, other than its parse and stringify,",
    ),
  ];
}

/** References to Orca's frame parse the pinned sites and the router hold together. */
function frameParseReferences(): number {
  const routerReferences = 1;
  return (
    Object.values(FRAME_PARSE_SITES).reduce((sum, site) => sum + site.count * site.references, 0) +
    routerReferences
  );
}

/** The occurrences the pinned sites hold together. */
function siteTotal(sites: Readonly<Record<string, ParseSite>>): number {
  return Object.values(sites).reduce((sum, site) => sum + site.count, 0);
}

/** A pinned site found other than its pinned number of times. */
function pinnedSiteProblems(
  code: string,
  sites: Readonly<Record<string, ParseSite>>,
  kind: string,
): string[] {
  return Object.entries(sites)
    .map(([name, site]) => ({ name, found: code.match(site.pattern)?.length ?? 0, site }))
    .filter(({ found, site }) => found !== site.count)
    .map(
      ({ name, found, site }) =>
        `${kind} "${name}": found ${found}, pinned ${site.count}. ${site.why} ${PARSE_CHECK}`,
    );
}

/** The request router's frames, parsed other than through the counted binding exactly once. */
function countedRouterProblems(code: string): string[] {
  const bindings = [...code.matchAll(COUNTED_BINDING)].map((match) => match[1]);
  const [alias] = bindings;
  if (bindings.length !== 1 || alias === undefined) {
    return [`the request router's parse is not counted: ${bindings.length} counted bindings`];
  }
  const calls = code.split(`raw = ${alias}(plaintext);`).length - 1;
  const uses = code.match(new RegExp(`\\b${alias}\\b`, "g"))?.length ?? 0;
  return calls === 1 && uses === 2
    ? []
    : [
        `the counted parse ${alias} is called ${calls} times and named ${uses}: the router's one call, pinned`,
      ];
}

/** A total other than the pinned sites': a reference or call at a site nobody looked at. */
function totalProblems(code: string, pattern: RegExp, pinned: number, name: string): string[] {
  const found = code.match(pattern)?.length ?? 0;
  return found === pinned
    ? []
    : [`${name} occurs ${found} times, pinned ${pinned}. ${PARSE_CHECK}`];
}
