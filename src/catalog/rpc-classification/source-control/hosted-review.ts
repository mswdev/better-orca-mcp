import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of hosted reviews (`hostedReview`): a branch's pull or merge request on the repository's forge (GitHub, GitLab, Bitbucket, Azure DevOps or Gitea), reached with the runtime's own credentials for the host the repository's remote names. */
export const RPC_HOSTED_REVIEW_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:hostedReview.create", "write", {
    reason:
      "Opens a pull or merge request on the repository's forge; it pushes nothing, and a branch that is not pushed is refused.",
    source: rpcSource(
      "source-control/reviews/hosted-review.ts:66",
      "src/main/source-control/hosted-review-creation.ts:246",
    ),
  }),
  entry("rpc:hostedReview.createStacked", "write", {
    reason:
      "Opens a pull or merge request based on another branch's, on the repository's forge; it pushes nothing.",
    source: rpcSource(
      "source-control/reviews/hosted-review.ts:89",
      "src/main/source-control/hosted-review-creation.ts:246",
    ),
  }),
  entry("rpc:hostedReview.forBranch", "read", {
    reason:
      "Finds the pull or merge request for a branch on the repository's forge; `force` and `userRefresh` only skip Orca's cache.",
    source: rpcSource(
      "source-control/reviews/hosted-review.ts:12",
      "src/main/runtime/integrations/reviews/runtime-hosted-review-commands.ts:209",
    ),
  }),
  entry("rpc:hostedReview.getCreationEligibility", "write", {
    reason:
      "Checks whether a branch can get a pull or merge request; `wakeWslDistro` starts the repository's WSL distribution.",
    source: rpcSource(
      "source-control/reviews/hosted-review.ts:38",
      "src/main/runtime/integrations/reviews/runtime-hosted-review-commands.ts:240",
    ),
  }),
];
