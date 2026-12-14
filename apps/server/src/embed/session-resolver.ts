import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type { OrgMembershipResolver } from "../auth/org-membership.js";
import { SESSION_COOKIE } from "../auth/session.js";
import { memberPrincipal } from "../canvas/authorization.js";
import type { CanvasesRepository } from "../db/repositories/canvases.js";
import type { AppEnv } from "../http/types.js";
import { resolveRequest } from "../routing/resolve-request.js";
import "./context.js";
import {
  type EligibleUserDeps,
  EMBED_COOKIE_PREFIX,
  embedCookieName,
  embedEnabled,
  findEligibleUser,
} from "./frame-session.js";
import { verifyEmbedToken } from "./token.js";

export interface FrameSessionResolverDeps extends EligibleUserDeps {
  canvases: Pick<CanvasesRepository, "findBySlug">;
  orgMembership: OrgMembershipResolver;
}

/**
 * Fork (snotra) T2: the partitioned frame cookie → the person's member principal.
 *
 * A pre-gateway resolver, next to the public-link one, mounted before it so a person
 * framing a public page still acts as themselves. It acts only on the page content and
 * the page API (`canvas`, `platform-api`), reads only the cookie named after the
 * resolved page, verifies the `cds1` token (signature, expiry, page), and re-runs the
 * gateway's checks on the person. It grants nothing: `decideCanvasAccess` still decides
 * every request with the person's own rights, so a withdrawn grant closes the frame at
 * the next request. The dashboard, the management API and `/mcp` never see it.
 *
 * A request that also carries a normal session cookie keeps the normal session. An
 * invalid cookie is ignored: the request continues as if it had none.
 */
export function frameSessionResolver(deps: FrameSessionResolverDeps) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const config = deps.config;
    if (!embedEnabled(config) || c.get("principal")) return next();
    const { role, canvasSlug } = resolveRequest(
      { host: c.req.header("host") ?? "", pathname: c.req.path },
      config,
    );
    if ((role !== "canvas" && role !== "platform-api") || !canvasSlug) return next();
    const cookies = getCookie(c);
    if (cookies[SESSION_COOKIE]) return next();
    // Most requests carry no frame cookie: they never pay the page lookup.
    if (!Object.keys(cookies).some((name) => name.startsWith(EMBED_COOKIE_PREFIX))) return next();

    const canvas = await deps.canvases.findBySlug(canvasSlug);
    if (!canvas) return next();
    const token = getCookie(c, embedCookieName(canvas.id));
    const claims = verifyEmbedToken("session", config.embed.secret, token);
    if (!claims || claims.canvasId !== canvas.id) return next();
    const user = await findEligibleUser({ ...deps, log: c.get("log") }, claims.userId);
    if (!user) return next();

    const orgIds = await deps.orgMembership(user);
    c.set("user", user);
    c.set("orgIds", orgIds);
    c.set("principal", memberPrincipal(user, orgIds));
    c.set("embedFrame", true);
    return next();
  });
}
