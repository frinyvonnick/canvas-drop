import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launchChromiumWithChromeFallback } from "../screenshots/playwright-browser.js";
import { PAGE_POLICY_CDN_SOURCES, parseVerifyConfig } from "./config.js";
import { type AllowedHosts, allowedHostsFor, verifyLaunchArgs } from "./network-gate.js";
import { runVerify, type VerifyBrowser } from "./run.js";

/**
 * Fork (snotra) VC1: real-Chromium proof for `runVerify`, against a tiny local page on
 * `demo.localhost` (Chromium resolves `*.localhost` to the loopback by itself). Opt-in
 * like `screenshots/capture.integration.test.ts`:
 *   CANVAS_DROP_TEST_SCREENSHOTS=1 pnpm exec vitest run apps/server/src/verify/run.integration.test.ts
 */
const RUN = process.env.CANVAS_DROP_TEST_SCREENSHOTS === "1";

const BROKEN_PAGE = `<!doctype html><html><head><title>Broken demo</title>
<script src="https://evil.example/lib.js"></script></head>
<body style="background:#3a7"><h1>Broken demo</h1>
<script>
console.error("volontary console error");
console.warn("a warning is not an error");
fetch("/data.json");
fetch("/v1/kv/state", { method: "POST", body: "{}" });
fetch("/v1/kv/state");
try { new WebSocket("ws://" + location.host + "/socket"); } catch {}
setTimeout(() => { throw new Error("late uncaught exception"); }, 50);
</script></body></html>`;

describe.skipIf(!RUN)("runVerify — real Chromium (opt-in)", () => {
  let server: Server;
  let allowed: AllowedHosts;
  let pageUrl: string;
  const served: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      served.push(`${req.method} ${req.url}`);
      if (req.url === "/") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(BROKEN_PAGE);
        return;
      }
      if (req.url === "/healthy") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end("<!doctype html><title>Healthy</title><h1>Fine</h1>");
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
    const { port } = server.address() as AddressInfo;
    allowed = allowedHostsFor(`http://localhost:${port}`, PAGE_POLICY_CDN_SOURCES);
    pageUrl = `http://demo.localhost:${port}/`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const launch = async (): Promise<VerifyBrowser> => {
    const { chromium } = await import("playwright");
    return (await launchChromiumWithChromeFallback(chromium, {
      args: verifyLaunchArgs(allowed),
    })) as unknown as VerifyBrowser;
  };

  it("sees the console error, the exception, the 404, the cut host and write, and takes a JPEG", async () => {
    const { report, image } = await runVerify({
      url: pageUrl,
      launch,
      allowed,
      limits: parseVerifyConfig({}).limits,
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
        { host: "demo.localhost", reason: "write", count: 1 },
        { host: "demo.localhost", reason: "websocket", count: 1 },
      ]),
    );
    expect(served).toContain("GET /v1/kv/state");
    expect(served).not.toContain("POST /v1/kv/state");
    expect(served).not.toContain("GET /socket");
    expect(image?.[0]).toBe(0xff);
    expect(image?.[1]).toBe(0xd8);
    expect(report.screenshot).toMatchObject({ width: 1280, height: 800 });
  }, 30_000);

  it("reports a healthy page as ok", async () => {
    const { report } = await runVerify({
      url: `${pageUrl}healthy`,
      launch,
      allowed,
      limits: parseVerifyConfig({}).limits,
    });
    expect(report).toMatchObject({ status: "ok", title: "Healthy", blocked: [] });
  }, 30_000);
});
