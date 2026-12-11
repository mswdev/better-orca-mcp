import type { ServerEvent } from "@modelcontextprotocol/server";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { createServerEvents } from "./server-events.js";

describe("createServerEvents", () => {
  it("publishes a resource update onto the bus", () => {
    const { bus, publisher } = createServerEvents(pino({ level: "silent" }));
    const events: ServerEvent[] = [];
    bus.subscribe((event) => events.push(event));

    publisher.resourceUpdated("test://resource");

    expect(events).toEqual([{ kind: "resource_updated", uri: "test://resource" }]);
  });

  it("publishes a resource list change onto the bus", () => {
    const { bus, publisher } = createServerEvents(pino({ level: "silent" }));
    const events: ServerEvent[] = [];
    bus.subscribe((event) => events.push(event));

    publisher.resourcesChanged();

    expect(events).toEqual([{ kind: "resources_list_changed" }]);
  });

  it("logs a listener that throws and still delivers to the others", () => {
    const lines: Record<string, unknown>[] = [];
    const logger = pino(
      { level: "trace" },
      { write: (line: string) => lines.push(JSON.parse(line)) },
    );
    const { bus, publisher } = createServerEvents(logger);
    const events: ServerEvent[] = [];
    bus.subscribe(() => {
      throw new Error("listener broke");
    });
    bus.subscribe((event) => events.push(event));

    publisher.resourcesChanged();

    expect(events).toHaveLength(1);
    expect(lines).toMatchObject([{ level: 50, msg: "A change listener failed" }]);
  });
});
