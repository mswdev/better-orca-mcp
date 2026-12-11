import type { QuickJSContext, QuickJSHandle, QuickJSRuntime } from "quickjs-emscripten-core";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_WORKER_LIMITS,
  FakeGuestChannel,
  LeakCheckedQuickJS,
} from "../../test-support/sandbox/in-process.js";
import { GuestCalls, type GuestSender } from "./guest-calls.js";
import type { PreludeHooks } from "./guest-prelude.js";

let quickjs: LeakCheckedQuickJS;
let runtime: QuickJSRuntime;
let vm: QuickJSContext;

beforeAll(async () => {
  quickjs = await LeakCheckedQuickJS.create();
});

beforeEach(() => {
  runtime = quickjs.newRuntime();
  vm = runtime.newContext();
});

afterEach(() => {
  vm.dispose();
  runtime.dispose();
  quickjs.assertNoMemoryAllocated();
});

/** Calls a raw host function as the prelude would, and gives back what it returned. */
function callHook(hook: QuickJSHandle, ...args: QuickJSHandle[]): string {
  const result = vm.unwrapResult(vm.callFunction(hook, vm.undefined, ...args));
  const type = vm.typeof(result);
  result.dispose();
  return type;
}

function withHooks(
  sender: GuestSender,
  test: (hooks: PreludeHooks, calls: GuestCalls) => void,
): void {
  const calls = new GuestCalls(vm, { sender, limits: DEFAULT_WORKER_LIMITS });
  const hooks = calls.createHooks();
  try {
    test(hooks, calls);
  } finally {
    hooks.rawCall.dispose();
    hooks.rawLog.dispose();
    calls.dispose();
  }
}

describe("GuestCalls: the raw host functions", () => {
  it("gives undefined and sends nothing for a name that is not a host function", () => {
    const channel = new FakeGuestChannel();

    withHooks(channel, (hooks) => {
      const name = vm.newString("require");
      const payload = vm.newString("[]");

      expect(callHook(hooks.rawCall, name, payload)).toBe("undefined");
      expect(callHook(hooks.rawCall)).toBe("undefined");
      name.dispose();
      payload.dispose();
    });

    expect(channel.sent).toEqual([]);
  });

  it("gives undefined, never a host error, when sending fails", () => {
    const failingSender: GuestSender = {
      send: () => {
        throw new Error("channel closed at /path/to/data");
      },
    };

    withHooks(failingSender, (hooks) => {
      const name = vm.newString("targets");
      const line = vm.newString("hello");

      expect(callHook(hooks.rawCall, name, vm.undefined)).toBe("undefined");
      expect(callHook(hooks.rawLog, line)).toBe("undefined");
      name.dispose();
      line.dispose();
    });
  });

  it("ignores a log line that is not a string", () => {
    const channel = new FakeGuestChannel();

    withHooks(channel, (hooks) => {
      const notText = vm.newNumber(1);

      callHook(hooks.rawLog, notText);
      notText.dispose();
    });

    expect(channel.sent).toEqual([]);
  });

  it("frees the promise of a call still waiting when disposed", () => {
    const channel = new FakeGuestChannel();

    withHooks(channel, (hooks, calls) => {
      const name = vm.newString("targets");
      const payload = vm.newString("[]");

      expect(callHook(hooks.rawCall, name, payload)).toBe("object");
      expect(calls.pendingCount).toBe(1);
      name.dispose();
      payload.dispose();
    });

    expect(channel.calls).toEqual([
      { kind: "call", sequence: 1, function: "targets", arguments: "[]" },
    ]);
  });
});
