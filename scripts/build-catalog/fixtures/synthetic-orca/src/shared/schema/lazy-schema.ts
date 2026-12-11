// A small stand-in for Orca's lazy schema wrapper (`src/shared/schema/lazy-zod-schema.ts` at the
// pin): a proxy that builds the schema on first use and hides `processJSONSchema` from Zod's
// converter, which then falls back to its own processors.
import type { ZodType } from "zod";

export function lazySchema<T extends ZodType>(factory: () => T): T {
  let built: T | undefined;
  const resolve = (): T => {
    built ??= factory();
    return built;
  };
  const internals = () =>
    new Proxy(resolve()._zod as object, {
      get: (target, key) => (key === "processJSONSchema" ? undefined : Reflect.get(target, key)),
      has: (target, key) => key !== "processJSONSchema" && Reflect.has(target, key),
    });
  const proxy = new Proxy(
    {},
    {
      get(_target, key) {
        if (key === "_zod") {
          return internals();
        }
        const value = Reflect.get(resolve(), key);
        return typeof value === "function" ? value.bind(resolve()) : value;
      },
      has: (_target, key) => Reflect.has(resolve(), key),
      ownKeys: () => Reflect.ownKeys(resolve()),
      getOwnPropertyDescriptor(_target, key) {
        const descriptor = Reflect.getOwnPropertyDescriptor(resolve(), key);
        return descriptor ? { ...descriptor, configurable: true } : undefined;
      },
      getPrototypeOf: () => Reflect.getPrototypeOf(resolve()),
    },
  );
  return proxy as T;
}
