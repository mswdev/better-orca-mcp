/**
 * TEST SUPPORT ONLY: the real policy gate over the real CLI backend, as `src/index.ts` builds
 * them, for integration tests that call the policy layer directly. It reaches the containerised
 * Orca server paired as `harness`, so it refuses to run outside the harness runner container.
 */
import { SurfaceBackendRouter } from "../../backend/backend-router.js";
import { createOrcaAccess } from "../../backend/orca-access.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { loadEnv } from "../../config/env.js";
import { createPairedTarget, type Target } from "../../fleet/target.js";
import type { GatedCaller } from "../../policy/access/gated-call.js";
import { createPolicyConfig } from "../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../policy/engine/policy-gate.js";
import type { Tier } from "../../policy/tier.js";
import { assertInsideRunner, HARNESS_ENVIRONMENT_NAME } from "../orca-cli.js";
import { stdioAuth } from "./gate-fakes.js";

/** The paired harness server, as the registry names it. */
export const HARNESS_TARGET: Target = createPairedTarget({
  name: "harness",
  environmentName: HARNESS_ENVIRONMENT_NAME,
});

/**
 * A caller of the real gate, at a tier, for one tool name. Audit records are dropped.
 *
 * @param tool - The tool name the gate records.
 * @param tier - The caller's tier; `observe` by default, the lowest.
 * @returns The caller.
 * @throws Error outside the harness runner container.
 */
export function harnessCaller(tool: string, tier: Tier = "observe"): GatedCaller {
  assertInsideRunner();
  const env = loadEnv({ variables: process.env });
  const access = createOrcaAccess(env);
  const gate = new AuditedPolicyGate({
    lookup: getClassificationLookup(),
    config: createPolicyConfig({ ...env, ORCA_MCP_TIER: tier }),
    router: new SurfaceBackendRouter({ cli: access.backend }),
    turns: access.turns,
    audit: { record: async () => undefined },
  });
  return { gate, auth: stdioAuth(tier), mode: "stdio", tool };
}
