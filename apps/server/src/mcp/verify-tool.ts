import type { McpServer } from "@modelcontextprotocol/server";
import { isAnonymouslyPublic, resolvePublicLinkEnabled } from "../canvas/authorization.js";
import { canvasUrl } from "../canvas/url.js";
import { VerifyLaunchError } from "../verify/run.js";
import { installedVerifyRuntime, type VerifyRuntime } from "../verify/runtime.js";
import type { McpCaller, McpToolDeps, RequireRole } from "./server.js";
import { tool } from "./tool-descriptors.js";
import { fail } from "./tool-kit.js";
import { VERIFY_TOOL_NAME, type VerifyToolOutput } from "./verify-descriptor.js";

/**
 * Fork (snotra) VC1: `verify_canvas`, the model checks the page it published.
 *
 * It opens the live version of a page in a headless Chromium, as a visitor would, and
 * returns console errors, failed requests, what it cut, and a JPEG of the first screen.
 * It takes a canvas id, never an address, and opens only the page's own address: it
 * cannot be pointed at another site.
 *
 * Access: the shared role gate (`requireRole`), minimum `editor` like `inspect_version`
 * (`TOOL_MIN_ROLE`). An unknown page, and one the caller may not edit, read alike as
 * `canvas not found`. The model verifies a page it just published, so it edits it.
 *
 * VC1 opens public pages only: no cookie, no entry link. A page is public when
 * `isAnonymouslyPublic` says so and the public link is in service
 * (`resolvePublicLinkEnabled`); any other page is refused with PRIVATE_NEEDS_EMBED until
 * VC2 (entry link of T2).
 */
export {
  VERIFY_TOOL_NAME,
  type VerifyToolOutput,
  verifyCanvasDescriptor,
  verifyToolOutputSchema,
} from "./verify-descriptor.js";

/** Tools of the role table left unregistered: 1 with CANVAS_DROP_VERIFY=off, for `whoami`. */
export function verifyToolsHidden(): number {
  return installedVerifyRuntime() ? 0 : 1;
}

export type VerifyToolDeps = Pick<
  McpToolDeps,
  "config" | "canvases" | "versions" | "audit" | "publicLinksEnabled"
>;

export function registerVerifyTool(
  server: McpServer,
  deps: VerifyToolDeps,
  caller: Pick<McpCaller, "userId">,
  requireRole: RequireRole,
  runtime: VerifyRuntime | undefined = installedVerifyRuntime(),
) {
  // CANVAS_DROP_VERIFY=off: no tool, so the model never sees it.
  if (!runtime) return;

  server.registerTool(...tool(VERIFY_TOOL_NAME), async ({ id }) => {
    const gate = await requireRole(VERIFY_TOOL_NAME, id);
    if ("error" in gate) return gate.error;
    const { canvas } = gate;
    if (canvas.status === "archived") {
      return fail("ARCHIVED: this canvas is archived; unarchive it to verify it");
    }
    const version = canvas.currentVersionId
      ? await deps.versions.findById(canvas.currentVersionId)
      : null;
    if (!version) return fail("NOT_PUBLISHED: this canvas has no live version");
    // VC1: the browser carries no identity, so it must see what an anonymous visitor sees.
    const isPublic =
      isAnonymouslyPublic(
        canvas.access,
        canvas.passwordHash !== null,
        canvas.sharedExpiresAt,
        Date.now(),
      ) && (await resolvePublicLinkEnabled(deps.canvases, canvas, deps.publicLinksEnabled));
    if (!isPublic) {
      return fail(
        "PRIVATE_NEEDS_EMBED: only public pages can be verified for now; this one needs the viewer's own access",
      );
    }

    const release = runtime.acquire();
    if (!release) return fail("VERIFY_BUSY: another verification is running; retry in a moment");
    // The slot is held until the browser is really closed, past the answer if need be.
    let closed: Promise<void> | undefined;
    try {
      const run = await runtime.run(canvasUrl(deps.config, canvas.slug));
      closed = run.closed;
      const { report, image } = run;
      const out: VerifyToolOutput = { canvasId: canvas.id, version: version.number, ...report };
      deps.audit.recordAudit({
        action: "canvas_verify",
        actorId: caller.userId,
        targetType: "canvas",
        targetId: canvas.id,
        meta: { status: report.status, version: version.number },
      });
      return {
        content: [
          { type: "text" as const, text: JSON.stringify(out) },
          ...(image
            ? [
                {
                  type: "image" as const,
                  mimeType: "image/jpeg",
                  data: Buffer.from(image).toString("base64"),
                },
              ]
            : []),
        ],
        structuredContent: out,
      };
    } catch (error) {
      if (error instanceof VerifyLaunchError) {
        return fail("VERIFY_UNAVAILABLE: the verification browser could not start");
      }
      throw error;
    } finally {
      if (closed) void closed.finally(release);
      else release();
    }
  });
}
