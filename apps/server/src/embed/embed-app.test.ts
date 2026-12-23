import { type Config, loadConfig } from "@canvas-drop/shared";
import { Hono } from "hono";
import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { createAuditLog } from "../audit/audit-log.js";
import { SESSION_COOKIE, sessionBackedStrategy, sessionService } from "../auth/session.js";
import type { DbClient } from "../db/factory.js";
import { auditRepository } from "../db/repositories/audit.js";
import { canvasesRepository } from "../db/repositories/canvases.js";
import { draftsRepository } from "../db/repositories/drafts.js";
import { sessionsRepository } from "../db/repositories/sessions.js";
import { usersRepository } from "../db/repositories/users.js";
import { versionsRepository } from "../db/repositories/versions.js";
import { DIALECTS, makeTestDb } from "../db/testing.js";
import { deployEngine } from "../deploy/engine.js";
import type { AppEnv } from "../http/types.js";
import { memStorage } from "../storage/mem.js";
import { signEmbedToken } from "./token.js";

/**
 * Fork (snotra) T1 and T2 through the real app: canvas-drop writes the page policy on
 * every page-host response, and a signed embed link opens a partitioned frame session.
 */

const silent = pino({ level: "silent" });
const BASE = "https://canvases.example.com";
const APEX = "canvases.example.com";
const PAGE_HOST = "page.canvases.example.com";
const POLICY =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; connect-src 'self' https://canvases.example.com; frame-src 'self'; base-uri 'none'; frame-ancestors 'self' https://canvases.example.com";

const baseEnv = {
  CANVAS_DROP_AUTH_MODE: "oidc",
  CANVAS_DROP_URL_MODE: "subdomain",
  CANVAS_DROP_BASE_URL: BASE,
  CANVAS_DROP_SESSION_SECRET: "x".repeat(40),
  CANVAS_DROP_ALLOWED_EMAIL_DOMAINS: "example.com",
  CANVAS_DROP_OIDC_ISSUER: "https://idp.example.com",
  CANVAS_DROP_OIDC_CLIENT_ID: "id",
  CANVAS_DROP_OIDC_CLIENT_SECRET: "client-secret-placeholder",
};

async function* folder(files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    yield { path, bytes: new TextEncoder().encode(content) };
  }
}

async function setup(client: DbClient, config: Config) {
  const users = usersRepository(client);
  const owner = await users.upsert({
    providerSub: "oidc:owner",
    email: "owner@example.com",
    name: "owner",
    isAdmin: false,
  });
  const canvases = canvasesRepository(client);
  const versions = versionsRepository(client);
  const drafts = draftsRepository(client);
  const storage = memStorage();
  const engine = deployEngine({ config, canvases, versions, drafts, storage, log: silent });
  const claire = await users.upsert({
    providerSub: "oidc:claire",
    email: "claire@example.com",
    name: "claire",
    isAdmin: false,
  });
  const page = await canvases.create({
    ownerId: owner.id,
    slug: "page",
    apiKeyHash: "h-page",
    backendEnabled: true,
  });
  await engine.deploy(
    page,
    "api",
    folder({
      "index.html": "<h1>private page</h1>",
      "app.js": "1",
      ".well-known/canvas-drop/embed": "PAGE-OWN-FILE",
    }),
    owner.id,
  );
  await canvases.setAccess(page.id, "private");
  const claireEntry = await canvases.addAllowlistEntry({
    canvasId: page.id,
    principalKind: "member",
    userId: claire.id,
    role: "viewer",
  });
  const neighbour = await canvases.create({
    ownerId: owner.id,
    slug: "neighbour",
    apiKeyHash: "h-neighbour",
  });
  await engine.deploy(neighbour, "api", folder({ "index.html": "<h1>next door</h1>" }), owner.id);
  await canvases.setAccess(neighbour.id, "private");

  const audit = createAuditLog(auditRepository(client), silent);
  const sessionSvc = sessionService(config, sessionsRepository(client));
  const app = buildApp({
    config,
    db: client,
    rootLogger: silent,
    strategy: sessionBackedStrategy(sessionSvc, users),
    sessionSvc,
    users,
    canvases,
    versions,
    drafts,
    storage,
    engine,
    audit,
    peerIp: () => "8.8.8.8",
  });

  const issuer = new Hono<AppEnv>();
  issuer.get("/:uid", async (c) => {
    await sessionSvc.issue(c, c.req.param("uid"));
    return c.text("ok");
  });
  const res = await issuer.request(`/${owner.id}`);
  const match = res.headers
    .getSetCookie()
    .map((sc) => new RegExp(`^${SESSION_COOKIE}=([^;]*)`).exec(sc))
    .find(Boolean);
  if (!match) throw new Error("no session cookie issued");
  const ownerCookie = `${SESSION_COOKIE}=${decodeURIComponent(match[1] ?? "")}`;

  return { app, audit, users, canvases, page, neighbour, owner, claire, claireEntry, ownerCookie };
}

const onPage = (cookie: string, extra: Record<string, string> = {}) => ({
  host: PAGE_HOST,
  cookie,
  accept: "text/html",
  ...extra,
});

describe.each(DIALECTS)("page policy written by canvas-drop (fork T1) [%s]", (dialect) => {
  let client: DbClient;
  afterEach(async () => {
    await client?.close();
  });

  const withPolicy = loadConfig({ ...baseEnv, CANVAS_DROP_PAGE_CSP: POLICY });

  it("serves a page with the configured policy, byte for byte, on 200", async () => {
    client = await makeTestDb(dialect);
    const { app, ownerCookie } = await setup(client, withPolicy);
    const res = await app.request(`https://${PAGE_HOST}/`, { headers: onPage(ownerCookie) });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toBe(POLICY);
  });

  it("keeps the configured policy on a 304 revalidation", async () => {
    client = await makeTestDb(dialect);
    const { app, ownerCookie } = await setup(client, withPolicy);
    const first = await app.request(`https://${PAGE_HOST}/app.js`, {
      headers: onPage(ownerCookie),
    });
    const etag = first.headers.get("etag");
    expect(etag).toBeTruthy();
    const res = await app.request(`https://${PAGE_HOST}/app.js`, {
      headers: onPage(ownerCookie, { "if-none-match": etag ?? "" }),
    });
    expect(res.status).toBe(304);
    expect(res.headers.get("content-security-policy")).toBe(POLICY);
  });

  it("keeps the configured policy on a 404 for a missing file", async () => {
    client = await makeTestDb(dialect);
    const { app, ownerCookie } = await setup(client, withPolicy);
    const res = await app.request(`https://${PAGE_HOST}/missing.html`, {
      headers: onPage(ownerCookie),
    });
    expect(res.status).toBe(404);
    expect(res.headers.get("content-security-policy")).toBe(POLICY);
  });

  it("keeps the configured policy on a 404 for an unknown page", async () => {
    client = await makeTestDb(dialect);
    const { app, ownerCookie } = await setup(client, withPolicy);
    const res = await app.request("https://nothing.canvases.example.com/", {
      headers: { ...onPage(ownerCookie), host: "nothing.canvases.example.com" },
    });
    expect(res.status).toBe(404);
    expect(res.headers.get("content-security-policy")).toBe(POLICY);
  });

  it("never writes the page policy on the dashboard host", async () => {
    client = await makeTestDb(dialect);
    const { app, ownerCookie } = await setup(client, withPolicy);
    const res = await app.request(`${BASE}/api/canvases`, {
      headers: { host: APEX, cookie: ownerCookie, accept: "application/json" },
    });
    expect(res.headers.get("content-security-policy")).not.toBe(POLICY);
  });

  it("leaves upstream behaviour unchanged when no policy is configured", async () => {
    client = await makeTestDb(dialect);
    const { app, ownerCookie } = await setup(client, loadConfig(baseEnv));
    const res = await app.request(`https://${PAGE_HOST}/`, { headers: onPage(ownerCookie) });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toBe(`frame-ancestors 'self' ${BASE}`);
  });
});

// Generated test key only.
const EMBED_SECRET = "embed-test-secret-0123456789abcdef-0123";
const LIBRECHAT = "https://chat.example.dev";
const embedConfig = loadConfig({
  ...baseEnv,
  CANVAS_DROP_PAGE_CSP: POLICY,
  CANVAS_DROP_EMBED_SECRET: EMBED_SECRET,
  CANVAS_DROP_EMBED_FRAME_ANCESTORS: LIBRECHAT,
});
const ENTRY = "/.well-known/canvas-drop/embed";
const WIDENED = POLICY.replace(
  "frame-ancestors 'self' https://canvases.example.com",
  `frame-ancestors 'self' https://canvases.example.com ${LIBRECHAT}`,
);

/** A link token minted the way `create_embed_link` mints it. */
const linkFor = (canvasId: string, userId: string, now = Date.now(), secret = EMBED_SECRET) =>
  signEmbedToken("link", secret, { canvasId, userId }, 120, now);

/** What a frame does: open the entry URL on the page host, no cookie at all. */
const enter = (app: Awaited<ReturnType<typeof setup>>["app"], token: string, host = PAGE_HOST) =>
  app.request(`https://${host}${ENTRY}?t=${encodeURIComponent(token)}`, {
    headers: { host, accept: "text/html", "sec-fetch-dest": "iframe" },
  });

/** The `name=value` pair of the frame cookie a response set, or null. */
function frameCookie(res: Response): string | null {
  const sc = res.headers.getSetCookie().find((c) => c.startsWith("__Secure-cd_embed_"));
  return sc ? (sc.split(";")[0] ?? null) : null;
}

describe.each(DIALECTS)("embed entry and frame session (fork T2) [%s]", (dialect) => {
  let client: DbClient;
  afterEach(async () => {
    await client?.close();
  });

  it("exchanges a link for a partitioned frame cookie, then 303 to the page", async () => {
    client = await makeTestDb(dialect);
    const { app, audit, page, owner } = await setup(client, embedConfig);
    const res = await enter(app, linkFor(page.id, owner.id));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const cookies = res.headers.getSetCookie();
    expect(cookies).toHaveLength(1);
    const attrs = (cookies[0] ?? "").split(";").map((a) => a.trim());
    expect(attrs[0]).toMatch(new RegExp(`^__Secure-cd_embed_${page.id}=cds1\\.`));
    expect(attrs).toEqual(
      expect.arrayContaining([
        "Max-Age=1800",
        "Domain=.canvases.example.com",
        "Path=/",
        "HttpOnly",
        "Secure",
        "SameSite=None",
        "Partitioned",
      ]),
    );
    await audit.flush();
    const rows = await auditRepository(client).recent();
    expect(rows.find((r) => r.action === "embed_session_start")).toMatchObject({
      actorId: owner.id,
    });
  });

  it("refuses a replayed link with a short 401 and no cookie", async () => {
    client = await makeTestDb(dialect);
    const { app, page, owner } = await setup(client, embedConfig);
    const token = linkFor(page.id, owner.id);
    expect((await enter(app, token)).status).toBe(303);
    const replay = await enter(app, token);
    expect(replay.status).toBe(401);
    expect(frameCookie(replay)).toBeNull();
    expect(replay.headers.get("cache-control")).toBe("no-store");
  });

  it("refuses an expired link, with the same page as any other refusal", async () => {
    client = await makeTestDb(dialect);
    const { app, page, owner } = await setup(client, embedConfig);
    const expired = await enter(app, linkFor(page.id, owner.id, Date.now() - 121_000));
    const forged = await enter(app, linkFor(page.id, owner.id, Date.now(), "x".repeat(40)));
    expect(expired.status).toBe(401);
    expect(forged.status).toBe(401);
    expect(await expired.text()).toBe(await forged.text());
    expect(frameCookie(expired)).toBeNull();
  });

  it("refuses a link for another page than the host's", async () => {
    client = await makeTestDb(dialect);
    const { app, neighbour, owner } = await setup(client, embedConfig);
    const res = await enter(app, linkFor(neighbour.id, owner.id));
    expect(res.status).toBe(401);
    expect(frameCookie(res)).toBeNull();
  });

  it("refuses a link for a blocked account", async () => {
    client = await makeTestDb(dialect);
    const { app, users, page, claire } = await setup(client, embedConfig);
    await users.setBlocked(claire.id, true);
    expect((await enter(app, linkFor(page.id, claire.id))).status).toBe(401);
  });

  it("refuses every link while the integration is off", async () => {
    client = await makeTestDb(dialect);
    const { app, page, owner } = await setup(
      client,
      loadConfig({ ...baseEnv, CANVAS_DROP_EMBED_SECRET: EMBED_SECRET }),
    );
    expect((await enter(app, linkFor(page.id, owner.id))).status).toBe(401);
  });

  it("is not masked by a page file at the same path", async () => {
    client = await makeTestDb(dialect);
    const { app, page, owner } = await setup(client, embedConfig);
    const res = await enter(app, linkFor(page.id, owner.id));
    expect(res.status).toBe(303);
    expect(await res.text()).not.toContain("PAGE-OWN-FILE");
  });

  it("serves the private page to the frame session, with LibreChat added to frame-ancestors", async () => {
    client = await makeTestDb(dialect);
    const { app, page, owner } = await setup(client, embedConfig);
    const cookie = frameCookie(await enter(app, linkFor(page.id, owner.id))) ?? "";
    const res = await app.request(`https://${PAGE_HOST}/`, { headers: onPage(cookie) });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("private page");
    expect(res.headers.get("content-security-policy")).toBe(WIDENED);
    const asset = await app.request(`https://${PAGE_HOST}/app.js`, { headers: onPage(cookie) });
    expect(asset.status).toBe(200);
  });

  it("without a frame session the page stays closed and frame-ancestors unchanged", async () => {
    client = await makeTestDb(dialect);
    const { app } = await setup(client, embedConfig);
    const res = await app.request(`https://${PAGE_HOST}/`, {
      headers: { host: PAGE_HOST, accept: "application/json" },
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("content-security-policy")).toBe(POLICY);
  });

  it("lets the SDK call the page API with the frame session", async () => {
    client = await makeTestDb(dialect);
    const { app, page, claire } = await setup(client, embedConfig);
    const cookie = frameCookie(await enter(app, linkFor(page.id, claire.id))) ?? "";
    const sdk = (withCookie: boolean) =>
      app.request(`${BASE}/v1/c/page/me`, {
        headers: {
          host: APEX,
          ...(withCookie ? { cookie } : {}),
          origin: `https://${PAGE_HOST}`,
          "sec-fetch-site": "same-site",
          "sec-fetch-mode": "cors",
          accept: "application/json",
        },
      });
    expect((await sdk(false)).status).toBe(401);
    const res = await sdk(true);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("claire@example.com");
  });

  it("gives the page app's sandbox origin nothing from the page API, frame session or not", async () => {
    client = await makeTestDb(dialect);
    const { app, page, claire } = await setup(client, embedConfig);
    const cookie = frameCookie(await enter(app, linkFor(page.id, claire.id))) ?? "";
    // The page app's view runs on its own sandbox host and frames the page: it is not
    // the page, so the Origin check refuses it like any other canvas.
    const sandbox = "https://canvas-drop-sandbox.chat.example.dev";
    const read = await app.request(`${BASE}/v1/c/page/me`, {
      headers: {
        host: APEX,
        cookie,
        origin: sandbox,
        "sec-fetch-site": "cross-site",
        "sec-fetch-mode": "cors",
        accept: "application/json",
      },
    });
    expect(read.status).toBe(403);
    expect(read.headers.get("access-control-allow-origin")).toBeNull();
    expect(await read.text()).not.toContain("claire@example.com");
    const preflight = await app.request(`${BASE}/v1/c/page/kv/notes`, {
      method: "OPTIONS",
      headers: {
        host: APEX,
        origin: sandbox,
        "access-control-request-method": "PUT",
      },
    });
    expect(preflight.headers.get("access-control-allow-origin")).toBeNull();
    expect(preflight.headers.get("access-control-allow-credentials")).toBeNull();
  });

  it("never serves a neighbour page, even with the cookie renamed for it", async () => {
    client = await makeTestDb(dialect);
    const { app, page, neighbour, owner } = await setup(client, embedConfig);
    const cookie = frameCookie(await enter(app, linkFor(page.id, owner.id))) ?? "";
    const host = "neighbour.canvases.example.com";
    const asIs = await app.request(`https://${host}/`, {
      headers: { host, cookie, accept: "application/json" },
    });
    expect(asIs.status).toBe(401);
    const renamed = cookie.replace(page.id, neighbour.id);
    const res = await app.request(`https://${host}/`, {
      headers: { host, cookie: renamed, accept: "application/json" },
    });
    expect(res.status).toBe(401);
  });

  it("stops at the next request once the account is blocked", async () => {
    client = await makeTestDb(dialect);
    const { app, users, page, claire } = await setup(client, embedConfig);
    const cookie = frameCookie(await enter(app, linkFor(page.id, claire.id))) ?? "";
    expect((await app.request(`https://${PAGE_HOST}/`, { headers: onPage(cookie) })).status).toBe(
      200,
    );
    await users.setBlocked(claire.id, true);
    const res = await app.request(`https://${PAGE_HOST}/`, {
      headers: { ...onPage(cookie), accept: "application/json" },
    });
    expect(res.status).not.toBe(200);
  });

  it("stops at the next request once access is withdrawn", async () => {
    client = await makeTestDb(dialect);
    const { app, canvases, page, claire, claireEntry } = await setup(client, embedConfig);
    const cookie = frameCookie(await enter(app, linkFor(page.id, claire.id))) ?? "";
    await canvases.removeAllowlistEntry(page.id, claireEntry.id);
    const res = await app.request(`https://${PAGE_HOST}/`, {
      headers: { ...onPage(cookie), accept: "application/json" },
    });
    expect(res.status).toBe(404);
  });

  it("is never accepted by the dashboard API nor /mcp", async () => {
    client = await makeTestDb(dialect);
    const { app, page, owner } = await setup(client, embedConfig);
    const cookie = frameCookie(await enter(app, linkFor(page.id, owner.id))) ?? "";
    const dashboard = await app.request(`${BASE}/api/canvases`, {
      headers: { host: APEX, cookie, accept: "application/json" },
    });
    expect(dashboard.status).toBe(401);
    const mcp = await app.request(`${BASE}/mcp`, {
      method: "POST",
      headers: { host: APEX, cookie, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(mcp.status).toBe(401);
    // The cookie also rides to the page host itself: platform paths stay closed there.
    for (const path of ["/api/canvases", "/api/me", "/mcp", "/v1/canvases"]) {
      const onPageHost = await app.request(`https://${PAGE_HOST}${path}`, {
        headers: { host: PAGE_HOST, cookie, accept: "application/json" },
      });
      expect(onPageHost.status).toBe(404);
    }
  });

  it("keeps a normal session when one is present", async () => {
    client = await makeTestDb(dialect);
    const { app, page, claire, ownerCookie } = await setup(client, embedConfig);
    const frame = frameCookie(await enter(app, linkFor(page.id, claire.id))) ?? "";
    const res = await app.request(`https://${PAGE_HOST}/`, {
      headers: onPage(`${ownerCookie}; ${frame}`),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toBe(POLICY);
  });
});
