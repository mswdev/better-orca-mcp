/**
 * The redactor's budget for one call: how many rows it reads, and at the strict level how many
 * characters (at the content level only when its caller sets a character budget). A call over
 * either is withheld whole, before any per-row state is built or any pattern runs.
 *
 * Rows. The row model keeps a few values for every row of a call, and some of its rules read
 * across rows with no bound on how far: a chain of narrow rows (`narrow-rows.ts`) goes on for as
 * long as the rows stay narrow, and a registered secret cut by row breaks spans as many rows as it
 * has characters (`row-breaks.ts`). So the rows cannot be redacted in windows of fixed size with
 * the same result. Every string is one row, plus one for each row break in it (`row-breaks.ts`, the
 * breaks the redactor splits at), whether it is a value or an object's key; every other item, and every array and object, is one row too, since
 * walking and copying it costs a step and a slot.
 *
 * Characters, at the strict level. Its key-value, flag and header rules remove a value with a
 * callback per match, at about 300 bytes of heap a removal, so one row dense with `token=x` pairs
 * ends a 560 MiB heap at 16 to 20 Mi characters. The strict level reads errors, log lines, audit
 * records and confirmations, which are short by nature. Every string and key counts its length.
 * The content level counts characters only for a caller that sets {@link RedactionBudget}'s
 * `contentCharacters`; every other content call is bounded by rows alone, as answers are.
 *
 * Counting reads each string's row breaks with the redactor's own pattern (`countRows`) and stops
 * as soon as either count passes its budget: it takes about 35 ms on a 64 MiB text, whichever
 * break fills it, and about 110 ms on an object with half a million keys.
 *
 * The figures here were measured on Node 24 (the image's, and the one CI runs) and on Node 26,
 * under a 560 MiB heap; a later Node may move them.
 */
import { countRows } from "./row-breaks.js";

/**
 * The most rows one call redacts. An honest answer from Orca at the pin holds far fewer: a
 * terminal read returns at most 2,000 lines, a file read at most 512 KiB, a paired runtime's
 * answer at most 4 MiB, and a listing of a worktree's files one row per file. At this budget the
 * costliest rows measured (rows of 62 base64 characters, and a key and a value per row) take at
 * most about 2.5 seconds and fit in a 200 MiB heap; three times as many, with no budget, end a
 * process with a 560 MiB heap. It bounds rows, not the removals within one row: the redactor's
 * memory for one row dense in removals is bounded by the size of the answer, which the backends
 * cap at 16 Mi; measured worst 59% of a 560 MiB heap there.
 */
export const ROW_BUDGET = 1_048_576;

/**
 * The most characters one call redacts at the strict level. Its largest honest input is one
 * argument of a client's call in an audit record, which a request bounds: 1 MiB over HTTP, and
 * 10 MiB over stdio (the MCP SDK's read buffer), where an argument over this budget is withheld on
 * its own and the record keeps the rest. Orca's error messages and log lines are far shorter. At
 * this budget the densest strict shapes measured (`token=x` pairs in one row or in a list) peak
 * under 270 MiB resident, under half of a 560 MiB heap, and take under a second.
 */
export const STRICT_CHARACTER_BUDGET = 4 * 1_048_576;

/**
 * What replaces a value, a text or the first of a list of lines that has more rows than the
 * budget. It is not the marker of a removed secret (`marker.ts`): a reader can tell "too many rows
 * to check" from "a secret was here". No redaction rule changes it.
 */
export const WITHHELD = "[withheld: too many rows to check for secrets]";

/**
 * As {@link WITHHELD}, for a call with more characters than its level's character budget: every
 * strict call, and a content call whose caller set one. A call over both budgets gets whichever
 * marker the count reaches first.
 */
export const WITHHELD_TOO_LONG = "[withheld: too long to check for secrets]";

/** The limits of one call of the redactor, whatever its level. */
export interface RedactionBudget {
  /** The most rows, at both levels. */
  readonly rows: number;
  /** The most characters at the strict level, counting every string and key. */
  readonly strictCharacters: number;
  /**
   * The most characters at the content level, counted the same way. Absent, as in
   * {@link REDACTION_BUDGET}, the content level counts no characters.
   */
  readonly contentCharacters?: number;
}

/** The budget the redactor uses outside tests of its boundary. */
export const REDACTION_BUDGET: RedactionBudget = {
  rows: ROW_BUDGET,
  strictCharacters: STRICT_CHARACTER_BUDGET,
};

/** The limits of one call at its level. */
export interface CallBudget {
  /** The most rows. */
  readonly rows: number;
  /**
   * The most characters, counting every string and key: unbounded at the content level unless
   * the caller set {@link RedactionBudget.contentCharacters}.
   */
  readonly characters: number;
}

/**
 * Why a list of lines, read as consecutive rows, is over a budget.
 *
 * @param lines - The lines a call redacts together.
 * @param budget - The call's limits.
 * @returns {@link WITHHELD} or {@link WITHHELD_TOO_LONG}, or `undefined` within the budget.
 */
export function linesOverBudget(lines: readonly string[], budget: CallBudget): string | undefined {
  const meter = new CallMeter(budget);
  for (const line of lines) {
    meter.addText(line);
    if (meter.isOver()) {
      break;
    }
  }
  return meter.withheldMarker();
}

/**
 * Why a JSON-like value is over a budget, counting every string and key by its rows and length
 * and every other item as one row (see the module documentation). Walks the value once, with its
 * own stack rather than recursion, and stops as soon as a count passes its budget. Each item is
 * charged its first row when it goes on the stack, so the stack never holds more items than the
 * row budget, whatever the value's shape.
 *
 * @param value - A JSON-like value: no cycles, no class instances.
 * @param budget - The call's limits.
 * @returns {@link WITHHELD} or {@link WITHHELD_TOO_LONG}, or `undefined` within the budget.
 */
export function valueOverBudget(value: unknown, budget: CallBudget): string | undefined {
  return countValue(value, budget).withheld;
}

/** What {@link countValue} counted of a value. */
export interface ValueCount {
  /** Its rows, counted as {@link valueOverBudget} counts them; past the budget, where it stopped. */
  readonly rows: number;
  /** Its characters, keys included; past the budget, where it stopped. */
  readonly characters: number;
  /** {@link WITHHELD} or {@link WITHHELD_TOO_LONG} when a count passed its budget. */
  readonly withheld?: string;
}

/**
 * The rows and characters of a JSON-like value, counted as {@link valueOverBudget} counts them and
 * with the same early stop, for a caller that weighs a value before it is redacted.
 *
 * @param value - A JSON-like value: no cycles, no class instances.
 * @param budget - The most rows and characters to count; counting stops soon after either passes.
 * @returns The counts, and the marker when the value is over the budget.
 * @example countValue({ a: "b\nc" }, REDACTION_BUDGET) // { rows: 4, characters: 4 }
 */
export function countValue(value: unknown, budget: CallBudget): ValueCount {
  const meter = new CallMeter(budget);
  meter.addValue(value);
  return meter.count();
}

/** The running counts of one call against its budget. */
class CallMeter {
  private rows = 0;
  private characters = 0;
  /**
   * The items of a value still to read, each already charged one row. Every item is a row at
   * least, so charging it when it is pushed keeps the stack within the row budget: an array that
   * ends in another large array, level after level, is over the budget before its levels fill the
   * stack, where counting each item only when it is read let every level's items wait at once.
   */
  private readonly pending: unknown[] = [];

  constructor(private readonly budget: CallBudget) {}

  /** Whether either count has passed its budget. */
  isOver(): boolean {
    return this.rows > this.budget.rows || this.characters > this.budget.characters;
  }

  /** The marker for the count that passed its budget, if one did. */
  withheldMarker(): string | undefined {
    if (this.rows > this.budget.rows) {
      return WITHHELD;
    }
    return this.characters > this.budget.characters ? WITHHELD_TOO_LONG : undefined;
  }

  /** The counts so far, with the marker for a count past its budget. */
  count(): ValueCount {
    const withheld = this.withheldMarker();
    const counts = { rows: this.rows, characters: this.characters };
    return withheld === undefined ? counts : { ...counts, withheld };
  }

  /** Counts one text: its rows, up to one past the room left, and its length. */
  addText(text: string): void {
    this.rows += countRows(text, this.budget.rows - this.rows + 1);
    this.characters += text.length;
  }

  /** Counts a whole value, item by item, until it is read or a count passes its budget. */
  addValue(value: unknown): void {
    this.rows += 1;
    this.pending.push(value);
    while (this.pending.length > 0 && !this.isOver()) {
      this.addPendingItem(this.pending.pop());
    }
  }

  /** Counts an item whose first row was charged when it was pushed, and pushes its children. */
  private addPendingItem(item: unknown): void {
    if (typeof item === "string") {
      this.rows -= 1;
      this.addText(item);
    } else if (Array.isArray(item)) {
      this.addArray(item);
    } else if (item !== null && typeof item === "object") {
      this.addObject(item);
    }
  }

  /**
   * Charges an array's items a row each and pushes them. One with more items than rows are left
   * is over at once, before any item is read.
   */
  private addArray(items: readonly unknown[]): void {
    this.rows += items.length;
    if (this.isOver()) {
      return;
    }
    for (const item of items) {
      this.pending.push(item);
    }
  }

  /** Charges an object's values a row each, counts its keys, and pushes its values. */
  private addObject(object: object): void {
    const keys = Object.keys(object);
    this.rows += keys.length;
    for (const key of keys) {
      if (this.isOver()) {
        return;
      }
      this.addText(key);
      this.pending.push((object as Record<string, unknown>)[key]);
    }
  }
}
