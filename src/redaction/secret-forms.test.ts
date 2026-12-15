import { describe, expect, it } from "vitest";
import { writtenForms } from "./secret-forms.js";

describe("writtenForms", () => {
  it("writes a value in each form an operator or a program writes it", () => {
    const forms = writtenForms(`it's "a" b&c=d/e+f ü\\`);

    expect(forms).toEqual([
      `it's \\"a\\" b&c=d/e+f ü\\\\`,
      "it's%20%22a%22%20b%26c%3Dd%2Fe%2Bf%20%C3%BC%5C",
      "it%27s+%22a%22+b%26c%3Dd%2Fe%2Bf+%C3%BC%5C",
      `it'\\''s "a" b&c=d/e+f ü\\`,
      "aXQncyAiYSIgYiZjPWQvZStmIMO8XA==",
      "aXQncyAiYSIgYiZjPWQvZStmIMO8XA",
    ]);
  });

  it("gives the value itself for a form that changes nothing", () => {
    const forms = writtenForms("plain-value-0123");

    expect(forms.slice(0, 4)).toEqual(Array(4).fill("plain-value-0123"));
  });
});
