import { afterAll, describe, expect, it } from "vitest";
import { waitFor } from "../_shared/wait-for.js";
import { recordEnvelope } from "./envelope-recorder.js";
import { type HarnessAnswer, onHarness, requireResult } from "./harness-client.js";
import { closeTerminal, createWorktreeWithStub, uniqueName } from "./stub-agents.js";
import { removeCreatedWorktrees } from "./workspace-cleanup.js";

/** Sessions whose transcripts hold the test's search token. */
const SESSION_COUNT = 3;
/** Replaces the test's random search word in fixtures. */
const SEARCH_TOKEN_PLACEHOLDER = "<search-token>";
/** Hits per page: smaller than the session count, so there is a second page. */
const PAGE_SIZE = 2;

/** The parts of a `search` result the tests read. */
interface SearchResult {
  kind: string;
  hits: Array<{ agent: string; sessionId: string; evidence: { snippet: string; role: string } }>;
  page: { cursor: string | null; hasMore: boolean };
}

/** One search for the token; content-level redaction keeps the page cursor readable. */
function search(
  token: string,
  extra: readonly string[] = [],
): Promise<HarnessAnswer<SearchResult>> {
  return onHarness<SearchResult>(["search", token, `--limit=${PAGE_SIZE}`, ...extra], {
    redaction: "content",
  });
}

/** A word no other test or run uses, so the hit counts below hold on a reused server. */
function searchToken(): string {
  return uniqueName("zephyrquokka").replace("-", "");
}

describe("session search", () => {
  const handles: string[] = [];

  /** Starts stubs whose launch prompts, and so their transcripts, hold the token. */
  async function startSearchableStubs(token: string): Promise<void> {
    for (let index = 0; index < SESSION_COUNT; index += 1) {
      const options = { name: "search", prompt: `${token} prompt ${index}` };
      const { launch } = requireResult(await createWorktreeWithStub(options, "terminal"));
      handles.push(launch.outcome.handle);
    }
  }

  afterAll(async () => {
    await Promise.all(handles.map((handle) => closeTerminal(handle)));
    await removeCreatedWorktrees();
  });

  it("finds the stubs' synthetic transcripts and pages through them", async () => {
    const token = searchToken();
    await startSearchableStubs(token);

    const first = await waitFor(
      async () => {
        const answer = await search(token, ["--fresh"]);
        return answer.envelope.result?.hits.length === PAGE_SIZE ? answer : undefined;
      },
      { waitingFor: "search to return a full first page of synthetic transcripts" },
    );
    const second = await search(token, [`--cursor=${requireResult(first).page.cursor}`]);

    recordEnvelope("search-first-page", first, { [token]: SEARCH_TOKEN_PLACEHOLDER });
    recordEnvelope("search-second-page", second, { [token]: SEARCH_TOKEN_PLACEHOLDER });
    expect(requireResult(first)).toMatchObject({ kind: "results", page: { hasMore: true } });
    expect(requireResult(first).hits[0]?.evidence.snippet).toContain(`[[${token}]]`);
    expect(requireResult(second).hits).toHaveLength(SESSION_COUNT - PAGE_SIZE);
    expect(requireResult(second).page.hasMore).toBe(false);
  });

  it("refuses a cursor it did not issue", async () => {
    const token = searchToken();

    const answer = await search(token, ["--cursor=not-a-cursor"]);

    recordEnvelope("search-bad-cursor", answer, { [token]: SEARCH_TOKEN_PLACEHOLDER });
    expect(answer.envelope.ok).toBe(false);
    expect(answer.envelope.error?.code).toBe("invalid_argument");
  });
});
