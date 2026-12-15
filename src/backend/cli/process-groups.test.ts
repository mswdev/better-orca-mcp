import { describe, expect, it } from "vitest";
import {
  ProcessGroup,
  type ProcessTree,
  RunningProcesses,
  type StopSignal,
} from "./process-groups.js";

/** A tree that records the signals it was sent. */
class RecordingTree implements ProcessTree {
  readonly signals: StopSignal[] = [];

  signal(signal: StopSignal): void {
    this.signals.push(signal);
  }
}

/** An exit hook that keeps its listeners, so a test can fire them. */
class FakeExitHook {
  readonly listeners: (() => void)[] = [];

  on(_event: "exit", listener: () => void): void {
    this.listeners.push(listener);
  }
}

describe("ProcessGroup", () => {
  it("signals the whole group, by its negative id", () => {
    const sent: [number, StopSignal][] = [];

    new ProcessGroup(4242, (pid, signal) => void sent.push([pid, signal])).signal("SIGTERM");

    expect(sent).toEqual([[-4242, "SIGTERM"]]);
  });

  it("never throws for a group that is already gone", () => {
    const group = new ProcessGroup(4242, () => {
      throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
    });

    expect(() => group.signal("SIGKILL")).not.toThrow();
  });
});

describe("RunningProcesses", () => {
  it("hooks the process's exit once, on the first tree it lists", () => {
    const hook = new FakeExitHook();
    const running = new RunningProcesses(hook);

    running.add(new RecordingTree());
    running.add(new RecordingTree());

    expect(hook.listeners).toHaveLength(1);
  });

  it("sends SIGKILL to every tree still listed when the process exits, and forgets them", () => {
    const hook = new FakeExitHook();
    const running = new RunningProcesses(hook);
    const [listed, removed] = [new RecordingTree(), new RecordingTree()];
    running.add(listed);
    running.add(removed);
    running.remove(removed);

    for (const listener of hook.listeners) {
      listener();
    }

    expect(listed.signals).toEqual(["SIGKILL"]);
    expect(removed.signals).toEqual([]);
    expect(running.size).toBe(0);
  });
});
