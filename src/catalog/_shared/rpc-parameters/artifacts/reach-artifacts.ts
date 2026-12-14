import { type RpcParameterReach, selectorReach, valueReach } from "../reach-row.js";

/** Every artifacts method; each takes `apiUrl` and `authToken`. */
const ARTIFACT_METHODS = [
  "artifacts.delete",
  "artifacts.getPublishedLink",
  "artifacts.list",
  "artifacts.publish",
  "artifacts.share",
  "artifacts.unshare",
  "artifacts.update",
];

/** Where Orca checks the service address and sends the token to it. */
const ENDPOINT_SOURCE =
  "src/main/artifacts/artifact-cloud-config.ts:13-34; src/main/artifacts/artifact-cloud-request.ts:35-55";

/** What the parameters of the runtime's artifacts methods reach. */
export const RPC_ARTIFACT_PARAMETER_REACH: readonly RpcParameterReach[] = ARTIFACT_METHODS.flatMap(
  (method) => [
    selectorReach(method, "apiUrl", {
      selector: "other-machine",
      detail:
        "the artifact service address: any https host under onorca.dev or orca.dev, or any https service on the host's loopback, which receives the Orca cloud session token",
      source: ENDPOINT_SOURCE,
    }),
    valueReach(method, "authToken", {
      kind: "secret",
      detail:
        "an Orca cloud token sent as the bearer token in place of the profile's session; Orca takes it only in development builds",
      source: "src/main/artifacts/artifact-cloud-service.ts:233-245",
    }),
  ],
);
