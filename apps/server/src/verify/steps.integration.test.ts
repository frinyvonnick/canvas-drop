import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { loadConfig } from "@canvas-drop/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launchChromiumWithChromeFallback } from "../screenshots/playwright-browser.js";
import { type AllowedHosts, allowedHostsFor, verifyLaunchArgs } from "./network-gate.js";
import { runVerify, type VerifyBrowser } from "./run.js";
import type { VerifyStep } from "./steps.js";

/**
 * Fork (snotra) V2, review round 1: the gestures in a real Chromium, against a tiny local
 * server shaped like canvas-drop's path mode (`/c/<slug>/` on one origin, the dashboard
 * at `/`). Opt-in like the other real-Chromium tests:
 *   CANVAS_DROP_TEST_SCREENSHOTS=1 pnpm exec vitest run apps/server/src/verify/steps.integration.test.ts
 */
const RUN = process.env.CANVAS_DROP_TEST_SCREENSHOTS === "1";

const PAGE_A = `<!doctype html><title>Page A</title><h1>Page A</h1>
<a href="/c/other/">Ailleurs</a> <a href="/">Accueil</a> <a href="http://example.com/">Dehors</a>
<a href="inside.html">Dedans</a> <a href="data.bin" download>Telecharger</a>
<a href="about:blank">Vide</a> <button onclick="history.back()">Retour</button>
<p hidden>Go</p><button onclick="document.querySelector('#out').textContent = 'clicked'">Go</button>
<button>Envoyer</button><p id="out">waiting</p>`;

const PAGES: Record<string, { type: string; body: string; disposition?: string }> = {
  "/c/a/": { type: "text/html", body: PAGE_A },
  "/c/a/inside.html": { type: "text/html", body: "<title>Inside A</title><p>Inside page A</p>" },
  "/c/a/data.bin": { type: "application/octet-stream", body: "payload", disposition: "attachment" },
  "/c/other/": {
    type: "text/html",
    body: "<title>Other page</title><p>Content of the other page</p>",
  },
  "/": { type: "text/html", body: "<title>Dashboard</title><p>Sign in required</p>" },
};

describe.skipIf(!RUN)("runVerify gestures — real Chromium, path mode (fork V2)", () => {
  let server: Server;
  let allowed: AllowedHosts;
  let pageUrl: string;
  let port = 0;

  beforeAll(async () => {
    server = createServer((req, res) => {
      const page = PAGES[req.url ?? ""];
      if (!page) {
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("missing");
        return;
      }
      res.writeHead(200, {
        "content-type": page.type,
        ...(page.disposition ? { "content-disposition": page.disposition } : {}),
      });
      res.end(page.body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
    allowed = allowedHostsFor(`http://localhost:${port}`, []);
    pageUrl = `http://localhost:${port}/c/a/`;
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
  const limits = { ...loadConfig({}).verify.limits, settleMs: 100 };
  const play = (steps: VerifyStep[], entryUrl?: string) =>
    runVerify({ url: pageUrl, ...(entryUrl ? { entryUrl } : {}), steps, launch, allowed, limits });

  it.each([
    ["another page of the same origin", "Ailleurs"],
    ["the dashboard", "Accueil"],
    ["another host", "Dehors"],
  ])(
    "I1, m2: a click that leads to %s is cut; the page stays, the gesture says so",
    async (_, link) => {
      const { report, image } = await play([
        { action: "click", target: { text: link } },
        { action: "wait", ms: 300 },
        { action: "read" },
      ]);
      expect(report.title).toBe("Page A");
      expect(report.steps?.[0]).toEqual({ action: "click", status: "ok", navigationBlocked: true });
      expect(report.steps?.[2]?.text).toContain("Page A");
      expect(report.blocked).toContainEqual(expect.objectContaining({ reason: "navigation" }));
      expect(image).toBeDefined();
    },
    60_000,
  );

  it.each([
    ["a link to about:blank", "Vide"],
    ["history.back() to the first address", "Retour"],
  ])(
    "n1: a gesture that leaves the page through %s is marked, and nothing of the blank page is shown",
    async (_, control) => {
      const { report, image } = await play([
        { action: "click", target: { text: control } },
        { action: "wait", ms: 300 },
        { action: "read" },
      ]);
      expect(report.steps).toEqual([
        { action: "click", status: "ok", leftPage: true },
        { action: "wait", status: "skipped" },
        { action: "read", status: "skipped" },
      ]);
      expect(report).toMatchObject({ title: "", screenshotError: "OFF_PAGE", screenshot: null });
      expect(image).toBeUndefined();
    },
    60_000,
  );

  it("I1: a click that stays under the page's path goes through", async () => {
    const { report } = await play([
      { action: "click", target: { text: "Dedans" } },
      { action: "wait", ms: 300 },
      { action: "read" },
    ]);
    expect(report.steps?.[0]).toEqual({ action: "click", status: "ok" });
    expect(report.steps?.[2]?.text).toContain("Inside page A");
    expect(report.blocked).toEqual([]);
  }, 60_000);

  it("I2: a visible target is found past a hidden element of the same text", async () => {
    const { report } = await play([
      { action: "click", target: { text: "Go" } },
      { action: "read" },
    ]);
    expect(report.steps?.map((step) => step.status)).toEqual(["ok", "ok"]);
    expect(report.steps?.[1]?.text).toContain("clicked");
  }, 60_000);

  it("m1: a fill on something that is not a field reads target_not_found, at once", async () => {
    const started = performance.now();
    const { report } = await play([
      { action: "fill", target: { role: "button", name: "Envoyer" }, value: "x" },
      { action: "read" },
    ]);
    expect(report.steps).toEqual([
      { action: "fill", status: "target_not_found" },
      { action: "read", status: "skipped" },
    ]);
    expect(performance.now() - started).toBeLessThan(limits.stepTimeoutMs + 5_000);
  }, 60_000);

  it("m3: a download a gesture starts is refused and reported", async () => {
    const { report } = await play([
      { action: "click", target: { text: "Telecharger" } },
      { action: "wait", ms: 500 },
    ]);
    expect(report.blocked).toContainEqual(expect.objectContaining({ reason: "download" }));
  }, 60_000);

  it("I3: an entry that cannot be reached is load_failed with a capture, not OFF_PAGE", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const closedPort = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const { report } = await runVerify({
      url: pageUrl,
      entryUrl: `http://localhost:${closedPort}/c/a/.well-known/canvas-drop/embed?t=x`,
      launch: async () => {
        const { chromium } = await import("playwright");
        const reach = allowedHostsFor(`http://localhost:${closedPort}`, []);
        return (await launchChromiumWithChromeFallback(chromium, {
          args: verifyLaunchArgs(reach),
        })) as unknown as VerifyBrowser;
      },
      allowed: allowedHostsFor(`http://localhost:${closedPort}`, []),
      limits,
    });
    expect(report).toMatchObject({
      status: "load_failed",
      loadError: "EMBED_ENTRY_FAILED",
      screenshotError: null,
    });
    expect(report.screenshot).not.toBeNull();
  }, 60_000);
});
