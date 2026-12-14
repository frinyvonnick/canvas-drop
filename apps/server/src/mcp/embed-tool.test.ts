import { loadConfig } from "@canvas-drop/shared";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/server";
import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import { createAuditLog } from "../audit/audit-log.js";
import type { DbClient } from "../db/factory.js";
import { auditRepository } from "../db/repositories/audit.js";
import { canvasesRepository } from "../db/repositories/canvases.js";
import { draftsRepository } from "../db/repositories/drafts.js";
import { teamsRepository } from "../db/repositories/teams.js";
import { usersRepository } from "../db/repositories/users.js";
import { versionsRepository } from "../db/repositories/versions.js";
import { DIALECTS, makeTestDb } from "../db/testing.js";
import { deployEngine } from "../deploy/engine.js";
import { verifyEmbedToken } from "../embed/token.js";
import { memStorage } from "../storage/mem.js";
import { registerEmbedTool } from "./embed-tool.js";
import { TOOL_MIN_ROLE } from "./tool-roles.js";

// Fork (snotra) T2: `create_embed_link`, the tool LibreChat calls (hidden from the model)
// to open one page in its side panel. Generated test key only.
const silent = pino({ level: "silent" });
const EMBED_SECRET = "embed-test-secret-0123456789abcdef-0123";
const env = {
  CANVAS_DROP_AUTH_MODE: "dev",
  CANVAS_DROP_URL_MODE: "subdomain",
  CANVAS_DROP_BASE_URL: "https://canvases.example.com",
  CANVAS_DROP_EMBED_SECRET: EMBED_SECRET,
  CANVAS_DROP_EMBED_FRAME_ANCESTORS: "https://chat.example.dev",
};
const config = loadConfig(env);

async function* folder(files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    yield { path, bytes: new TextEncoder().encode(content) };
  }
}

async function setup(client: DbClient, cfg = config) {
  const users = usersRepository(client);
  const mk = (who: string) =>
    users.upsert({ providerSub: who, email: `${who}@example.com`, name: who, isAdmin: false });
  const owner = await mk("owner");
  const viewer = await mk("viewer");
  const stranger = await mk("stranger");
  const canvases = canvasesRepository(client);
  const versions = versionsRepository(client);
  const drafts = draftsRepository(client);
  const storage = memStorage();
  const engine = deployEngine({ config: cfg, canvases, versions, drafts, storage, log: silent });
  const page = await canvases.create({ ownerId: owner.id, slug: "page", apiKeyHash: "h-page" });
  await engine.deploy(page, "api", folder({ "index.html": "<h1>hi</h1>" }), owner.id);
  await canvases.setAccess(page.id, "private");
  await canvases.addAllowlistEntry({
    canvasId: page.id,
    principalKind: "member",
    userId: viewer.id,
    role: "viewer",
  });
  const draftOnly = await canvases.create({
    ownerId: owner.id,
    slug: "draft-only",
    apiKeyHash: "h-draft",
  });
  const audit = createAuditLog(auditRepository(client), silent);

  const connect = async (userId: string) => {
    const server = new McpServer({ name: "canvas-drop", version: "1" });
    registerEmbedTool(
      server,
      { config: cfg, canvases, teams: teamsRepository(client), audit },
      { userId, isAdmin: false, orgIds: new Set(), tenancyActive: false },
    );
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const mcp = new Client({ name: "test", version: "1" });
    await mcp.connect(clientTransport);
    return mcp;
  };
  return { canvases, page, draftOnly, owner, viewer, stranger, audit, connect };
}

// biome-ignore lint/suspicious/noExplicitAny: tool results are JSON text payloads
const text = (result: any): string => result.content[0].text;

describe.each(DIALECTS)("create_embed_link (fork T2) [%s]", (dialect) => {
  let client: DbClient;
  afterEach(async () => {
    await client?.close();
  });

  it("is declared for the app only, with its input and output", async () => {
    client = await makeTestDb(dialect);
    const { owner, connect } = await setup(client);
    const { tools } = await (await connect(owner.id)).listTools();
    const tool = tools.find((t) => t.name === "create_embed_link");
    expect(tool?._meta).toMatchObject({ ui: { visibility: ["app"] } });
    expect(Object.keys(tool?.inputSchema.properties ?? {})).toEqual(["id"]);
    expect(Object.keys(tool?.outputSchema?.properties ?? {}).sort()).toEqual([
      "embedUrl",
      "expiresAt",
    ]);
    expect(TOOL_MIN_ROLE.create_embed_link).toBe("any");
  });

  it("gives the owner a single-use link to the page's entry route", async () => {
    client = await makeTestDb(dialect);
    const { page, owner, audit, connect } = await setup(client);
    const before = Date.now();
    const res = await (await connect(owner.id)).callTool({
      name: "create_embed_link",
      arguments: { id: page.id },
    });
    expect(res.isError).toBeFalsy();
    const out = JSON.parse(text(res));
    expect(res.structuredContent).toEqual(out);
    const url = new URL(out.embedUrl);
    expect(`${url.origin}${url.pathname}`).toBe(
      "https://page.canvases.example.com/.well-known/canvas-drop/embed",
    );
    const claims = verifyEmbedToken("link", EMBED_SECRET, url.searchParams.get("t"));
    expect(claims).toMatchObject({ canvasId: page.id, userId: owner.id });
    const expiresAt = Date.parse(out.expiresAt);
    expect(expiresAt).toBe((claims?.exp ?? 0) * 1000);
    expect(expiresAt - before).toBeGreaterThan(115_000);
    expect(expiresAt - before).toBeLessThanOrEqual(121_000);

    await audit.flush();
    const rows = await auditRepository(client).recent();
    expect(rows.find((r) => r.action === "embed_link_create")).toMatchObject({
      actorId: owner.id,
      targetId: page.id,
    });
  });

  it("serves a person who can only view the page", async () => {
    client = await makeTestDb(dialect);
    const { page, viewer, connect } = await setup(client);
    const res = await (await connect(viewer.id)).callTool({
      name: "create_embed_link",
      arguments: { id: page.id },
    });
    expect(res.isError).toBeFalsy();
  });

  it("answers 'canvas not found' alike for no access and for an unknown id", async () => {
    client = await makeTestDb(dialect);
    const { page, stranger, connect } = await setup(client);
    const mcp = await connect(stranger.id);
    const denied = await mcp.callTool({ name: "create_embed_link", arguments: { id: page.id } });
    const unknown = await mcp.callTool({ name: "create_embed_link", arguments: { id: "nope" } });
    expect(denied.isError).toBe(true);
    expect(text(denied)).toBe("canvas not found");
    expect(text(unknown)).toBe("canvas not found");
  });

  it("refuses a page that is not published", async () => {
    client = await makeTestDb(dialect);
    const { draftOnly, owner, connect } = await setup(client);
    const res = await (await connect(owner.id)).callTool({
      name: "create_embed_link",
      arguments: { id: draftOnly.id },
    });
    expect(res.isError).toBe(true);
    expect(text(res)).toMatch(/^NOT_PUBLISHED:/);
  });

  it("refuses an archived page", async () => {
    client = await makeTestDb(dialect);
    const { canvases, page, owner, connect } = await setup(client);
    await canvases.archive(page.id);
    const res = await (await connect(owner.id)).callTool({
      name: "create_embed_link",
      arguments: { id: page.id },
    });
    expect(res.isError).toBe(true);
    expect(text(res)).not.toContain("embed?t=");
  });

  it("refuses while the integration is off", async () => {
    client = await makeTestDb(dialect);
    const off = loadConfig({ ...env, CANVAS_DROP_EMBED_FRAME_ANCESTORS: "" });
    const { page, owner, connect } = await setup(client, off);
    const res = await (await connect(owner.id)).callTool({
      name: "create_embed_link",
      arguments: { id: page.id },
    });
    expect(res.isError).toBe(true);
    expect(text(res)).toMatch(/^EMBED_DISABLED:/);
  });
});
