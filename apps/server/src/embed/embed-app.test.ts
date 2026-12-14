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
  const page = await canvases.create({ ownerId: owner.id, slug: "page", apiKeyHash: "h-page" });
  await engine.deploy(
    page,
    "api",
    folder({ "index.html": "<h1>private page</h1>", "app.js": "1" }),
    owner.id,
  );
  await canvases.setAccess(page.id, "private");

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
    audit: createAuditLog(auditRepository(client), silent),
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

  return { app, users, canvases, page, owner, ownerCookie };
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
