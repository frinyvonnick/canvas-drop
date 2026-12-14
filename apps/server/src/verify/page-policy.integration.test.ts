import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { canvasUrl } from "../canvas/url.js";
import type { DbClient } from "../db/factory.js";
import { makeTestDb } from "../db/testing.js";
import { makeHarness, type ServerHandle, scenarioConfig } from "../integration/scenario-harness.js";
import { launchChromiumWithChromeFallback } from "../screenshots/playwright-browser.js";
import { allowedHostsFor, verifyLaunchArgs } from "./network-gate.js";
import { runVerify, type VerifyBrowser } from "./run.js";

/**
 * Fork (snotra) T1 x VC1: `verify_canvas` opens a page the real canvas-drop app serves
 * under the page policy of T1 (`CANVAS_DROP_PAGE_CSP`). The verifier reads the page as a
 * visitor does: the policy applies (`bypassCSP: false`), and nothing the verifier itself
 * needs (title, capture, console, requests) is blocked by it. Opt-in like the other
 * real-Chromium tests:
 *   CANVAS_DROP_TEST_SCREENSHOTS=1 pnpm exec vitest run apps/server/src/verify/page-policy.integration.test.ts
 */
const RUN = process.env.CANVAS_DROP_TEST_SCREENSHOTS === "1";

/** No 'unsafe-inline': the inline script of the page must be refused, the file one run. */
const POLICY = "default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'self'";

async function* folder(files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    yield { path, bytes: new TextEncoder().encode(content) };
  }
}

/** A port free right now, so the base URL can name it before the app listens. */
async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

describe.skipIf(!RUN)("verify_canvas under the T1 page policy — real Chromium (opt-in)", () => {
  let client: DbClient;
  let server: ServerHandle | undefined;
  afterEach(async () => {
    await server?.close();
    await client?.close();
  });

  it("reads a policed page as a visitor: file script runs, inline script refused, capture taken", async () => {
    client = await makeTestDb("sqlite");
    const port = await freePort();
    const baseUrl = `http://localhost:${port}`;
    const h = makeHarness(client, {
      config: scenarioConfig({ CANVAS_DROP_BASE_URL: baseUrl, CANVAS_DROP_PAGE_CSP: POLICY }),
    });
    const owner = await h.repos.users.upsert({
      providerSub: "owner",
      email: "owner@example.com",
      name: "owner",
      isAdmin: false,
    });
    await h.repos.users.setPublishPublic(owner.id, true);
    const page = await h.repos.canvases.create({
      ownerId: owner.id,
      slug: "policed",
      apiKeyHash: "h",
    });
    await h.engine.deploy(
      page,
      "api",
      folder({
        "index.html":
          '<!doctype html><title>Before</title><h1>Policed</h1><script src="app.js"></script>' +
          '<script>document.title = "inline ran";</script>',
        "app.js": 'document.title = "file ran";',
      }),
      owner.id,
    );
    await h.repos.canvases.setAccess(page.id, "public_link");
    server = await h.listen(port);

    const url = canvasUrl(h.config, "policed");
    const served = await fetch(url);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-security-policy")).toBe(POLICY);

    const allowed = allowedHostsFor(baseUrl, []);
    const { report, image, closed } = await runVerify({
      url,
      allowed,
      limits: h.config.verify.limits,
      launch: async () => {
        const { chromium } = await import("playwright");
        return (await launchChromiumWithChromeFallback(chromium, {
          args: verifyLaunchArgs(allowed),
        })) as unknown as VerifyBrowser;
      },
    });
    await closed;

    expect(report.httpStatus).toBe(200);
    expect(report.title).toBe("file ran");
    // The refusal of the inline script is what a visitor's console shows too.
    expect(report.status).toBe("errors");
    expect(report.consoleErrors).toEqual([
      expect.objectContaining({ text: expect.stringContaining("Content Security Policy") }),
    ]);
    expect(report.failedRequests).toEqual([]);
    expect(report.blocked).toEqual([]);
    expect(image?.[0]).toBe(0xff);
    expect(image?.[1]).toBe(0xd8);
  }, 30_000);
});
