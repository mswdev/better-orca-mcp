/**
 * Everything one smoke run creates in Docker carries the run's label, so cleanup removes exactly
 * those resources and nothing else on a Docker host that other people share.
 */
import { randomBytes } from "node:crypto";
import { runDocker } from "./docker-cli.js";
import { printLine } from "./report.js";

/** Label put on every container this test starts. */
const RUN_LABEL = "io.github.mswdev.better-orca-mcp.smoke-run";
/** Random bytes in a run id: short enough to read, unique enough for parallel runs. */
const RUN_ID_BYTES = 4;
/** Local image name; the image is never pushed. */
const IMAGE_REPOSITORY = "better-orca-mcp";

/** The Docker resources of one smoke run. */
export class SmokeRun {
  /** Random id of this run. */
  readonly id = randomBytes(RUN_ID_BYTES).toString("hex");
  /** Local tag of the image under test. */
  readonly imageTag = `${IMAGE_REPOSITORY}:smoke-${this.id}`;

  /**
   * Arguments that mark a new container as belonging to this run.
   *
   * @returns `--label` arguments for `docker run`.
   */
  labelArguments(): string[] {
    return ["--label", `${RUN_LABEL}=${this.id}`];
  }

  /**
   * Removes this run's containers (with their anonymous volumes) and its image, and prints what
   * was removed. Safe to call more than once; never throws.
   */
  cleanUp(): void {
    const filter = `label=${RUN_LABEL}=${this.id}`;
    const listing = runDocker(["ps", "--all", "--quiet", "--filter", filter]);
    const containers = listing.stdout.split("\n").filter((line) => line.length > 0);
    if (containers.length > 0) {
      runDocker(["rm", "--force", "--volumes", ...containers]);
    }
    const image = runDocker(["image", "rm", "--force", this.imageTag]);
    const imageNote = image.status === 0 ? `image ${this.imageTag}` : "no image";
    printLine(`  removed ${containers.length} container(s) and ${imageNote}`);
  }
}
