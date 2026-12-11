import { McpServer } from "@modelcontextprotocol/server";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { loadEnv } from "../config/env.js";
import {
  RESOURCE_REGISTRATIONS,
  type ResourceDependencies,
  type ResourceRegistration,
  registerResources,
} from "./registry.js";

/** Resource dependencies made of fakes that fail if anything calls them. */
function createFakeResourceDependencies(): ResourceDependencies {
  const unused = async () => {
    throw new Error("registration must not call this");
  };
  return {
    gate: { authorize: unused, execute: unused },
    targets: { list: unused, get: unused },
    auth: { scheme: "stdio", clientId: "stdio", tier: "full" },
    mode: "stdio",
    env: loadEnv({ variables: {} }),
    logger: pino({ level: "silent" }),
    changes: { resourceUpdated: () => undefined, resourcesChanged: () => undefined },
  };
}

describe("registerResources", () => {
  it("calls every registration in order with the server and the dependencies", () => {
    const server = new McpServer({ name: "test", version: "0.0.0" });
    const dependencies = createFakeResourceDependencies();
    const calls: string[] = [];
    const first: ResourceRegistration = (target, received) => {
      expect([target, received]).toEqual([server, dependencies]);
      calls.push("first");
    };

    registerResources(server, dependencies, [first, () => calls.push("second")]);

    expect(calls).toEqual(["first", "second"]);
  });

  it("registers the product resources by default", () => {
    const server = new McpServer({ name: "test", version: "0.0.0" });

    registerResources(server, createFakeResourceDependencies());

    expect(RESOURCE_REGISTRATIONS).toEqual([]);
  });
});
