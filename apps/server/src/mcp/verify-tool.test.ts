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
import { connectMcp, makeHarness, OWNER } from "../integration/scenario-harness.js";
import { memStorage } from "../storage/mem.js";
import { parseVerifyConfig } from "../verify/config.js";
import {
  createVerifyRuntime,
  installVerifyRuntime,
  type VerifyRuntime,
} from "../verify/runtime.js";
import { fakeBrowser, type Scene } from "../verify/testing.js";
import { TOOL_MIN_ROLE } from "./tool-roles.js";
import { registerVerifyTool, VERIFY_TOOL_NAME, verifyToolOutputSchema } from "./verify-tool.js";

// Fork (snotra) VC1: `verify_canvas`, public pages. The browser is a scripted fake; the
// real one is proven in `verify/run.integration.test.ts`.
const silent = pino({ level: "silent" });
const config = loadConfig({
  CANVAS_DROP_AUTH_MODE: "dev",
  CANVAS_DROP_URL_MODE: "subdomain",
  CANVAS_DROP_BASE_URL: "https://canvases.example.com",
});

async function* folder(files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    yield { path, bytes: new TextEncoder().encode(content) };
  }
}

/** A runtime whose browser plays `scene`, recording the addresses it opened. */
function fakeRuntime(scene: Scene = {}, env: Record<string, string> = {}) {
  const opened: string[] = [];
  const runtime = createVerifyRuntime({
    baseUrl: config.baseUrl,
    verify: parseVerifyConfig({ CANVAS_DROP_VERIFY: "on", ...env }),
    launch: () => fakeBrowser(scene).launch(),
  });
  const watched: VerifyRuntime = {
    ...runtime,
    run: (url) => {
      opened.push(url);
      return runtime.run(url);
    },
  };
  return { runtime: watched, opened };
}

async function setup(client: DbClient) {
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
  const engine = deployEngine({ config, canvases, versions, drafts, storage, log: silent });
  const publish = async (slug: string, access: "public_link" | "private" | "whole_org") => {
    const page = await canvases.create({ ownerId: owner.id, slug, apiKeyHash: `h-${slug}` });
    await engine.deploy(page, "api", folder({ "index.html": "<h1>hi</h1>" }), owner.id);
    return canvases.setAccess(page.id, access);
  };
  const audit = createAuditLog(auditRepository(client), silent);
  const connect = async (userId: string, runtime: VerifyRuntime | undefined) => {
    const server = new McpServer({ name: "canvas-drop", version: "1" });
    registerVerifyTool(
      server,
      { config, canvases, versions, teams: teamsRepository(client), audit },
      { userId, isAdmin: false, orgIds: new Set(), tenancyActive: false },
      runtime,
    );
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const mcp = new Client({ name: "test", version: "1" });
    await mcp.connect(clientTransport);
    return mcp;
  };
  return { canvases, engine, publish, owner, viewer, stranger, audit, connect };
}

// biome-ignore lint/suspicious/noExplicitAny: MCP tool results are loosely typed here.
type Result = any;
const text = (result: Result): string => result.content[0].text;
const call = (mcp: Client, id: string): Promise<Result> =>
  mcp.callTool({ name: VERIFY_TOOL_NAME, arguments: { id } });

describe.each(DIALECTS)("verify_canvas (fork VC1) [%s]", (dialect) => {
  let client: DbClient;
  afterEach(async () => {
    await client?.close();
  });

  it("is declared read-only, takes an id only, and keeps its role entry", async () => {
    client = await makeTestDb(dialect);
    const { owner, connect } = await setup(client);
    const { tools } = await (await connect(owner.id, fakeRuntime().runtime)).listTools();
    const tool = tools.find((t) => t.name === VERIFY_TOOL_NAME);
    expect(tool?.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(Object.keys(tool?.inputSchema.properties ?? {})).toEqual(["id"]);
    expect(tool?.description).toMatch(/untrusted/i);
    expect(tool?.description).toMatch(/blocked/);
    expect(TOOL_MIN_ROLE).not.toHaveProperty(VERIFY_TOOL_NAME);
  });

  it("is absent when no runtime is installed (CANVAS_DROP_VERIFY=off)", async () => {
    client = await makeTestDb(dialect);
    const { owner, connect } = await setup(client);
    // Nothing else is registered on this bare server: no tool at all, so no tool list.
    await expect((await connect(owner.id, undefined)).listTools()).rejects.toThrow(
      /Method not found/,
    );
  });

  it("refuses an address in place of an id", async () => {
    client = await makeTestDb(dialect);
    const { owner, connect } = await setup(client);
    const { runtime, opened } = fakeRuntime();
    const result = await call(await connect(owner.id, runtime), "https://evil.example/");
    expect(result.isError).toBe(true);
    expect(opened).toEqual([]);
  });

  it("verifies the live version of a public page, opening its public address", async () => {
    client = await makeTestDb(dialect);
    const { publish, viewer, audit, connect } = await setup(client);
    const page = await publish("demo", "public_link");
    const { runtime, opened } = fakeRuntime({
      title: "Demo",
      steps: [
        { console: "boom" },
        { request: "https://demo.canvases.example.com/data.json?x=1", status: 404 },
        { request: "https://cdn.jsdelivr.net/gh/a/b.js" },
      ],
    });
    // A person who only views the page may verify it.
    const result: Result = await call(await connect(viewer.id, runtime), page.id);
    expect(result.isError).toBeFalsy();
    expect(opened).toEqual(["https://demo.canvases.example.com/"]);
    const out = result.structuredContent;
    expect(verifyToolOutputSchema.safeParse(out).success).toBe(true);
    expect(JSON.parse(text(result))).toEqual(out);
    expect(out).toMatchObject({
      canvasId: page.id,
      version: 1,
      url: "https://demo.canvases.example.com/",
      status: "errors",
      httpStatus: 200,
      title: "Demo",
      consoleErrors: [{ kind: "console", text: "boom" }],
      failedRequests: [
        { url: "https://demo.canvases.example.com/data.json", method: "GET", status: 404 },
      ],
      blocked: [{ host: "cdn.jsdelivr.net", reason: "other_host", count: 1 }],
    });
    const image = result.content[1];
    expect(image).toMatchObject({ type: "image", mimeType: "image/jpeg" });
    expect(Buffer.from(image.data, "base64").length).toBe(out.screenshot.bytes);
    expect(out.screenshot.bytes).toBeLessThanOrEqual(runtime.limits.maxScreenshotBytes);
    await audit.flush();
    const rows = (await auditRepository(client).recent()).filter(
      (row) => row.action === "canvas_verify",
    );
    expect(rows).toEqual([
      expect.objectContaining({
        actorId: viewer.id,
        targetType: "canvas",
        targetId: page.id,
        meta: expect.objectContaining({ status: "errors" }),
      }),
    ]);
  });

  it("returns no image block when the capture stayed too big", async () => {
    client = await makeTestDb(dialect);
    const { publish, owner, connect } = await setup(client);
    const page = await publish("big", "public_link");
    const huge = new Uint8Array(4096);
    const { runtime } = fakeRuntime(
      { screenshots: [huge, huge] },
      { CANVAS_DROP_VERIFY_MAX_SCREENSHOT_BYTES: "2048" },
    );
    const result: Result = await call(await connect(owner.id, runtime), page.id);
    expect(result.content).toHaveLength(1);
    expect(result.structuredContent).toMatchObject({
      screenshot: null,
      screenshotError: "SCREENSHOT_TOO_LARGE",
    });
  });

  it("CANVAS_NOT_FOUND: an unknown page, and a page the caller cannot view, read alike", async () => {
    client = await makeTestDb(dialect);
    const { publish, stranger, connect } = await setup(client);
    const page = await publish("secret", "private");
    const { runtime, opened } = fakeRuntime();
    const mcp = await connect(stranger.id, runtime);
    for (const id of ["0190b5d4-0000-7000-8000-000000000000", page.id]) {
      const result = await call(mcp, id);
      expect(result.isError).toBe(true);
      expect(text(result)).toMatch(/^CANVAS_NOT_FOUND:/);
    }
    expect(opened).toEqual([]);
  });

  it("NOT_PUBLISHED: a page with no live version", async () => {
    client = await makeTestDb(dialect);
    const { canvases, owner, connect } = await setup(client);
    const draft = await canvases.create({ ownerId: owner.id, slug: "draft", apiKeyHash: "h-d" });
    await canvases.setAccess(draft.id, "public_link");
    const result = await call(await connect(owner.id, fakeRuntime().runtime), draft.id);
    expect(text(result)).toMatch(/^NOT_PUBLISHED:/);
  });

  it("ARCHIVED for someone who could view it, CANVAS_NOT_FOUND for anyone else", async () => {
    client = await makeTestDb(dialect);
    const { canvases, publish, owner, stranger, connect } = await setup(client);
    const page = await publish("old", "private");
    await canvases.setStatus(page.id, "archived");
    const { runtime } = fakeRuntime();
    expect(text(await call(await connect(owner.id, runtime), page.id))).toMatch(/^ARCHIVED:/);
    expect(text(await call(await connect(stranger.id, runtime), page.id))).toMatch(
      /^CANVAS_NOT_FOUND:/,
    );
  });

  it("PRIVATE_NEEDS_EMBED: a page the caller sees but a visitor does not (before T2)", async () => {
    client = await makeTestDb(dialect);
    const { canvases, publish, owner, connect } = await setup(client);
    const { runtime, opened } = fakeRuntime();
    const mcp = await connect(owner.id, runtime);
    const restricted = await publish("mine", "private");
    const org = await publish("org", "whole_org");
    const locked = await publish("locked", "public_link");
    await canvases.setPassword(locked.id, "argon2-hash-placeholder");
    for (const page of [restricted, org, locked]) {
      expect(text(await call(mcp, page.id))).toMatch(/^PRIVATE_NEEDS_EMBED:/);
    }
    expect(opened).toEqual([]);
  });

  it("VERIFY_BUSY: a second verification while one runs", async () => {
    client = await makeTestDb(dialect);
    const { publish, owner, connect } = await setup(client);
    const page = await publish("busy", "public_link");
    const { runtime, opened } = fakeRuntime();
    const hold = runtime.acquire();
    const result = await call(await connect(owner.id, runtime), page.id);
    expect(text(result)).toMatch(/^VERIFY_BUSY:/);
    expect(opened).toEqual([]);
    hold?.();
    expect((await call(await connect(owner.id, runtime), page.id)).isError).toBeFalsy();
  });

  it("releases its slot even when the browser cannot start, with a named error", async () => {
    client = await makeTestDb(dialect);
    const { publish, owner, connect } = await setup(client);
    const page = await publish("nochrome", "public_link");
    const runtime = createVerifyRuntime({
      baseUrl: config.baseUrl,
      verify: parseVerifyConfig({ CANVAS_DROP_VERIFY: "on" }),
      launch: () => Promise.reject(new Error("no chromium")),
    });
    const mcp = await connect(owner.id, runtime);
    expect(text(await call(mcp, page.id))).toMatch(/^VERIFY_UNAVAILABLE:/);
    expect(runtime.acquire()).toBeTypeOf("function");
  });

  it("never lets an entry address nor a cdl1 token out, errors included", async () => {
    client = await makeTestDb(dialect);
    const { publish, owner, connect } = await setup(client);
    const page = await publish("leaky", "public_link");
    const leak =
      "https://leaky.canvases.example.com/.well-known/canvas-drop/embed?t=cdl1.payload.sig";
    const { runtime } = fakeRuntime({
      title: leak,
      steps: [{ console: leak }, { pageError: leak }, { request: leak, status: 500 }],
    });
    const mcp = await connect(owner.id, runtime);
    const outputs = [
      await call(mcp, page.id),
      await call(mcp, "0190b5d4-0000-7000-8000-000000000000"),
      await call(mcp, leak),
    ];
    for (const output of outputs) {
      const all = JSON.stringify(output);
      expect(all).not.toContain("cdl1");
      expect(all).not.toContain("/.well-known/canvas-drop/embed");
    }
  });
});

describe("verify_canvas — registration in the real MCP server", () => {
  let client: DbClient;
  afterEach(async () => {
    installVerifyRuntime(undefined);
    await client?.close();
  });

  const toolNames = async (): Promise<string[]> => {
    client = await makeTestDb("sqlite");
    const h = makeHarness(client);
    const owner = await h.repos.users.upsert({
      providerSub: "owner",
      email: OWNER,
      name: "owner",
      isAdmin: false,
    });
    const mcp = await connectMcp(h, { userId: owner.id });
    return (await mcp.listTools()).tools.map((t) => t.name);
  };

  it("off: the tool list equals the role table, without verify_canvas", async () => {
    installVerifyRuntime(undefined);
    const names = await toolNames();
    expect(names).not.toContain(VERIFY_TOOL_NAME);
    expect(names.sort()).toEqual(Object.keys(TOOL_MIN_ROLE).sort());
  });

  it("on: the tool list is the role table plus verify_canvas", async () => {
    installVerifyRuntime(fakeRuntime().runtime);
    const names = await toolNames();
    expect(names.sort()).toEqual([...Object.keys(TOOL_MIN_ROLE), VERIFY_TOOL_NAME].sort());
  });
});
