import type { CdnSource } from "./config.js";

/**
 * Fork (snotra) VC1: what the `verify_canvas` browser may reach.
 *
 * Allowed: the instance's base host and its subdomains (the pages), with the base
 * URL's scheme and port; and the CDN sources the page policy already allows, in https.
 * Only GET and HEAD go out, so a verification never writes into a page's data nor
 * spends AI. Two fences apply this list: the browser's resolver
 * ({@link verifyLaunchArgs}) and a gate on every request of the page
 * ({@link classifyRequest}).
 */

export type BlockReason = "other_host" | "write" | "websocket" | "request_limit" | "byte_limit";

export interface AllowedHosts {
  /** `https:` in production, `http:` for a local trial. */
  scheme: string;
  /** Port of the base URL, `""` for the scheme's default. */
  port: string;
  baseHost: string;
  cdn: readonly CdnSource[];
}

export type RequestDecision = { allow: true } | { allow: false; reason: BlockReason; host: string };

const READ_METHODS = new Set(["GET", "HEAD"]);

export function allowedHostsFor(baseUrl: string, cdn: readonly CdnSource[]): AllowedHosts {
  const base = new URL(baseUrl);
  return { scheme: base.protocol, port: base.port, baseHost: base.hostname, cdn };
}

/** Exact host or a true subdomain: `x.base`, never `xbase` nor `base.attacker`. */
function isPageHost(allowed: AllowedHosts, host: string): boolean {
  return host === allowed.baseHost || host.endsWith(`.${allowed.baseHost}`);
}

export function classifyRequest(
  allowed: AllowedHosts,
  request: { url: string; method: string },
): RequestDecision {
  const url = URL.parse(request.url);
  if (!url) return { allow: false, reason: "other_host", host: "" };
  const host = url.hostname;
  const read = READ_METHODS.has(request.method.toUpperCase());

  if (url.protocol === allowed.scheme && url.port === allowed.port && isPageHost(allowed, host)) {
    return read ? { allow: true } : { allow: false, reason: "write", host };
  }
  const cdn = allowed.cdn.some(
    (source) =>
      url.protocol === "https:" &&
      url.port === "" &&
      host === source.host &&
      url.pathname.startsWith(source.pathPrefix),
  );
  if (cdn) return read ? { allow: true } : { allow: false, reason: "write", host };
  return { allow: false, reason: "other_host", host };
}

/**
 * Chromium flags. Every host outside the list fails to resolve; WebRTC may not send
 * UDP outside a proxy, and there is none, so it cannot get around the gate. The capture
 * workshop fences its browser the same way (`screenshots/capture-network.ts`).
 */
export function verifyLaunchArgs(allowed: AllowedHosts): string[] {
  const exclusions = [
    allowed.baseHost,
    `*.${allowed.baseHost}`,
    ...new Set(allowed.cdn.map((source) => source.host)),
  ].map((host) => `EXCLUDE ${host}`);
  return [
    `--host-resolver-rules=${["MAP * ~NOTFOUND", ...exclusions].join(", ")}`,
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  ];
}
