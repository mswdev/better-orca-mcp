import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/**
 * Why no artifacts method is below `admin`: `apiUrl` sends the runtime's own Orca cloud session
 * token to an address the caller picks.
 */
const CALLER_ENDPOINT =
  "`apiUrl` picks the artifact service Orca sends the profile's Orca cloud session token to as a bearer token: any https host under onorca.dev or orca.dev, or any https service on this host's loopback, so the caller can hand the runtime's credential to an address it chooses.";

/** Where every artifacts method resolves the service address and the token it sends there. */
const CLOUD_AUTH = [
  "src/main/artifacts/artifact-cloud-config.ts:13-34",
  "src/main/artifacts/artifact-cloud-service.ts:226-275",
  "src/main/artifacts/artifact-cloud-request.ts:35-55",
];

/** Classification of shared artifacts (`artifacts`): pages and documents published from this host's Orca profile to Orca's artifact service under a public link. */
export const RPC_ARTIFACT_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:artifacts.delete", "destructive", {
    reason: `Deletes the artifact \`id\` at Orca's artifact service and forgets its local share record; its link stops working and the artifact cannot be brought back. ${CALLER_ENDPOINT}`,
    source: rpcSource(
      "artifacts/artifacts.ts:52-58",
      "src/main/artifacts/artifact-cloud-service.ts:185-200",
      ...CLOUD_AUTH,
    ),
  }),
  entry("rpc:artifacts.getPublishedLink", "admin", {
    reason: `Returns the public link of the artifact this profile shared from \`sourceKey\`, from the local share record; anyone with the link can open the artifact, which is what it is for. ${CALLER_ENDPOINT}`,
    source: rpcSource(
      "artifacts/artifacts.ts:17-23",
      "src/main/artifacts/artifact-cloud-service.ts:85-100",
      ...CLOUD_AUTH,
    ),
  }),
  entry("rpc:artifacts.list", "admin", {
    reason: `Lists the artifacts of this host's Orca account at Orca's artifact service, each with its public link. ${CALLER_ENDPOINT}`,
    source: rpcSource(
      "artifacts/artifacts.ts:10-16",
      "src/main/artifacts/artifact-cloud-service.ts:76-83",
      ...CLOUD_AUTH,
    ),
  }),
  entry("rpc:artifacts.publish", "destructive", {
    reason: `Uploads the caller's \`content\` to Orca's artifact service and returns its public link, creating the artifact or replacing the one shared from \`sourceKey\`; what is published under a public link cannot be recalled, and a replaced version is gone. Refused when the team or the host turns sharing off. ${CALLER_ENDPOINT}`,
    source: rpcSource(
      "artifacts/artifacts.ts:31-37",
      "src/main/artifacts/artifact-cloud-service.ts:110-117,203-224",
      "src/main/artifacts/artifact-publisher.ts",
      ...CLOUD_AUTH,
    ),
  }),
  entry("rpc:artifacts.share", "destructive", {
    reason: `Uploads the caller's \`content\` to Orca's artifact service as a new artifact and returns its public link; what is published under a public link cannot be recalled. Refused when the team or the host turns sharing off. ${CALLER_ENDPOINT}`,
    source: rpcSource(
      "artifacts/artifacts.ts:24-30",
      "src/main/artifacts/artifact-cloud-service.ts:102-108,203-224",
      "src/main/artifacts/artifact-publisher.ts",
      ...CLOUD_AUTH,
    ),
  }),
  entry("rpc:artifacts.unshare", "destructive", {
    reason: `Deletes the artifact this profile shared from \`sourceKey\` at Orca's artifact service, with its edit token, and forgets the local share record; the link stops working and the artifact cannot be brought back. ${CALLER_ENDPOINT}`,
    source: rpcSource(
      "artifacts/artifacts.ts:45-51",
      "src/main/artifacts/artifact-cloud-service.ts:157-183",
      ...CLOUD_AUTH,
    ),
  }),
  entry("rpc:artifacts.update", "destructive", {
    reason: `Replaces the content of the artifact this profile shared from \`sourceKey\` at Orca's artifact service with the caller's \`content\`, under the same public link; the previous version is gone and the new one is published. Refused when the team or the host turns sharing off. ${CALLER_ENDPOINT}`,
    source: rpcSource(
      "artifacts/artifacts.ts:38-44",
      "src/main/artifacts/artifact-cloud-service.ts:119-155,203-224",
      ...CLOUD_AUTH,
    ),
  }),
];
