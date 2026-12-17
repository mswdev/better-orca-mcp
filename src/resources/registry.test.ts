import { McpServer } from "@modelcontextprotocol/server";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { AnswerTurns } from "../backend/_shared/answer-turns.js";
import { loadEnv } from "../config/env.js";
import { ORCA_CATALOG_RESOURCE } from "./catalog/orca-catalog-resource.js";
import { ORCA_RPC_CATALOG_RESOURCE } from "./catalog/orca-rpc-catalog-resource.js";
import { ORCA_DOCTOR_RESOURCE } from "./doctor/orca-doctor-resource.js";
import { ORCA_AGENTS_STATUS_RESOURCE } from "./live/orca-agents-status-resource.js";
import { ORCA_NOTIFICATIONS_RESOURCE } from "./live/orca-notifications-resource.js";
import {
  RESOURCE_REGISTRATIONS,
  type ResourceDependencies,
  type ResourceRegistration,
  registerResources,
} from "./registry.js";
import { ORCA_TARGETS_RESOURCE } from "./targets/orca-targets-resource.js";

/** Resource dependencies made of fakes that fail if anything calls them. */
function createFakeResourceDependencies(): ResourceDependencies {
  const unused = async () => {
    throw new Error("registration must not call this");
  };
  return {
    gate: {
      turns: new AnswerTurns(),
      authorize: unused,
      execute: unused,
      openServerSubscription: unused,
      authorizeStreamRead: unused,
      recordStreamRead: unused,
      readPage: unused,
    },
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

  it("registers orca://targets, orca://doctor, the catalogs and the live resources by default, calling nothing", () => {
    const server = new McpServer({ name: "test", version: "0.0.0" });

    registerResources(server, createFakeResourceDependencies());

    expect(RESOURCE_REGISTRATIONS).toEqual([
      ORCA_TARGETS_RESOURCE,
      ORCA_DOCTOR_RESOURCE,
      ORCA_CATALOG_RESOURCE,
      ORCA_RPC_CATALOG_RESOURCE,
      ORCA_AGENTS_STATUS_RESOURCE,
      ORCA_NOTIFICATIONS_RESOURCE,
    ]);
  });
});
