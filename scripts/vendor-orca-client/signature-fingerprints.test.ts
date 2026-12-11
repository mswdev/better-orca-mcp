import { describe, expect, it } from "vitest";
import { declarationFingerprint, declarationText } from "./signature-fingerprints.js";

const SOURCE = `
import { x } from './x'

export function sendRequest<TResult>(
  method: string,
  options: { timeoutMs: number } = {}
): Promise<{ ok: true }> {
  const ignored = '{ not a body }' // { nor this
  return run(method)
}

export class ClientError extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
}

export interface Callbacks {
  onClose?: () => void
}

export const LIMIT =
  4 * 1024

export type Stage =
  | 'connect'
  | 'runtime'

export declare function bodiless(): void;
`;

describe("declarationText", () => {
  it("takes a function's head up to its body, past object types and braces in strings", () => {
    const text = declarationText(SOURCE, "sendRequest");

    expect(text.startsWith("export function sendRequest<TResult>(")).toBe(true);
    expect(text.trimEnd().endsWith("Promise<{ ok: true }>")).toBe(true);
  });

  it("takes a whole class or interface", () => {
    expect(declarationText(SOURCE, "ClientError").trimEnd().endsWith("  }\n}")).toBe(true);
    expect(declarationText(SOURCE, "Callbacks")).toBe(
      "export interface Callbacks {\n  onClose?: () => void\n}",
    );
  });

  it("takes a constant or type alias across its continuation lines", () => {
    expect(declarationText(SOURCE, "LIMIT")).toBe("export const LIMIT =\n  4 * 1024");
    expect(declarationText(SOURCE, "Stage")).toBe(
      "export type Stage =\n  | 'connect'\n  | 'runtime'",
    );
  });

  it("refuses a name declared other than once, and a function without a body", () => {
    expect(() => declarationText(SOURCE, "missing")).toThrow(/found 0/);
    expect(() => declarationText(`${SOURCE}\nexport const LIMIT = 1\n`, "LIMIT")).toThrow(
      /found 2/,
    );
    expect(() => declarationText(SOURCE, "bodiless")).toThrow(/no body/);
  });
});

describe("declarationFingerprint", () => {
  it("ignores whitespace and changes with the signature", () => {
    const reformatted = SOURCE.replace("method: string,", "method:   string ,");
    const changed = SOURCE.replace("method: string,", "method: number,");

    expect(declarationFingerprint(SOURCE, "sendRequest")).toMatch(/^[0-9a-f]{64}$/);
    expect(declarationFingerprint(reformatted, "sendRequest")).not.toBe(
      declarationFingerprint(changed, "sendRequest"),
    );
    expect(declarationFingerprint(SOURCE.replace(/\n {2}/g, "\n    "), "sendRequest")).toBe(
      declarationFingerprint(SOURCE, "sendRequest"),
    );
  });
});
