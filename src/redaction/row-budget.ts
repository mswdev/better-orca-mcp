/**
 * The redactor's row budget. Its row model keeps a few values for every row of a call, and some of
 * its rules read across rows with no bound on how far: a chain of narrow rows (`narrow-rows.ts`)
 * goes on for as long as the rows stay narrow, and a registered secret cut by row breaks spans as
 * many rows as it has characters (`row-breaks.ts`). So the rows cannot be redacted in windows of
 * fixed size with the same result, and one call is bounded instead: a call over the budget is
 * withheld whole, before any per-row state is built.
 *
 * What counts as a row: every string is one row, plus one for each line feed in it, whether it is
 * a value or an object's key; every other item, and every array and object, is one row too, since
 * walking and copying it costs a step and a slot. Counting reads each string's line feeds with
 * `indexOf` and stops as soon as the count passes the budget: it takes about 25 ms on a 64 MiB
 * text, and about 140 ms on an object with half a million keys.
 */

/**
 * The most rows one call redacts. An honest answer from Orca at the pin holds far fewer: a
 * terminal read returns at most 2,000 lines, a file read at most 512 KiB, a paired runtime's
 * answer at most 4 MiB, and a listing of a worktree's files one row per file. At this budget the
 * costliest rows measured take under 3 seconds and fit in a 200 MiB heap; three times as many, with
 * no budget, end a process with a 560 MiB heap.
 */
export const ROW_BUDGET = 1_048_576;

/**
 * What replaces a value, a text or the first of a list of lines that has more rows than the
 * budget. It is not the marker of a removed secret (`marker.ts`): a reader can tell "too many rows
 * to check" from "a secret was here". No redaction rule changes it.
 */
export const WITHHELD = "[withheld: too many rows to check for secrets]";

/** Where a text breaks into rows, as the redactor splits it. */
const ROW_BREAK = "\n";

/**
 * Whether a list of lines, read as consecutive rows, has more rows than a budget.
 *
 * @param lines - The lines a call redacts together.
 * @param budget - The most rows allowed.
 * @returns True when the lines hold more than `budget` rows.
 */
export function linesExceedRowBudget(lines: readonly string[], budget: number): boolean {
  let rows = 0;
  for (const line of lines) {
    rows += rowsOf(line, budget - rows + 1);
    if (rows > budget) {
      return true;
    }
  }
  return false;
}

/**
 * Whether a JSON-like value has more rows than a budget, counting every string and key by its
 * rows and every other item as one row (see the module documentation). Walks the value once, with
 * its own stack rather than recursion, and stops as soon as the count passes the budget.
 *
 * @param value - A JSON-like value: no cycles, no class instances.
 * @param budget - The most rows allowed.
 * @returns True when the value holds more than `budget` rows.
 */
export function valueExceedsRowBudget(value: unknown, budget: number): boolean {
  const pending: unknown[] = [value];
  let rows = 0;
  while (pending.length > 0 && rows <= budget) {
    rows += rowsOfItem(pending.pop(), pending, budget - rows);
  }
  return rows > budget;
}

/**
 * The rows one item adds, and its children pushed onto `pending` for later. A container with
 * more children than `room` is over the budget at once: every child adds a row at least.
 */
function rowsOfItem(item: unknown, pending: unknown[], room: number): number {
  if (typeof item === "string") {
    return rowsOf(item, room + 1);
  }
  if (Array.isArray(item)) {
    return rowsOfArray(item, pending, room);
  }
  if (item === null || typeof item !== "object") {
    return 1;
  }
  return rowsOfObject(item, pending, room);
}

/** The row an array adds, its items pushed; over the room when it has as many items. */
function rowsOfArray(items: readonly unknown[], pending: unknown[], room: number): number {
  if (items.length >= room) {
    return room + 1;
  }
  for (const item of items) {
    pending.push(item);
  }
  return 1;
}

/** The rows an object and its keys add, its values pushed; stops once past the room. */
function rowsOfObject(object: object, pending: unknown[], room: number): number {
  const keys = Object.keys(object);
  if (keys.length >= room) {
    return room + 1;
  }
  let rows = 1;
  for (const key of keys) {
    rows += rowsOf(key, room - rows + 1);
    pending.push((object as Record<string, unknown>)[key]);
  }
  return rows;
}

/** The rows of one text, counted up to `limit` at most: one, and one more per line feed. */
function rowsOf(text: string, limit: number): number {
  let rows = 1;
  let breakAt = text.indexOf(ROW_BREAK);
  while (breakAt !== -1 && rows < limit) {
    rows += 1;
    breakAt = text.indexOf(ROW_BREAK, breakAt + 1);
  }
  return rows;
}
