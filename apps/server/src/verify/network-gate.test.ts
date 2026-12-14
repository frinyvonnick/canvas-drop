import { describe, expect, it } from "vitest";
import { EGRESS_BLACKHOLE_HOST } from "../screenshots/capture-network.js";
import { allowedHostsFor, classifyRequest, verifyLaunchArgs } from "./network-gate.js";

const CDN = ["cdn.jsdelivr.net", "unpkg.com", "fonts.gstatic.com"];
const prod = allowedHostsFor("https://yvonnickfrin.page", CDN);
const local = allowedHostsFor("http://localhost:4180", CDN);

describe("classifyRequest (fork snotra, VC1)", () => {
  it("lets a GET or HEAD through to a page host, subdomains included", () => {
    for (const [allowed, url, method] of [
      [prod, "https://demo.yvonnickfrin.page/app.js", "GET"],
      [prod, "https://yvonnickfrin.page/sdk/x.js", "HEAD"],
      [local, "http://localhost:4180/c/demo/", "GET"],
      [local, "http://demo.localhost:4180/", "GET"],
    ] as const) {
      expect(classifyRequest(allowed, { url, method })).toEqual({ allow: true });
    }
  });

  it("lets a GET through to the page API /v1/, and cuts a POST there as a write", () => {
    expect(
      classifyRequest(prod, { url: "https://demo.yvonnickfrin.page/v1/kv/a", method: "GET" }),
    ).toEqual({ allow: true });
    expect(
      classifyRequest(prod, { url: "https://demo.yvonnickfrin.page/v1/ai/chat", method: "POST" }),
    ).toEqual({ allow: false, reason: "write", host: "demo.yvonnickfrin.page" });
  });

  it("cuts a write on any host", () => {
    expect(
      classifyRequest(prod, { url: "https://demo.yvonnickfrin.page/f", method: "PUT" }),
    ).toEqual({ allow: false, reason: "write", host: "demo.yvonnickfrin.page" });
    expect(classifyRequest(prod, { url: "https://unpkg.com/x", method: "POST" })).toEqual({
      allow: false,
      reason: "write",
      host: "unpkg.com",
    });
  });

  it("cuts another host and names it", () => {
    expect(classifyRequest(prod, { url: "https://evil.example/x.js", method: "GET" })).toEqual({
      allow: false,
      reason: "other_host",
      host: "evil.example",
    });
  });

  it("cuts an IP written in clear", () => {
    expect(classifyRequest(prod, { url: "http://10.0.1.5/", method: "GET" })).toEqual({
      allow: false,
      reason: "other_host",
      host: "10.0.1.5",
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
    expect(classifyRequest(local, { url: "http://localhost:9999/", method: "GET" })).toMatchObject({
      allow: false,
      reason: "other_host",
    });
  });

  it("reads a CDN of the list in GET and HEAD, on any path: the page policy holds the path", () => {
    for (const method of ["GET", "HEAD"]) {
      expect(
        classifyRequest(prod, { url: "https://cdn.jsdelivr.net/gh/a/b/x.js", method }),
      ).toEqual({ allow: true });
    }
    expect(classifyRequest(local, { url: "https://unpkg.com/react@18", method: "GET" })).toEqual({
      allow: true,
    });
  });

  it("does not read a CDN in clear http, nor one off the list", () => {
    expect(classifyRequest(prod, { url: "http://unpkg.com/x", method: "GET" })).toMatchObject({
      allow: false,
      reason: "other_host",
    });
    expect(
      classifyRequest(prod, { url: "https://cdnjs.cloudflare.com/x", method: "GET" }),
    ).toMatchObject({ allow: false, reason: "other_host" });
  });

  it("reads no CDN when the list is empty", () => {
    const bare = allowedHostsFor("https://yvonnickfrin.page", []);
    expect(classifyRequest(bare, { url: "https://unpkg.com/x", method: "GET" })).toMatchObject({
      allow: false,
      reason: "other_host",
    });
  });

  it("cuts an address it cannot read", () => {
    expect(classifyRequest(prod, { url: "not a url", method: "GET" })).toEqual({
      allow: false,
      reason: "other_host",
      host: "",
    });
  });
});

describe("verifyLaunchArgs (the capture workshop's fence)", () => {
  it("prod: everything goes to a dead proxy except the page hosts and the CDN list", () => {
    expect(verifyLaunchArgs(prod)).toEqual([
      // No name outside the list is resolved, not even by a DNS prefetch hint.
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE yvonnickfrin.page, EXCLUDE *.yvonnickfrin.page, EXCLUDE cdn.jsdelivr.net, EXCLUDE unpkg.com, EXCLUDE fonts.gstatic.com",
      `--proxy-server=http://${EGRESS_BLACKHOLE_HOST}:9`,
      "--proxy-bypass-list=<-loopback>;yvonnickfrin.page;*.yvonnickfrin.page;cdn.jsdelivr.net;unpkg.com;fonts.gstatic.com",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      // A shared worker's requests escape the context's routes: no shared worker.
      "--disable-blink-features=SharedWorker",
    ]);
  });

  it("local: the trial's host and port only, the rest of the loopback fenced", () => {
    expect(verifyLaunchArgs(allowedHostsFor("http://localhost:4180", []))).toContain(
      "--proxy-bypass-list=<-loopback>;localhost:4180;*.localhost:4180",
    );
  });
});
