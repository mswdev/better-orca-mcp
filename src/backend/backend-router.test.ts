import { describe, expect, it } from "vitest";
import { createPairedTarget } from "../fleet/target.js";
import type { BackendResult, OrcaBackend } from "./backend.js";
import { SurfaceBackendRouter } from "./backend-router.js";

const TARGET = createPairedTarget({ name: "harness", environmentName: "harness" });

/** A backend that is never called. */
function fakeBackend(kind: OrcaBackend["kind"]): OrcaBackend {
  return {
    kind,
    call: async (): Promise<BackendResult> => {
      throw new Error("not called in routing tests");
    },
  };
}

describe("SurfaceBackendRouter", () => {
  it("routes cli operations to the CLI backend", async () => {
    const cli = fakeBackend("cli");
    const router = new SurfaceBackendRouter({ cli });

    const backend = await router.route(TARGET, { surface: "cli", name: "worktree list" });

    expect(backend).toBe(cli);
  });

  it("refuses rpc operations with not_supported while there is no native backend", async () => {
    const router = new SurfaceBackendRouter({ cli: fakeBackend("cli") });

    const routing = router.route(TARGET, { surface: "rpc", name: "git.diff" });

    await expect(routing).rejects.toMatchObject({
      code: "not_supported",
      target: "harness",
      operation: { surface: "rpc", name: "git.diff" },
    });
  });

  it("routes rpc operations to a native backend once one is supplied", async () => {
    const native = fakeBackend("native");
    const router = new SurfaceBackendRouter({ cli: fakeBackend("cli"), rpc: native });

    const backend = await router.route(TARGET, { surface: "rpc", name: "git.diff" });

    expect(backend).toBe(native);
  });
});

describe("SurfaceBackendRouter with both backends", () => {
  it("sends each surface to its own backend", async () => {
    const cli = fakeBackend("cli");
    const native = fakeBackend("native");
    const router = new SurfaceBackendRouter({ cli, rpc: native });

    const forCli = await router.route(TARGET, { surface: "cli", name: "status" });
    const forRpc = await router.route(TARGET, { surface: "rpc", name: "status.get" });

    expect(forCli).toBe(cli);
    expect(forRpc).toBe(native);
  });
});
