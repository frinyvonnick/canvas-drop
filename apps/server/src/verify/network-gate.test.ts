import { describe, expect, it } from "vitest";
import { PAGE_POLICY_CDN_SOURCES } from "./config.js";
import { allowedHostsFor, classifyRequest, verifyLaunchArgs } from "./network-gate.js";

const prod = allowedHostsFor("https://yvonnickfrin.page", PAGE_POLICY_CDN_SOURCES);
const local = allowedHostsFor("http://localhost:4180", PAGE_POLICY_CDN_SOURCES);

describe("classifyRequest (fork snotra, VC1)", () => {
  it("lets a GET or HEAD through to a page host, subdomains included", () => {
    expect(
      classifyRequest(prod, { url: "https://demo.yvonnickfrin.page/app.js", method: "GET" }),
    ).toEqual({ allow: true });
    expect(
      classifyRequest(prod, { url: "https://yvonnickfrin.page/sdk/x.js", method: "HEAD" }),
    ).toEqual({ allow: true });
    expect(classifyRequest(local, { url: "http://demo.localhost:4180/", method: "GET" })).toEqual({
      allow: true,
    });
  });

  it("lets a GET through to the page API /v1/", () => {
    expect(
      classifyRequest(prod, { url: "https://demo.yvonnickfrin.page/v1/kv/a", method: "GET" }),
    ).toEqual({ allow: true });
  });

  it("cuts a POST to /v1/ as a write", () => {
    expect(
      classifyRequest(prod, { url: "https://demo.yvonnickfrin.page/v1/ai/chat", method: "POST" }),
    ).toEqual({ allow: false, reason: "write", host: "demo.yvonnickfrin.page" });
  });

  it("cuts any other write on a page host too, not only /v1/", () => {
    expect(
      classifyRequest(prod, { url: "https://demo.yvonnickfrin.page/form", method: "PUT" }),
    ).toEqual({ allow: false, reason: "write", host: "demo.yvonnickfrin.page" });
  });

  it("cuts another host and names it", () => {
    expect(classifyRequest(prod, { url: "https://evil.example/x.js", method: "GET" })).toEqual({
      allow: false,
      reason: "other_host",
      host: "evil.example",
    });
  });

  it("does not take a look-alike host for a subdomain", () => {
    for (const url of [
      "https://demo.yvonnickfrin.page.attacker.com/",
      "https://evilyvonnickfrin.page/",
    ]) {
      expect(classifyRequest(prod, { url, method: "GET" })).toMatchObject({
        allow: false,
        reason: "other_host",
      });
    }
  });

  it("keeps the base scheme and port", () => {
    expect(
      classifyRequest(prod, { url: "http://demo.yvonnickfrin.page/", method: "GET" }),
    ).toMatchObject({ allow: false, reason: "other_host" });
    expect(
      classifyRequest(local, { url: "http://demo.localhost:9999/", method: "GET" }),
    ).toMatchObject({ allow: false, reason: "other_host" });
  });

  it("reads a CDN of the page policy, in https and GET or HEAD only", () => {
    expect(
      classifyRequest(prod, { url: "https://cdn.jsdelivr.net/npm/chart.js@4", method: "GET" }),
    ).toEqual({ allow: true });
    expect(classifyRequest(prod, { url: "https://unpkg.com/react@18", method: "HEAD" })).toEqual({
      allow: true,
    });
    expect(
      classifyRequest(prod, { url: "https://fonts.gstatic.com/s/x.woff2", method: "GET" }),
    ).toEqual({ allow: true });
    expect(classifyRequest(prod, { url: "https://unpkg.com/x", method: "POST" })).toEqual({
      allow: false,
      reason: "write",
      host: "unpkg.com",
    });
    expect(classifyRequest(prod, { url: "http://unpkg.com/x", method: "GET" })).toMatchObject({
      allow: false,
      reason: "other_host",
    });
  });

  it("keeps the path narrowing of the policy: jsDelivr outside /npm/ is cut", () => {
    expect(
      classifyRequest(prod, { url: "https://cdn.jsdelivr.net/gh/a/b/x.js", method: "GET" }),
    ).toEqual({ allow: false, reason: "other_host", host: "cdn.jsdelivr.net" });
  });

  it("lets the CDN list through in local too: it does not follow the base host", () => {
    expect(
      classifyRequest(local, { url: "https://cdnjs.cloudflare.com/x.js", method: "GET" }),
    ).toEqual({ allow: true });
  });

  it("cuts an address it cannot read", () => {
    expect(classifyRequest(prod, { url: "not a url", method: "GET" })).toEqual({
      allow: false,
      reason: "other_host",
      host: "",
    });
  });
});

describe("verifyLaunchArgs", () => {
  it("resolves only the allowed hosts, and keeps WebRTC from going out", () => {
    const args = verifyLaunchArgs(prod);
    expect(args).toContain(
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE yvonnickfrin.page, EXCLUDE *.yvonnickfrin.page, EXCLUDE cdnjs.cloudflare.com, EXCLUDE cdn.jsdelivr.net, EXCLUDE unpkg.com, EXCLUDE cdn.tailwindcss.com, EXCLUDE code.jquery.com, EXCLUDE cdn.plot.ly, EXCLUDE fonts.googleapis.com, EXCLUDE fonts.gstatic.com",
    );
    expect(args).toContain("--force-webrtc-ip-handling-policy=disable_non_proxied_udp");
  });
});
