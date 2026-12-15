import type { OperationAddress } from "../catalog/operation.js";
import type { Target } from "../fleet/target.js";
import type { BackendRouter, OrcaBackend } from "./backend.js";
import { OrcaBackendError } from "./errors.js";

/** The backend for each operation surface. */
export interface SurfaceBackends {
  /** Runs `cli:` operations: the CLI backend. */
  readonly cli: OrcaBackend;
  /** Runs `rpc:` operations: the native backend. The server always supplies it; tests may not. */
  readonly rpc?: OrcaBackend;
}

/**
 * Routes by operation surface: `cli:` to the CLI backend, `rpc:` to the native backend. A router
 * built without a native backend, as only tests build one, fails `rpc:` with `not_supported`.
 */
export class SurfaceBackendRouter implements BackendRouter {
  /**
   * @param backends - The backend for each surface.
   */
  constructor(private readonly backends: SurfaceBackends) {}

  /** {@inheritDoc BackendRouter.route} */
  async route(target: Target, operation: OperationAddress): Promise<OrcaBackend> {
    const backend = operation.surface === "cli" ? this.backends.cli : this.backends.rpc;
    if (backend === undefined) {
      throw new OrcaBackendError({
        code: "not_supported",
        message: "Runtime RPC operations are not available yet.",
        target: target.name,
        operation,
      });
    }
    return backend;
  }
}
