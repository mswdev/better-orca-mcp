// A small stand-in for Orca's runtime method registry, shaped like
// `src/main/runtime/rpc/methods/rpc-method-registry.ts` at the pin.
import nacl from "tweetnacl";
import { z } from "zod";
import { lazySchema } from "../../../../shared/schema/lazy-schema.js";

declare const ORCA_LAYOUT_OWNER: string;

/** Orca's coercing primitive: any value is taken, then checked as a non-empty string. */
const requiredString = () =>
  z
    .unknown()
    .transform((value) => (typeof value === "string" ? value : ""))
    .pipe(z.string().min(1));

/** Orca's optional string: an empty or missing value becomes `undefined`. */
const OptionalString = lazySchema(() =>
  z
    .unknown()
    .transform((value) => (typeof value === "string" && value.length > 0 ? value : undefined))
    .pipe(z.union([z.string(), z.undefined()]))
    .optional(),
);

const WorktreeSelector = lazySchema(() => z.object({ worktree: requiredString() }));

const GitStatus = lazySchema(() =>
  WorktreeSelector.extend({
    paths: z.array(requiredString()).optional(),
    note: OptionalString,
    mode: z.union([z.literal("full"), requiredString()]).optional(),
  }),
);

const BrowserClick = lazySchema(() =>
  z.object({
    expectUrl: z.custom<string>((value) => typeof value === "string").optional(),
    checked: z
      .unknown()
      .optional()
      .transform((value) => value === true)
      .pipe(z.boolean()),
  }),
);

type Tree = { readonly children: readonly Tree[] };
const TreeSchema: z.ZodType<Tree> = z.lazy(() => z.object({ children: z.array(TreeSchema) }));

const OrchestrationSend = z.object({
  to: requiredString(),
  from: z.string().optional(),
  senderPaneKey: z.string().optional(),
  on: z.string().optional(),
  dispatchId: z.string().optional(),
});

const BASE_METHODS = [
  {
    name: "status.get",
    permission: "workspace",
    share: { kind: "scoped" },
    params: null,
    handler: () => ({ ok: true }),
  },
  {
    name: "git.status",
    permission: "workspace",
    share: "not-shared",
    params: GitStatus,
    handler: () => nacl.randomBytes(1),
  },
  {
    name: "terminal.subscribe",
    permission: "workspace",
    share: { kind: "chat" },
    params: z.object({ terminal: requiredString() }),
    stream: true,
    handler: async () => undefined,
  },
  {
    name: "orchestration.send",
    permission: "workspace",
    share: "not-shared",
    params: OrchestrationSend,
    orchestrationAccess: {
      kind: "writes",
      caller: "from",
      callerPane: "senderPaneKey",
      server: "on",
      targets: { to: "party", dispatchId: "dispatch" },
      rule: () => undefined,
    },
    handler: () => undefined,
  },
  {
    name: "browser.click",
    permission: "workspace",
    share: "not-shared",
    params: BrowserClick,
    handler: () => undefined,
  },
  {
    name: "tree.import",
    permission: "host-admin",
    share: "not-shared",
    params: z.object({
      tree: z
        .unknown()
        .transform((value) => value)
        .pipe(TreeSchema),
    }),
    handler: () => undefined,
  },
];

/** Registered only in a layout-owner build, like Orca's layout writes. */
const LAYOUT_METHODS =
  ORCA_LAYOUT_OWNER === "main" && process.env.ORCA_LAYOUT_OWNER_RESOLVED === "main"
    ? [
        {
          name: "layout.set",
          permission: "settings-write",
          share: "not-shared",
          params: z.object({ layout: z.string() }),
          answersLayoutWrite: true,
          handler: () => undefined,
        },
      ]
    : [];

export const ALL_RPC_METHODS = [...BASE_METHODS, ...LAYOUT_METHODS];
