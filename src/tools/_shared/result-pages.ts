import { createPageCursor, type PageQuery } from "../../policy/access/item-pages.js";
import { resultBytes, toolResult } from "./tool-result.js";

/**
 * Fits one page of a listing into the output limit (`ORCA_MCP_OUTPUT_LIMIT_BYTES`), which bounds
 * every tool result, counting both copies of the output (`structuredContent` and its JSON text).
 * A page holds as many of the requested items as fit; the cursor then points at the first item
 * left out, so the client gets the rest on the next page. An item too large to fit even alone is
 * skipped and counted, so paging always moves forward.
 */

/** One page of a listing. */
export interface FittedPage<Item> {
  /** The page's items, in listing order. */
  readonly items: readonly Item[];
  /** Items skipped because each alone is larger than the output limit. */
  readonly omittedCount: number;
  /** Offset of the next page's first item; `undefined` when no items remain. */
  readonly nextOffset?: number;
}

/** What to fit. */
export interface PageFitRequest<Item> {
  /** Every item of the listing, in order. */
  readonly items: readonly Item[];
  /** Offset of the page's first item (from the cursor). */
  readonly start: number;
  /** The most items the client asked for. */
  readonly limit: number;
  /** The output limit in bytes. */
  readonly limitBytes: number;
  /** Builds the tool's whole output for a candidate page, cursor included. */
  readonly render: (page: FittedPage<Item>) => Record<string, unknown>;
}

/** A candidate page: the items from `from` up to (not including) `to`. */
interface PageRange {
  readonly from: number;
  readonly to: number;
  readonly omittedCount: number;
}

/**
 * Chooses the largest page, from the requested start and up to the requested limit, whose
 * result fits the output limit.
 *
 * @param request - The listing, the page asked for, the limit and how to render a page.
 * @returns The page to send. Its result fits whenever the page without items fits.
 */
export function fitPage<Item>(request: PageFitRequest<Item>): FittedPage<Item> {
  const end = Math.min(request.items.length, request.start + request.limit);
  let first = request.start;
  while (
    first < end &&
    !fits(request, { from: first, to: first + 1, omittedCount: first - request.start })
  ) {
    first += 1;
  }
  const omittedCount = first - request.start;
  const count = fittingItemCount(request, { from: first, to: end, omittedCount });
  return pageOf(request, { from: first, to: first + count, omittedCount });
}

/** The counts a halving search runs over, both ends included. */
export interface CountRange {
  /** The smallest count: taken to fit, never tested, and returned when no larger count fits. */
  readonly least: number;
  /** The largest count. */
  readonly most: number;
}

/**
 * The largest count in a range that fits, searched by halving, so `fits` is called at most
 * ceil(log2(most - least + 1)) times however many items there are. Every count below one that
 * fits must fit too, as a result does when its size grows with the items it holds.
 *
 * @param range - The counts to search; `least` is taken to fit.
 * @param fits - Whether the result holding that many items fits.
 * @returns The largest count from `range.least` to `range.most` that fits.
 * @example largestFittingCount({ least: 0, most: 100 }, (count) => count <= 42) // 42
 */
export function largestFittingCount(range: CountRange, fits: (count: number) => boolean): number {
  let low = range.least;
  let high = range.most;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(middle)) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low;
}

/**
 * How many items from `range.from` fit, at most `range.to - range.from`. The first item is
 * known to fit when there is one.
 */
function fittingItemCount<Item>(request: PageFitRequest<Item>, range: PageRange): number {
  const least = range.from < range.to ? 1 : 0;
  const most = range.to - range.from;
  return largestFittingCount({ least, most }, (count) =>
    fits(request, { ...range, to: range.from + count }),
  );
}

/** Whether the result for a candidate page fits the output limit. */
function fits<Item>(request: PageFitRequest<Item>, range: PageRange): boolean {
  const output = request.render(pageOf(request, range));
  return resultBytes(toolResult(output)) <= request.limitBytes;
}

/** The page for a range: its items, and where the next page starts. */
function pageOf<Item>(request: PageFitRequest<Item>, range: PageRange): FittedPage<Item> {
  const items = request.items.slice(range.from, range.to);
  const hasMore = range.to < request.items.length;
  return { items, omittedCount: range.omittedCount, ...(hasMore ? { nextOffset: range.to } : {}) };
}

/** The paging fields of a list tool's output. */
export interface PageFields {
  /** Present when more items remain: the client passes it back as `cursor`. */
  readonly nextCursor?: string;
  /** Present when items were skipped because each alone is larger than the output limit. */
  readonly omittedCount?: number;
}

/**
 * The paging fields for a page, each only when it applies.
 *
 * @param page - The fitted page.
 * @param query - The listing, exactly as the page's cursor was read for it.
 * @returns `nextCursor` and `omittedCount`, when they apply.
 */
export function pageFields(page: FittedPage<unknown>, query: PageQuery): PageFields {
  return {
    ...(page.nextOffset === undefined
      ? {}
      : { nextCursor: createPageCursor(page.nextOffset, query) }),
    ...(page.omittedCount === 0 ? {} : { omittedCount: page.omittedCount }),
  };
}
