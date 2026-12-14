import { EGRESS_BLACKHOLE_HOST } from "../screenshots/capture-network.js";

/**
 * Fork (snotra) VC1: what the `verify_canvas` browser may reach.
 *
 * Allowed: the instance's base host and its subdomains (the pages), with the base URL's
 * scheme and port; and the CDN hosts of `CANVAS_DROP_VERIFY_CDN_HOSTS`, in https. Only
 * GET and HEAD go out, on any host, so a verification never writes into a page's data
 * nor spends AI. The gate looks at the host only: the path of a CDN source stays held
 * by the page policy, which Chromium enforces (`bypassCSP` stays false).
 *
 * Two fences apply this list: the browser's network ({@link verifyLaunchArgs}, the
 * capture workshop's method) and a gate on every request of the browser context
 * ({@link classifyRequest}, driven from `run.ts`).
 */

export type BlockReason = "other_host" | "write" | "websocket" | "navigation" | "budget";

export interface AllowedHosts {
  /** `https:` in production, `http:` for a local trial. */
  scheme: string;
  /** Port of the base URL, `""` for the scheme's default. */
  port: string;
  baseHost: string;
  cdnHosts: readonly string[];
}

export type RequestDecision = { allow: true } | { allow: false; reason: BlockReason; host: string };

const READ_METHODS = new Set(["GET", "HEAD"]);

export function allowedHostsFor(baseUrl: string, cdnHosts: readonly string[]): AllowedHosts {
  const base = new URL(baseUrl);
  return { scheme: base.protocol, port: base.port, baseHost: base.hostname, cdnHosts };
}

/** Exact host or a true subdomain: `x.base`, never `xbase` nor `base.attacker`. */
export function isPageHost(allowed: AllowedHosts, url: URL): boolean {
  const host = url.hostname;
  return (
    url.protocol === allowed.scheme &&
    url.port === allowed.port &&
    (host === allowed.baseHost || host.endsWith(`.${allowed.baseHost}`))
  );
}

export function classifyRequest(
  allowed: AllowedHosts,
  request: { url: string; method: string },
): RequestDecision {
  const url = URL.parse(request.url);
  if (!url) return { allow: false, reason: "other_host", host: "" };
  const host = url.hostname;
  const cdn = url.protocol === "https:" && url.port === "" && allowed.cdnHosts.includes(host);
  if (!isPageHost(allowed, url) && !cdn) return { allow: false, reason: "other_host", host };
  if (!READ_METHODS.has(request.method.toUpperCase())) {
    return { allow: false, reason: "write", host };
  }
  return { allow: true };
}

/**
 * Chromium flags, after `screenshots/capture-network.ts`: every request goes to a proxy
 * that cannot be reached, except the allowed hosts. `<-loopback>` drops the implicit
 * loopback bypass, so the machine's other ports are fenced too; an IP written in clear
 * is in no exception and fails at the proxy. WebRTC may not send UDP outside the proxy.
 */
export function verifyLaunchArgs(allowed: AllowedHosts): string[] {
  const port = allowed.port ? `:${allowed.port}` : "";
  const direct = [
    `${allowed.baseHost}${port}`,
    `*.${allowed.baseHost}${port}`,
    ...allowed.cdnHosts,
  ];
  return [
    `--host-resolver-rules=MAP ${EGRESS_BLACKHOLE_HOST} ~NOTFOUND`,
    `--proxy-server=http://${EGRESS_BLACKHOLE_HOST}:9`,
    `--proxy-bypass-list=<-loopback>;${direct.join(";")}`,
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  ];
}
