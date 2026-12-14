import { type Config, ConfigError } from "@canvas-drop/shared";
import { createMiddleware } from "hono/factory";
import { canvasFrameAncestors } from "../http/security-headers.js";
import type { AppEnv } from "../http/types.js";
import { resolveRequest } from "../routing/resolve-request.js";
import "./context.js";

/**
 * Fork (snotra) T1: canvas-drop is the only author of the page policy.
 *
 * A reverse proxy used to overwrite `Content-Security-Policy` on every page-host
 * response, which made `frame-ancestors` impossible to decide per request. With
 * `CANVAS_DROP_PAGE_CSP` set, this middleware does the proxy's job instead: on every
 * response of the canvas role (200, 304, 404, password gate, errors) the header becomes
 * the configured policy, byte for byte. Without it, upstream headers are left alone.
 *
 * T2 rides on the same seam: a response served under a valid frame session (set by the
 * session resolver) gets one change, its `frame-ancestors` directive, which then also
 * admits `CANVAS_DROP_EMBED_FRAME_ANCESTORS`. Nothing else in the policy moves.
 *
 * Mounted first in the chain so it has the last word on the header, like the proxy had.
 */
export function pagePolicy(config: Config) {
  const embedSources = [
    canvasFrameAncestors(config).replace(/^frame-ancestors\s+/, ""),
    ...config.embed.frameAncestors,
  ].join(" ");

  return createMiddleware<AppEnv>(async (c, next) => {
    await next();
    const { role } = resolveRequest(
      { host: c.req.header("host") ?? "", pathname: c.req.path },
      config,
    );
    if (role !== "canvas" || c.res.status === 101) return;

    let policy = config.pageCsp ?? c.res.headers.get("Content-Security-Policy") ?? undefined;
    if (c.get("embedFrame") && config.embed.frameAncestors.length > 0) {
      policy = withFrameAncestors(policy ?? "", embedSources);
    }
    if (policy === undefined) return;
    // Some handlers return a Response with immutable headers; rebuild it before writing.
    c.res = new Response(c.res.body, c.res);
    c.res.headers.set("Content-Security-Policy", policy);
  });
}

/**
 * Replace the `frame-ancestors` directive of a policy with `sources`, keeping every other
 * directive and their order. Appends the directive when the policy has none.
 */
export function withFrameAncestors(policy: string, sources: string): string {
  const directive = `frame-ancestors ${sources}`;
  const parts = policy
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);
  const at = parts.findIndex((part) => /^frame-ancestors(\s|$)/i.test(part));
  if (at === -1) parts.push(directive);
  else parts[at] = directive;
  return parts.join("; ");
}

/**
 * Boot guard: in production no page is served without a policy. Called once at startup,
 * next to the config load, so a missing `CANVAS_DROP_PAGE_CSP` refuses to start instead
 * of serving pages with only `frame-ancestors`. Kept out of the config schema so the
 * upstream production example keeps loading unchanged.
 */
export function assertPagePolicyConfigured(config: Config): void {
  if (config.isProduction && config.pageCsp === undefined) {
    throw new ConfigError([
      "CANVAS_DROP_PAGE_CSP: a page policy is required in production (canvas-drop writes it on every page response)",
    ]);
  }
}
