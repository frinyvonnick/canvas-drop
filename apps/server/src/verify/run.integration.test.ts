import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { loadConfig } from "@canvas-drop/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launchChromiumWithChromeFallback } from "../screenshots/playwright-browser.js";
import { type AllowedHosts, allowedHostsFor, verifyLaunchArgs } from "./network-gate.js";
import { runVerify, type VerifyBrowser } from "./run.js";

/**
 * Fork (snotra) VC1: real-Chromium proof for `runVerify`, against a tiny local page on
 * `demo.localhost` (Chromium resolves `*.localhost` to the loopback by itself). Opt-in
 * like `screenshots/capture.integration.test.ts`:
 *   CANVAS_DROP_TEST_SCREENSHOTS=1 pnpm exec vitest run apps/server/src/verify/run.integration.test.ts
 */
const RUN = process.env.CANVAS_DROP_TEST_SCREENSHOTS === "1";

/** Writes a visitor would make: answered 204 by the gate, so the page sees no failure. */
const WRITER_PAGE = `<!doctype html><title>Writer</title><h1>Writer</h1>
<script>
const check = (r) => { if (r.status !== 204) console.error("unexpected " + r.status); };
fetch(BASE + "/v1/kv/state", { method: "POST", body: JSON.stringify({ a: 1 }),
  headers: { "content-type": "application/json" }, credentials: "include" }).then(check);
fetch("/v1/kv/state", { method: "PUT", body: "{}" }).then(check);
navigator.sendBeacon("/v1/kv/beacon", "{}");
</script>`;

const BROKEN_PAGE = `<!doctype html><html><head><title>Broken demo</title>
<script src="https://evil.example/lib.js"></script></head>
<body style="background:#3a7"><h1>Broken demo</h1>
<script>
console.error("volontary console error");
console.warn("a warning is not an error");
fetch("/data.json");
fetch("/v1/kv/state", { method: "POST", body: "{}" });
fetch("/v1/kv/state");
fetch("http://10.255.255.1/ip-in-clear");
new Worker(URL.createObjectURL(new Blob(
  ['fetch("' + location.origin + '/v1/kv/state", { method: "POST", body: "{}" });'],
  { type: "text/javascript" })));
try {
  new SharedWorker(URL.createObjectURL(new Blob(
    ['fetch("' + location.origin + '/v1/kv/shared", { method: "POST", body: "{}" });'],
    { type: "text/javascript" })));
} catch {}
window.open("/popup");
try { new WebSocket("ws://" + location.host + "/socket"); } catch {}
setTimeout(() => { throw new Error("late uncaught exception"); }, 50);
</script></body></html>`;

describe.skipIf(!RUN)("runVerify — real Chromium (opt-in)", () => {
  let server: Server;
  let allowed: AllowedHosts;
  let pageUrl: string;
  let port = 0;
  const served: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      served.push(`${req.method} ${req.url}`);
      if (req.url === "/") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(BROKEN_PAGE);
        return;
      }
      if (req.url === "/writer") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(WRITER_PAGE.replace("BASE", JSON.stringify(`http://localhost:${port}`)));
        return;
      }
      // Never answers: the deadline must fall.
      if (req.url === "/hang") return;
      if (req.url === "/healthy") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end('<!doctype html><title>Healthy</title><h1>Fine</h1><iframe src="/frame"></iframe>');
        return;
      }
      if (req.url === "/frame") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end("<p>inner frame</p>");
        return;
      }
      if (req.url === "/v1/kv/state") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end("{}");
        return;
      }
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("missing");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
    allowed = allowedHostsFor(`http://localhost:${port}`, []);
    pageUrl = `http://demo.localhost:${port}/`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const launch = async (): Promise<VerifyBrowser> => {
    const { chromium } = await import("playwright");
    return (await launchChromiumWithChromeFallback(chromium, {
      args: verifyLaunchArgs(allowed),
    })) as unknown as VerifyBrowser;
  };

  it("sees the errors, cuts other hosts, an IP, writes (worker too), the socket and the popup, and takes a JPEG", async () => {
    const { report, image } = await runVerify({
      url: pageUrl,
      launch,
      allowed,
      limits: loadConfig({}).verify.limits,
    });
    expect(report.status).toBe("errors");
    expect(report.httpStatus).toBe(200);
    expect(report.title).toBe("Broken demo");
    expect(report.consoleErrors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "console", text: "volontary console error" }),
        expect.objectContaining({ kind: "pageerror", text: "late uncaught exception" }),
      ]),
    );
    expect(report.consoleErrors.some((error) => error.text.includes("warning"))).toBe(false);
    expect(report.failedRequests).toEqual([
      { url: `${pageUrl}data.json`, method: "GET", status: 404 },
    ]);
    expect(report.blocked).toEqual(
      expect.arrayContaining([
        { host: "evil.example", reason: "other_host", count: 1 },
        { host: "10.255.255.1", reason: "other_host", count: 1 },
        // The page's POST and the worker's POST.
        { host: "demo.localhost", reason: "write", count: 2 },
        { host: "demo.localhost", reason: "websocket", count: 1 },
      ]),
    );
    expect(served).toContain("GET /v1/kv/state");
    expect(served).not.toContain("POST /v1/kv/state");
    // A shared worker would escape the context's routes: there is none.
    expect(served).not.toContain("POST /v1/kv/shared");
    expect(served).not.toContain("GET /socket");
    expect(served).not.toContain("GET /popup");
    expect(image?.[0]).toBe(0xff);
    expect(image?.[1]).toBe(0xd8);
    expect(report.screenshot).toMatchObject({ width: 1280, height: 800 });
  }, 30_000);

  it("answers the page's writes with an empty 204: nothing written, nothing failing", async () => {
    const { report } = await runVerify({
      url: `${pageUrl}writer`,
      launch,
      allowed,
      limits: loadConfig({}).verify.limits,
    });
    expect(report.consoleErrors).toEqual([]);
    expect(report).toMatchObject({ status: "ok", failedRequests: [] });
    expect(report.blocked).toEqual(
      expect.arrayContaining([
        { host: "localhost", reason: "write", count: 1 },
        { host: "demo.localhost", reason: "write", count: 2 },
      ]),
    );
    expect(served.filter((line) => !line.startsWith("GET "))).toEqual([]);
  }, 30_000);

  it("times out on a page that never answers, and leaves no browser behind", async () => {
    let opened: { isConnected(): boolean } | undefined;
    const result = await runVerify({
      url: `${pageUrl}hang`,
      launch: async () => {
        const browser = await launch();
        opened = browser as unknown as { isConnected(): boolean };
        return browser;
      },
      allowed,
      limits: { ...loadConfig({}).verify.limits, timeoutMs: 3_000 },
    });
    expect(result.report.status).toBe("timed_out");
    await result.closed;
    expect(opened?.isConnected()).toBe(false);
  }, 30_000);

  it("reports a healthy page as ok", async () => {
    const { report } = await runVerify({
      url: `${pageUrl}healthy`,
      launch,
      allowed,
      limits: loadConfig({}).verify.limits,
    });
    expect(report).toMatchObject({ status: "ok", title: "Healthy", blocked: [] });
    // A frame of the page is not a popup.
    expect(served).toContain("GET /frame");
  }, 30_000);
});
