/**
 * The walk over a runtime method's parameters that the gate's `rpc:` check uses. It lives beside
 * the rules it reads (`src/catalog/_shared/`), so the native backend's pins walk the same paths with
 * the same function.
 */
export * from "../../catalog/_shared/rpc-parameter-walk.js";
