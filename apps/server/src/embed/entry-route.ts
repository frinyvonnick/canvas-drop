import type { Context } from "hono";
import { setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type { AuditLog } from "../audit/audit-log.js";
import { assetPathFor } from "../canvas/asset-resolver.js";
import { canvasUrl } from "../canvas/url.js";
import type { CanvasesRepository } from "../db/repositories/canvases.js";
import { errorResponse } from "../http/error-pages.js";
import type { AppEnv } from "../http/types.js";
import { resolveRequest } from "../routing/resolve-request.js";
import {
  type EligibleUserDeps,
  EMBED_ENTRY_PATH,
  embedCookieName,
  embedEnabled,
  findEligibleUser,
} from "./frame-session.js";
import { createNonceLedger, type NonceLedger, signEmbedToken, verifyEmbedToken } from "./token.js";

export interface EmbedEntryDeps extends EligibleUserDeps {
  canvases: Pick<CanvasesRepository, "findBySlug">;
  audit: Pick<AuditLog, "recordAudit">;
  /** Burned link nonces. One per app instance; defaults to a fresh in-memory ledger. */
  ledger?: NonceLedger;
}

/**
 * Fork (snotra) T2: `GET /.well-known/canvas-drop/embed?t=<link token>` on a page host.
 *
 * A frame opened by LibreChat lands here with no cookie at all. The route checks the link
 * token (prefix, signature, expiry, page of this host, nonce not yet burned), checks the
 * person like the gateway does, burns the nonce, sets the partitioned frame cookie, and
 * answers `303` to the page. The redirect drops the token from the address before any
 * page code runs. Every refusal is the same short 401, whatever the cause.
 *
 * Mounted before the gateway (the frame has no session yet) and before the page chain,
 * so a page file at the same path never masks it.
 */
export function embedEntryRoute(deps: EmbedEntryDeps) {
  const ledger = deps.ledger ?? createNonceLedger();
  return createMiddleware<AppEnv>(async (c, next) => {
    const { role, canvasSlug } = resolveRequest(
      { host: c.req.header("host") ?? "", pathname: c.req.path },
      deps.config,
    );
    if (role !== "canvas" || !canvasSlug) return next();
    if (assetPathFor(deps.config, canvasSlug, c.req.path) !== EMBED_ENTRY_PATH) return next();

    const config = deps.config;
    if (c.req.method !== "GET" || !embedEnabled(config)) return refuse(c);

    const now = Date.now();
    const claims = verifyEmbedToken("link", config.embed.secret, c.req.query("t"), now);
    if (!claims) return refuse(c);
    // Canonical slug only: an alias host never opens a frame session.
    const canvas = await deps.canvases.findBySlug(canvasSlug);
    if (!canvas || canvas.id !== claims.canvasId || canvas.status !== "active") return refuse(c);
    const user = await findEligibleUser({ ...deps, log: c.get("log") }, claims.userId);
    if (!user) return refuse(c);
    if (!ledger.burn(claims.nonce, claims.exp, now)) return refuse(c);

    const ttl = config.embed.sessionTtlSec;
    const session = signEmbedToken(
      "session",
      config.embed.secret,
      { canvasId: canvas.id, userId: user.id },
      ttl,
      now,
    );
    setCookie(c, embedCookieName(canvas.id), session, {
      secure: true,
      httpOnly: true,
      sameSite: "None",
      partitioned: true,
      path: "/",
      maxAge: ttl,
      ...(config.urlMode === "subdomain" ? { domain: `.${new URL(config.baseUrl).hostname}` } : {}),
    });
    deps.audit.recordAudit({
      action: "embed_session_start",
      actorId: user.id,
      targetType: "canvas",
      targetId: canvas.id,
      ip: c.get("clientIp") ?? null,
      correlationId: c.get("correlationId"),
    });
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    return c.redirect(new URL(canvasUrl(config, canvas.slug)).pathname, 303);
  });
}

/** The one refusal: no cause, nothing cached, nothing leaked through the referrer. */
function refuse(c: Context<AppEnv>): Response {
  const res = errorResponse(
    c,
    {
      status: 401,
      code: "embed_link_invalid",
      title: "This link can no longer be opened",
      message: "Open the page again from the app that showed it.",
      hideIdentity: true,
    },
    { error: "unauthorized" },
    { "Cache-Control": "no-store" },
  );
  res.headers.set("Referrer-Policy", "no-referrer");
  return res;
}
