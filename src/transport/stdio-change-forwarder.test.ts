import { InMemoryServerEventBus, McpServer, type ServerEvent } from "@modelcontextprotocol/server";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import type { ProtocolEra } from "../server.js";
import { StdioChangeForwarder } from "./stdio-change-forwarder.js";

/** A real server whose notification senders record what they were asked to send. */
function recordingServer(failure?: Error) {
  const server = new McpServer({ name: "test", version: "0.0.0" });
  const sent: string[] = [];
  const record = (notification: string) => async () => {
    sent.push(notification);
    if (failure !== undefined) {
      throw failure;
    }
  };
  server.server.sendResourceUpdated = async ({ uri }) => record(`updated ${uri}`)();
  server.server.sendResourceListChanged = record("resources");
  server.server.sendToolListChanged = record("tools");
  server.server.sendPromptListChanged = record("prompts");
  return { server, sent };
}

const EVERY_EVENT: readonly ServerEvent[] = [
  { kind: "resource_updated", uri: "test://resource" },
  { kind: "resources_list_changed" },
  { kind: "tools_list_changed" },
  { kind: "prompts_list_changed" },
];

/** Lets pending promise callbacks run. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** Publishes every event kind to a forwarder with one attached server of the given era. */
function forwardEveryEvent(era: ProtocolEra): string[] {
  const bus = new InMemoryServerEventBus();
  const forwarder = new StdioChangeForwarder(bus, pino({ level: "silent" }));
  const { server, sent } = recordingServer();
  forwarder.attach(server, era);
  for (const event of EVERY_EVENT) {
    bus.publish(event);
  }
  return sent;
}

describe("StdioChangeForwarder", () => {
  it("forwards every event kind to a 2026-07-28 connection", () => {
    expect(forwardEveryEvent("modern")).toEqual([
      "updated test://resource",
      "resources",
      "tools",
      "prompts",
    ]);
  });

  it("forwards list changes but no resource updates to a 2025-era connection", () => {
    expect(forwardEveryEvent("legacy")).toEqual(["resources", "tools", "prompts"]);
  });

  it("returns the server it attaches", () => {
    const forwarder = new StdioChangeForwarder(
      new InMemoryServerEventBus(),
      pino({ level: "silent" }),
    );
    const { server } = recordingServer();

    expect(forwarder.attach(server, "modern")).toBe(server);
  });

  it("stops forwarding to a server once it closes", () => {
    const bus = new InMemoryServerEventBus();
    const forwarder = new StdioChangeForwarder(bus, pino({ level: "silent" }));
    const { server, sent } = recordingServer();
    forwarder.attach(server, "modern");

    server.server.onclose?.();
    bus.publish({ kind: "tools_list_changed" });

    expect(sent).toEqual([]);
  });

  it("stops forwarding to every server once it closes itself", () => {
    const bus = new InMemoryServerEventBus();
    const forwarder = new StdioChangeForwarder(bus, pino({ level: "silent" }));
    const { server, sent } = recordingServer();
    forwarder.attach(server, "modern");

    forwarder.close();
    bus.publish({ kind: "tools_list_changed" });

    expect(sent).toEqual([]);
  });

  it("logs a notification that cannot be sent", async () => {
    const lines: Record<string, unknown>[] = [];
    const logger = pino(
      { level: "trace" },
      { write: (line: string) => lines.push(JSON.parse(line)) },
    );
    const bus = new InMemoryServerEventBus();
    const forwarder = new StdioChangeForwarder(bus, logger);
    forwarder.attach(recordingServer(new Error("not connected")).server, "modern");

    bus.publish({ kind: "tools_list_changed" });
    await settle();

    expect(lines).toMatchObject([
      { level: 40, msg: "Could not send a change notification over stdio" },
    ]);
  });
});
