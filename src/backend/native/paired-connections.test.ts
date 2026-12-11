import { afterEach, describe, expect, it } from "vitest";
import { type PairedTarget, parseTargetName } from "../../fleet/target.js";
import { clearSecretValues, REDACTED, redactText } from "../../redaction.js";
import {
  FAKE_DEVICE_TOKEN,
  FAKE_HOST_PUBLIC_KEY,
  FakeOrcaClient,
} from "../../test-support/native/fake-orca-client.js";
import type { CallContext } from "../_shared/error-shaping.js";
import { PairedConnections, registerCredentialSecrets } from "./paired-connections.js";

const DATA_DIRECTORY = "/path/to/data";
const TARGET: PairedTarget = {
  kind: "paired",
  name: parseTargetName("harness"),
  environmentName: "harness",
};
const CONTEXT: CallContext = {
  target: TARGET.name,
  operation: { surface: "rpc", name: "status.get" },
};

afterEach(() => clearSecretValues());

describe("PairedConnections", () => {
  it("reads the store in the data directory and selects the target's environment", () => {
    const client = new FakeOrcaClient();
    const connections = new PairedConnections(client, DATA_DIRECTORY, () => undefined);

    const connection = connections.resolve(TARGET, CONTEXT);

    expect(client.storeReads).toEqual([DATA_DIRECTORY]);
    expect(connection.credential).toEqual({ deviceToken: FAKE_DEVICE_TOKEN });
  });

  it("points the host latch at the data directory once, and sends warnings to the sink", () => {
    const client = new FakeOrcaClient();
    const warn = (): void => undefined;
    const connections = new PairedConnections(client, DATA_DIRECTORY, warn);

    connections.resolve(TARGET, CONTEXT);
    connections.resolve(TARGET, CONTEXT);

    expect(client.latchDirectories).toEqual([DATA_DIRECTORY]);
    expect(client.warningSinks).toEqual([warn]);
  });

  it("registers the device token and host key as secrets", () => {
    const connections = new PairedConnections(
      new FakeOrcaClient(),
      DATA_DIRECTORY,
      () => undefined,
    );

    connections.resolve(TARGET, CONTEXT);

    expect(redactText(`${FAKE_DEVICE_TOKEN} ${FAKE_HOST_PUBLIC_KEY}`)).toBe(
      `${REDACTED} ${REDACTED}`,
    );
  });

  it.each([
    ["an unknown environment", (client: FakeOrcaClient) => client.environments.splice(0)],
    [
      "an ambiguous name",
      (client: FakeOrcaClient) =>
        client.environments.push({ id: "env-2", name: "harness", deviceToken: "fake-other-token" }),
    ],
    [
      "an unreadable store",
      (client: FakeOrcaClient) => {
        client.storeError = new Error("cannot read /path/to/data/environments.json");
      },
    ],
  ])("refuses %s as target_unauthenticated without Orca's text", (_case, arrange) => {
    const client = new FakeOrcaClient();
    arrange(client);
    const connections = new PairedConnections(client, DATA_DIRECTORY, () => undefined);

    const resolving = () => connections.resolve(TARGET, CONTEXT);

    expect(resolving).toThrow(
      expect.objectContaining({
        code: "target_unauthenticated",
        message:
          "No single saved pairing matches this target; list the targets again or re-pair it.",
      }),
    );
  });
});

describe("registerCredentialSecrets", () => {
  it("registers strings under credential keys at any reasonable depth", () => {
    registerCredentialSecrets({ outer: { inner: { authToken: "fake-nested-token-value" } } });

    expect(redactText("fake-nested-token-value")).toBe(REDACTED);
  });

  it("ignores values that are not objects, and stops at its depth limit", () => {
    const tooDeep = {
      a: { b: { c: { d: { e: { f: { g: { token: "fake-too-deep-value" } } } } } } },
    };

    registerCredentialSecrets("fake-plain-string-value");
    registerCredentialSecrets(tooDeep);

    expect(redactText("fake-plain-string-value fake-too-deep-value")).toBe(
      "fake-plain-string-value fake-too-deep-value",
    );
  });
});
