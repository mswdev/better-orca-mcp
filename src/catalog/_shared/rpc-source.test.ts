import { describe, expect, it } from "vitest";
import { RPC_METHODS_DIRECTORY, rpcSource } from "./rpc-source.js";

describe("rpcSource", () => {
  it("places a bare file under Orca's runtime-method directory", () => {
    expect(rpcSource("git/git.ts:12")).toBe(`${RPC_METHODS_DIRECTORY}git/git.ts:12`);
  });

  it("keeps a path from the repository root and joins references with semicolons", () => {
    const source = rpcSource("git/git.ts:12", "src/main/git/diff.ts");

    expect(source).toBe("src/main/runtime/rpc/methods/git/git.ts:12; src/main/git/diff.ts");
  });
});
