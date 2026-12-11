import { describe, expect, it } from "vitest";
import { WASM } from "../wasm-api.js";
import { cacheOnSuccess, loadQuickJSModule } from "./wasm-module.js";

describe("loadQuickJSModule", () => {
  it("compiles the installed QuickJS once and shares it", async () => {
    const first = loadQuickJSModule();
    const second = loadQuickJSModule();

    expect(second).toBe(first);
    expect(await first).toBeInstanceOf(WASM.Module);
  });
});

describe("cacheOnSuccess", () => {
  it("loads again after a failure, and keeps a success", async () => {
    let attempts = 0;
    const module = await loadQuickJSModule();
    const load = cacheOnSuccess(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("not yet");
      }
      return module;
    });

    await expect(load()).rejects.toThrow("not yet");
    expect(await load()).toBe(module);
    expect(await load()).toBe(module);
    expect(attempts).toBe(2);
  });
});
