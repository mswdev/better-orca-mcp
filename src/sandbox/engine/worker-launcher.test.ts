import { describe, expect, it } from "vitest";
import { SANDBOX_WORKER_ENTRY, workerEntryFor } from "./worker-launcher.js";

describe("workerEntryFor", () => {
  it("starts the built worker beside the bundle, with no Node options", () => {
    const entry = workerEntryFor("file:///path/to/app/dist/index.js");

    expect(entry).toEqual({
      url: new URL("file:///path/to/app/dist/sandbox-worker.js"),
      execArgv: [],
    });
  });

  it("starts the worker's TypeScript entry point through tsx when run from source", () => {
    const entry = workerEntryFor("file:///path/to/app/src/sandbox/engine/worker-launcher.ts");

    expect(entry).toEqual({
      url: new URL("file:///path/to/app/src/sandbox/worker/entry.ts"),
      execArgv: ["--import", "tsx"],
    });
  });

  it("is chosen from this module, which tests load from source", () => {
    expect(SANDBOX_WORKER_ENTRY.url.pathname.endsWith("/src/sandbox/worker/entry.ts")).toBe(true);
  });
});
