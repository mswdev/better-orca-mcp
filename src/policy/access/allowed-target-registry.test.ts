import { describe, expect, it } from "vitest";
import { FakeTargetRegistry, pairedTarget } from "../../test-support/gate/gate-fakes.js";
import { AllowedTargetRegistry } from "./allowed-target-registry.js";

const ALPHA = pairedTarget("alpha");
const HIDDEN = pairedTarget("hidden");
const BETA = pairedTarget("beta");

/** A registry over three targets that allows every name but `hidden`. */
function allowingAllButHidden(): AllowedTargetRegistry {
  const registry = new FakeTargetRegistry([ALPHA, HIDDEN, BETA]);
  return new AllowedTargetRegistry(registry, (name) => name !== "hidden");
}

describe("AllowedTargetRegistry", () => {
  it("lists only allowed targets, in the full registry's order", async () => {
    const registry = allowingAllButHidden();

    const targets = await registry.list();

    expect(targets).toEqual([ALPHA, BETA]);
  });

  it("gets an allowed target", async () => {
    expect(await allowingAllButHidden().get(BETA.name)).toEqual(BETA);
  });

  it("answers undefined for a target outside the allow-list, as for one that does not exist", async () => {
    const registry = allowingAllButHidden();

    expect(await registry.get(HIDDEN.name)).toBeUndefined();
    expect(await registry.get(pairedTarget("missing").name)).toBeUndefined();
  });
});
