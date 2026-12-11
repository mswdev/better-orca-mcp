import { describe, expect, it } from "vitest";
import { Inbox } from "./inbox.js";

describe("Inbox", () => {
  it("hands queued messages out oldest first", async () => {
    const inbox = new Inbox<number>();
    inbox.push(1);
    inbox.push(2);

    expect([await inbox.next(), await inbox.next()]).toEqual([1, 2]);
  });

  it("hands a message straight to a reader that waits", async () => {
    const inbox = new Inbox<string>();
    const next = inbox.next();

    inbox.push("answer");

    expect(await next).toBe("answer");
  });
});
