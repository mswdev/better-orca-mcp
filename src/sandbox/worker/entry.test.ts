import { describe, expect, it } from "vitest";

describe("the worker entry point", () => {
  it("does nothing when loaded outside a sandbox worker", async () => {
    await expect(import("./entry.js")).resolves.toBeDefined();
  });
});
