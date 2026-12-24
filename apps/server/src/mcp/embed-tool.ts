import type { Config } from "@canvas-drop/shared";
import type { Canvas } from "@canvas-drop/shared/db";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { decideAccessFor, memberPrincipal } from "../canvas/authorization.js";
import { canvasUrl } from "../canvas/url.js";
import { EMBED_ENTRY_PATH, embedEnabled } from "../embed/frame-session.js";
import { signEmbedToken } from "../embed/token.js";
import type { McpCaller, McpToolDeps } from "./server.js";
import { TOOL_ANNOTATIONS } from "./tool-annotations.js";
import { fail, ok } from "./tool-kit.js";

/**
 * Fork (snotra) T2: `create_embed_link`.
 *
 * A host app (LibreChat) calls it, through the person's own MCP connection, when it opens
 * a page in its side panel. It returns a single-use link, valid two minutes, that the
 * page's entry route exchanges for a partitioned frame session. `_meta.ui.visibility =
 * ["app"]` keeps it out of the model's tool list, so the link never enters a model
 * context nor a stored conversation.
 *
 * Access: the person's usual right to VIEW the page, decided by `decideAccessFor` exactly
 * like a page request. Its table entry is therefore `any` (the role table only knows the
 * management roles); a page the caller cannot open reads "canvas not found".
 */
export const createEmbedLinkDescriptor = {
  annotations: TOOL_ANNOTATIONS.create_embed_link,
  description:
    "For the host app only: a single-use link, valid two minutes, that opens one published page in an embedded frame with the caller's own access. Never show it to a person or a model.",
  inputSchema: z.object({ id: z.string().describe("Canvas id.") }),
  outputSchema: z.object({
    embedUrl: z.string().describe("Entry URL with the link token. Open it in a frame."),
    expiresAt: z.string().describe("ISO 8601 time after which the link is refused."),
  }),
  _meta: { ui: { visibility: ["app"] } },
};

/**
 * The entry link of one page for one person, signed in memory. `create_embed_link` hands
 * it to the host app; `verify_canvas` (VC2) opens it in its own browser and never returns
 * it. Embedding must be on (`embedEnabled`).
 */
export function makeEmbedLink(
  config: Config & { embed: { secret: string } },
  canvas: { id: string; slug: string },
  userId: string,
  now: number = Date.now(),
): { embedUrl: string; expiresAt: string } {
  const token = signEmbedToken(
    "link",
    config.embed.secret,
    { canvasId: canvas.id, userId },
    config.embed.linkTtlSec,
    now,
  );
  return {
    embedUrl: `${canvasUrl(config, canvas.slug)}${EMBED_ENTRY_PATH}?t=${token}`,
    expiresAt: new Date((Math.floor(now / 1000) + config.embed.linkTtlSec) * 1000).toISOString(),
  };
}

export type EmbedToolDeps = Pick<
  McpToolDeps,
  "config" | "canvases" | "teams" | "audit" | "publicLinksEnabled"
>;

export type EmbedLinkOutcome =
  | { link: { embedUrl: string; expiresAt: string } }
  | { refusal: string };

const NOT_PUBLISHED = "NOT_PUBLISHED: this canvas has no live version";
const EMBED_DISABLED = "EMBED_DISABLED: embedding is not configured on this instance";

/**
 * The entry link of one page for the caller, with the caller's right to VIEW it, or the
 * refusal text. Shared by `create_embed_link` and the page app's `canvas-embed://{slug}`
 * resource, so both hand out the same link under the same rights and the same audit.
 */
export async function embedLinkFor(
  deps: EmbedToolDeps,
  caller: McpCaller,
  canvas: Canvas | null,
): Promise<EmbedLinkOutcome> {
  const config = deps.config;
  if (!embedEnabled(config)) return { refusal: EMBED_DISABLED };
  const decision = await decideAccessFor(
    {
      canvases: deps.canvases,
      teams: deps.teams,
      tenancyActive: caller.tenancyActive,
      publicLinksEnabled: deps.publicLinksEnabled,
    },
    canvas,
    memberPrincipal({ id: caller.userId, isAdmin: caller.isAdmin }, caller.orgIds),
  );
  // Archived, disabled and deleted pages are denied here too, like a page request.
  if (!canvas || decision.action === "deny") return { refusal: "canvas not found" };
  if (!canvas.currentVersionId) return { refusal: NOT_PUBLISHED };

  const link = makeEmbedLink(config, canvas, caller.userId);
  deps.audit.recordAudit({
    action: "embed_link_create",
    actorId: caller.userId,
    targetType: "canvas",
    targetId: canvas.id,
  });
  return { link };
}

export function registerEmbedTool(server: McpServer, deps: EmbedToolDeps, caller: McpCaller) {
  server.registerTool("create_embed_link", createEmbedLinkDescriptor, async ({ id }) => {
    const outcome = await embedLinkFor(deps, caller, await deps.canvases.findById(id));
    if ("refusal" in outcome) return fail(outcome.refusal);
    return { ...ok(outcome.link), structuredContent: outcome.link };
  });
}
