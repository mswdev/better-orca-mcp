import { describe, expect, it } from "vitest";
import { CountingMeasure } from "../../test-support/_shared/counting-measure.js";
import { type RandomSource, seededRandom } from "../../test-support/redaction/random-text.js";
import { measureResult } from "../_shared/tool-result.js";
import type { SearchHit } from "./search-hits.js";
import {
  fitSearchPage,
  NOT_PAGEABLE_HINT,
  type SearchOutput,
  type SearchPageFit,
} from "./search-output.js";

/** The server's default output limit. */
const DEFAULT_LIMIT_BYTES = 64 * 1024;
/** Hits in the largest page fitted here. */
const LARGE_COUNT = 50_000;
/** Random cases compared with the old loops. */
const RANDOM_CASES = 1_500;
/** The most hits in a random case: the old loops are quadratic. */
const MAX_RANDOM_HITS = 40;

/** A hit whose snippet is this long. */
function hitOf(index: number, snippetLength: number): SearchHit {
  return {
    agentType: "claude",
    updatedAt: null,
    messageCount: 1,
    score: 1,
    sourcePresence: "present",
    untrusted: {
      title: `hit ${index}`,
      directory: null,
      branch: null,
      snippet: "s".repeat(snippetLength),
    },
  };
}

/** A search over these hits: each page holds the first hits up to its limit, and a cursor. */
function searchOver(hits: readonly SearchHit[], cursorLength: number) {
  const limits: number[] = [];
  const search = async (limit: number): Promise<SearchOutput> => {
    limits.push(limit);
    const page = hits.slice(0, limit);
    const hasMore = page.length < hits.length;
    const cursor = hasMore ? { nextCursor: "c".repeat(cursorLength) } : {};
    return { target: "alpha", available: true, hits: page, hasMore, ...cursor };
  };
  return { search, limits };
}

/** The old fit, kept here only to compare with: one hit dropped per serialisation. */
async function oldFitSearchPage(
  search: (limit: number) => Promise<SearchOutput>,
  page: SearchPageFit,
): Promise<SearchOutput> {
  const whole = await search(page.limit);
  if (oldFits(whole, page)) {
    return whole;
  }
  let count = whole.hits.length;
  while (count > 0 && !oldFits({ ...whole, hits: whole.hits.slice(0, count) }, page)) {
    count -= 1;
  }
  if (count === 0) {
    return oldWithoutPaging(whole, page);
  }
  const smaller = await search(count);
  return oldFits(smaller, page) ? smaller : oldWithoutPaging(smaller, page);
}

/** The old loop's test of one output. */
function oldFits(output: SearchOutput, page: SearchPageFit): boolean {
  return measureResult(output) <= page.limitBytes;
}

/** The old loop's last resort: the first hits that fit, without a cursor. */
function oldWithoutPaging(output: SearchOutput, page: SearchPageFit): SearchOutput {
  const { nextCursor: _nextCursor, ...rest } = output;
  const base = { ...rest, hasMore: true, hint: NOT_PAGEABLE_HINT };
  let hits = output.hits;
  while (hits.length > 0 && !oldFits({ ...base, hits }, page)) {
    hits = hits.slice(0, -1);
  }
  return { ...base, hits };
}

/** A whole number from 0 up to and including `most`. */
function upTo(random: RandomSource, most: number): number {
  return Math.floor(random() * (most + 1));
}

/** Random hits, a cursor length and an output limit around the size of the page asked for. */
function randomCase(random: RandomSource) {
  const total = upTo(random, MAX_RANDOM_HITS);
  const hits = Array.from({ length: total }, (_unused, index) => hitOf(index, upTo(random, 300)));
  const cursorLength = upTo(random, 2) === 0 ? upTo(random, 3_000) : upTo(random, 60);
  const limit = 1 + upTo(random, MAX_RANDOM_HITS);
  const whole = measureResult({ target: "alpha", available: true, hits: hits.slice(0, limit) });
  const limitBytes = 1_024 + upTo(random, whole + cursorLength * 2);
  return { hits, cursorLength, page: { limit, limitBytes } };
}

describe("fitSearchPage, by halving", () => {
  const bound = 2 + 2 * Math.ceil(Math.log2(LARGE_COUNT + 1));

  it(`fits a page of ${LARGE_COUNT} hits with at most ${bound} measures and two searches`, async () => {
    const counter = new CountingMeasure();
    const hits = Array.from({ length: LARGE_COUNT + 1 }, (_unused, index) => hitOf(index, 600));
    const { search, limits } = searchOver(hits, 40);

    const output = await fitSearchPage(search, {
      limit: LARGE_COUNT,
      limitBytes: DEFAULT_LIMIT_BYTES,
      measure: counter.measure,
    });

    expect(counter.calls).toBeLessThanOrEqual(bound);
    expect(limits).toEqual([LARGE_COUNT, output.hits.length]);
    expect(output.hits.at(-1)?.untrusted.title).toBe(`hit ${output.hits.length - 1}`);
    expect(measureResult(output)).toBeLessThanOrEqual(DEFAULT_LIMIT_BYTES);
  });

  it(`gives what the old loops give, searches included, on ${RANDOM_CASES} random cases`, async () => {
    const random = seededRandom(0x5ea7c4);

    for (let index = 0; index < RANDOM_CASES; index += 1) {
      const { hits, cursorLength, page } = randomCase(random);
      const now = searchOver(hits, cursorLength);
      const before = searchOver(hits, cursorLength);

      const output = await fitSearchPage(now.search, page);

      expect(JSON.stringify(output)).toBe(
        JSON.stringify(await oldFitSearchPage(before.search, page)),
      );
      expect(now.limits).toEqual(before.limits);
    }
  });
});
