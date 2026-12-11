/**
 * Bounds a resource body to the output limit (`ORCA_MCP_OUTPUT_LIMIT_BYTES`). A resource takes
 * no arguments, so it cannot page: it keeps as many leading items as fit and counts the rest.
 */

/** What to fit. */
export interface ItemFitRequest<Item> {
  /** Every item, in order. */
  readonly items: readonly Item[];
  /** The output limit in bytes. */
  readonly limitBytes: number;
  /** Builds the whole body for the kept items and the count left out. */
  readonly render: (items: readonly Item[], omittedCount: number) => Record<string, unknown>;
}

/**
 * The body with the most leading items whose JSON fits the limit, and `omittedCount` set by the
 * renderer for the rest. When not even the body without items fits, that body is returned.
 *
 * @param request - The items, the limit and how to render a body.
 * @returns The body to send.
 */
export function fitItems<Item>(request: ItemFitRequest<Item>): Record<string, unknown> {
  const bodyWith = (count: number) =>
    request.render(request.items.slice(0, count), request.items.length - count);
  // Fitting is monotonic in the count, so the largest count that fits is found by bisection.
  let fitting = 0;
  let tooMany = request.items.length + 1;
  while (tooMany - fitting > 1) {
    const middle = Math.floor((fitting + tooMany) / 2);
    if (fits(bodyWith(middle), request.limitBytes)) {
      fitting = middle;
    } else {
      tooMany = middle;
    }
  }
  return bodyWith(fitting);
}

/** Whether a body's JSON text is within the limit. */
function fits(body: Record<string, unknown>, limitBytes: number): boolean {
  return Buffer.byteLength(JSON.stringify(body), "utf8") <= limitBytes;
}
