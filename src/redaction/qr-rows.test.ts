import { describe, expect, it } from "vitest";
import { FAKE_QR_TERMINAL_ROWS, FAKE_QR_UTF8_ROWS } from "../test-support/redaction/fake-qr.js";
import { findQrRows } from "./qr-rows.js";

const ESCAPE = String.fromCharCode(0x1b);

/** The rows a screen shows of a drawing: colour codes gone, trailing spaces trimmed, no blanks. */
function asScreenRows(rows: readonly string[]): string[] {
  return rows
    .map((row) => row.replace(new RegExp(`${ESCAPE}\\[[0-9;]*m`, "g"), "").trimEnd())
    .filter((row) => row.length > 0);
}

describe("findQrRows", () => {
  it.each([
    ["the terminal drawing, raw", FAKE_QR_TERMINAL_ROWS],
    ["the terminal drawing, as a screen shows it", asScreenRows(FAKE_QR_TERMINAL_ROWS)],
    ["the UTF-8 drawing", FAKE_QR_UTF8_ROWS],
    ["the UTF-8 drawing, as a screen shows it", asScreenRows(FAKE_QR_UTF8_ROWS)],
  ])("finds every drawn row of %s", (_name, rows) => {
    const isQrRow = findQrRows(rows);

    const drawnRowsMissed = rows.filter((row, index) => /[▀▄█]/.test(row) && !isQrRow[index]);
    expect(drawnRowsMissed).toEqual([]);
  });

  it("finds a row of the drawing read on its own, with its carriage return", () => {
    const row = `${asScreenRows(FAKE_QR_UTF8_ROWS)[5]}\r`;

    expect(findQrRows([row])).toEqual([true]);
  });

  it("leaves a lone progress bar of full blocks", () => {
    expect(findQrRows(["building", "████████████      ", "50%"])).toEqual([false, false, false]);
  });

  it("removes two progress bars of full blocks on consecutive rows, which look like a drawing", () => {
    expect(findQrRows(["████████", "██████  "])).toEqual([true, true]);
  });

  it.each([
    ["a progress bar with its percentage", "████████▌     50%"],
    ["a row of spaces", "        "],
    ["an empty row", ""],
    ["text after blocks", "▀▀▀▀ done"],
    ["a QR row after a log prefix (a named hole)", "[log] ▀▄█▀ ▄▄█"],
    ["a QR row inside a pane border (a named hole)", "│▀▄█▀ ▄▄█│"],
  ])("leaves %s", (_name, row) => {
    expect(findQrRows([row, "▄▄▄▄"])[0]).toBe(false);
  });
});
