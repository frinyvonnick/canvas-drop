import { createServer } from "node:net";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterEach, describe, expect, it } from "vitest";
import type { AuthStrategy } from "../auth/strategy.js";
import { canvasUrl } from "../canvas/url.js";
import type { DbClient } from "../db/factory.js";
import { auditRepository } from "../db/repositories/audit.js";
import { makeTestDb } from "../db/testing.js";
import {
  connectMcp,
  type Harness,
  makeHarness,
  type ServerHandle,
  scenarioConfig,
} from "../integration/scenario-harness.js";
import { launchChromiumWithChromeFallback } from "../screenshots/playwright-browser.js";
import type { VerifyBrowser } from "../verify/run.js";
import { createVerifyRuntime, installVerifyRuntime } from "../verify/runtime.js";
import { VERIFY_TOOL_NAME } from "./verify-tool.js";

/**
 * Fork (snotra) VC2, behaviour seen from outside: a real MCP client calls `verify_canvas`
 * on a restricted page of a real, listening canvas-drop, and a real Chromium opens it.
 * The browser carries no identity of its own: only the entry link the tool makes for
 * the caller can open the page. Opt-in like the other real-Chromium tests:
 *   CANVAS_DROP_TEST_SCREENSHOTS=1 pnpm exec vitest run apps/server/src/mcp/verify-private.integration.test.ts
 */
const RUN = process.env.CANVAS_DROP_TEST_SCREENSHOTS === "1";

const EMBED_ENV = {
  CANVAS_DROP_EMBED_SECRET: "embed-test-secret-0123456789abcdef-0123",
  CANVAS_DROP_EMBED_FRAME_ANCESTORS: "https://chat.example.com",
};

/** The page tries to write with the caller's rights: the gate must cut it. */
const PRIVATE_PAGE = `<!doctype html><title>Private demo</title><h1>Only for you</h1>
<script>fetch("state", { method: "POST", body: "{}" });</script>`;

/**
 * Identity only from the `x-test-user` header, never a fallback: the browser sends no
 * such header, so it reaches the page as nobody unless a frame session says otherwise.
 */
const headerOnlyStrategy: AuthStrategy = {
  async resolveIdentity(c) {
    const email = c.req.header("x-test-user");
    return email ? { sub: `dev:${email}`, email, name: email.split("@")[0] } : null;
  },
};

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const address = probe.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

async function* folder(files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    yield { path, bytes: new TextEncoder().encode(content) };
  }
}

// biome-ignore lint/suspicious/noExplicitAny: MCP tool results are loosely typed here.
type Result = any;
const text = (result: Result): string => result.content[0].text;
const call = (mcp: Client, id: string): Promise<Result> =>
  mcp.callTool({ name: VERIFY_TOOL_NAME, arguments: { id } });

/** No entry address, no link nor session token, anywhere in what the tool returned. */
function expectNoEntryTrace(value: unknown) {
  const all = JSON.stringify(value);
  expect(all).not.toContain("cdl1");
  expect(all).not.toContain("cds1");
  expect(all).not.toContain(".well-known/canvas-drop/embed");
}

describe.skipIf(!RUN)(
  "verify_canvas on a restricted page — real app, real Chromium (fork VC2)",
  () => {
    let client: DbClient | undefined;
    let server: ServerHandle | undefined;
    afterEach(async () => {
      installVerifyRuntime(undefined);
      await server?.close();
      await client?.close();
      server = undefined;
      client = undefined;
    });

    async function setup(env: Record<string, string> = EMBED_ENV) {
      client = await makeTestDb("sqlite");
      const port = await freePort();
      const h: Harness = makeHarness(client, {
        strategy: headerOnlyStrategy,
        config: scenarioConfig({
          CANVAS_DROP_URL_MODE: "path",
          CANVAS_DROP_BASE_URL: `http://localhost:${port}`,
          CANVAS_DROP_VERIFY: "on",
          ...env,
        }),
      });
      server = await h.listen(port);
      const runtime = createVerifyRuntime({
        baseUrl: h.config.baseUrl,
        verify: h.config.verify,
        launch: async (args) => {
          const { chromium } = await import("playwright");
          return (await launchChromiumWithChromeFallback(chromium, {
            args,
          })) as unknown as VerifyBrowser;
        },
      });
      installVerifyRuntime(runtime);

      const { users, canvases } = h.repos;
      const person = (who: string, domain = "example.com") =>
        users.upsert({
          providerSub: `dev:${who}@${domain}`,
          email: `${who}@${domain}`,
          name: who,
          isAdmin: false,
        });
      const publishRestricted = async (ownerId: string, slug: string) => {
        const page = await canvases.create({ ownerId, slug, apiKeyHash: `h-${slug}` });
        await h.engine.deploy(page, "api", folder({ "index.html": PRIVATE_PAGE }), ownerId);
        return canvases.setAccess(page.id, "private");
      };
      return {
        h,
        person,
        publishRestricted,
        connect: (userId: string) => connectMcp(h, { userId }),
      };
    }

    it("opens the page with its owner's rights, cuts its writes, and leaks no entry link", async () => {
      const { h, person, publishRestricted, connect } = await setup();
      const owner = await person("owner");
      const page = await publishRestricted(owner.id, "secret");
      const url = canvasUrl(h.config, "secret");
      // Control: the browser has no identity of its own; nobody may open this page.
      expect((await fetch(url, { redirect: "manual" })).status).not.toBe(200);

      const result = await call(await connect(owner.id), page.id);
      expect(result.isError ? text(result) : "answered").toBe("answered");
      expect(result.structuredContent).toMatchObject({
        canvasId: page.id,
        version: 1,
        url,
        status: "ok",
        httpStatus: 200,
        loadError: null,
        title: "Private demo",
      });
      expect(result.structuredContent.blocked).toEqual(
        expect.arrayContaining([expect.objectContaining({ host: "localhost", reason: "write" })]),
      );
      expect(result.content[1]).toMatchObject({ type: "image", mimeType: "image/jpeg" });
      expectNoEntryTrace(result);
      await h.audit.flush();
      const audit = await auditRepository(client as DbClient).recent();
      expect(audit.filter((row) => row.action === "embed_session_start")).toEqual([
        expect.objectContaining({ actorId: owner.id, targetId: page.id }),
      ]);
      expectNoEntryTrace(audit);
    }, 60_000);

    it("refuses a person without access exactly like an unknown page, opening nothing", async () => {
      const { h, person, publishRestricted, connect } = await setup();
      const owner = await person("owner");
      const stranger = await person("stranger");
      const page = await publishRestricted(owner.id, "secret");
      const mcp = await connect(stranger.id);
      const refused = await call(mcp, page.id);
      const unknown = await call(mcp, "0190b5d4-0000-7000-8000-000000000000");
      expect(refused).toEqual(unknown);
      expect(refused.isError).toBe(true);
      expect(text(refused)).toBe("canvas not found");
      await h.audit.flush();
      const audit = await auditRepository(client as DbClient).recent();
      expect(audit.filter((row) => row.action === "embed_session_start")).toEqual([]);
    }, 60_000);

    it("reports a refused entry as EMBED_ENTRY_FAILED, without the entry link", async () => {
      const { person, publishRestricted, connect } = await setup();
      // The owner may no longer sign in (email outside the allowed domains): the entry
      // route refuses the link, like for a blocked account.
      const owner = await person("owner", "elsewhere.test");
      const page = await publishRestricted(owner.id, "locked-out");
      const result = await call(await connect(owner.id), page.id);
      expect(result.isError ? text(result) : "answered").toBe("answered");
      expect(result.structuredContent).toMatchObject({
        status: "load_failed",
        httpStatus: 401,
        loadError: "EMBED_ENTRY_FAILED",
      });
      expectNoEntryTrace(result);
    }, 60_000);

    it("still refuses a restricted page with PRIVATE_NEEDS_EMBED when embedding is off", async () => {
      const { person, publishRestricted, connect } = await setup({});
      const owner = await person("owner");
      const page = await publishRestricted(owner.id, "secret");
      expect(text(await call(await connect(owner.id), page.id))).toMatch(/^PRIVATE_NEEDS_EMBED:/);
    }, 60_000);
  },
);
