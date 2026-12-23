import { runInNewContext } from "node:vm";
import { loadConfig } from "@canvas-drop/shared";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterEach, describe, expect, it } from "vitest";
import type { DbClient } from "../db/factory.js";
import { auditRepository } from "../db/repositories/audit.js";
import { DIALECTS, makeTestDb } from "../db/testing.js";
import { verifyEmbedToken } from "../embed/token.js";
import {
  connectMcp,
  type Harness,
  makeHarness,
  scenarioConfig,
} from "../integration/scenario-harness.js";
import {
  EMBED_RESOURCE_TEMPLATE,
  PAGE_APP_URI,
  pageAppHtml,
  pageAppMeta,
  pageAppScript,
} from "./page-app.js";
import { tool } from "./tool-descriptors.js";

// Fork (snotra): the page app. A host (LibreChat) shows the result of a tool that publishes
// or reads a page in the `ui://` shell; the shell reads `canvas-embed://{slug}` through the
// host bridge and frames the single-use entry link. Generated test key only.

const EMBED_ENV = {
  CANVAS_DROP_EMBED_SECRET: "embed-test-secret-0123456789abcdef-0123",
  CANVAS_DROP_EMBED_FRAME_ANCESTORS:
    "https://canvas-drop-sandbox.chat.example.dev https://chat.example.dev",
};
const SUBDOMAIN_ENV = {
  CANVAS_DROP_URL_MODE: "subdomain",
  CANVAS_DROP_BASE_URL: "https://canvases.example.com",
};
const PAGE_HOST = "page.canvases.example.com";
const PAGE_TOOLS = [
  "deploy_canvas",
  "finalize_deploy",
  "publish_changes",
  "publish_draft",
] as const;

async function* folder(files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    yield { path, bytes: new TextEncoder().encode(content) };
  }
}

async function setup(client: DbClient, extraEnv: Record<string, string> = EMBED_ENV) {
  const h: Harness = makeHarness(client, {
    config: scenarioConfig({ ...SUBDOMAIN_ENV, ...extraEnv }),
  });
  const { users, canvases } = h.repos;
  const mk = (who: string) =>
    users.upsert({ providerSub: who, email: `${who}@example.com`, name: who, isAdmin: false });
  const owner = await mk("owner");
  const viewer = await mk("viewer");
  const stranger = await mk("stranger");
  const page = await canvases.create({ ownerId: owner.id, slug: "page", apiKeyHash: "h-page" });
  await h.engine.deploy(page, "api", folder({ "index.html": "<h1>hi</h1>" }), owner.id);
  await canvases.setAccess(page.id, "private");
  await canvases.addAllowlistEntry({
    canvasId: page.id,
    principalKind: "member",
    userId: viewer.id,
    role: "viewer",
  });
  await canvases.create({ ownerId: owner.id, slug: "draft-only", apiKeyHash: "h-draft" });
  const connect = (userId: string) => connectMcp(h, { userId });
  return { h, page, owner, viewer, stranger, connect };
}

const readEmbed = (mcp: Client, slug: string) =>
  mcp.readResource({ uri: `canvas-embed://${slug}` });

describe("page app descriptors (fork snotra)", () => {
  it("attaches the shell to every tool that publishes a page", () => {
    for (const name of PAGE_TOOLS) {
      const [, descriptor] = tool(name);
      expect(descriptor._meta, name).toEqual({ ui: { resourceUri: PAGE_APP_URI } });
    }
  });

  it("gives get_canvas the shell: reading a page of one's own or shared with one opens the pane", () => {
    // Decision of 23/12 (revised 14:47): the host opens the App on its own for these pages only,
    // from the pageAccess of the result.
    const [, descriptor] = tool("get_canvas");
    expect(descriptor._meta).toEqual({ ui: { resourceUri: PAGE_APP_URI } });
  });

  it("derives frameDomains from the page host setting, never a fixed host", () => {
    const sub = loadConfig({ CANVAS_DROP_AUTH_MODE: "dev", ...SUBDOMAIN_ENV });
    expect(pageAppMeta(sub)).toEqual({
      ui: {
        csp: { frameDomains: ["https://*.canvases.example.com"] },
        preferredDisplayMode: "fullscreen",
      },
    });
    const path = loadConfig({
      CANVAS_DROP_AUTH_MODE: "dev",
      CANVAS_DROP_BASE_URL: "http://localhost:8787",
    });
    expect(pageAppMeta(path).ui.csp.frameDomains).toEqual(["http://localhost:8787"]);
  });

  it("inlines the shell script in the shell page, with no outside script", () => {
    const html = pageAppHtml();
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain(pageAppScript);
    expect(html).not.toMatch(/<script[^>]+src=/i);
  });
});

describe.each(DIALECTS)("page app resources (fork snotra) [%s]", (dialect) => {
  let client: DbClient;
  afterEach(async () => {
    await client?.close();
  });

  it("lists the shell with its mime type and _meta.ui, and serves the same _meta on read", async () => {
    client = await makeTestDb(dialect);
    const { h, owner, connect } = await setup(client);
    const mcp = await connect(owner.id);
    const meta = pageAppMeta(h.config);
    const { resources } = await mcp.listResources();
    const listed = resources.find((r) => r.uri === PAGE_APP_URI);
    expect(listed).toMatchObject({ mimeType: "text/html;profile=mcp-app", _meta: meta });
    const read = await mcp.readResource({ uri: PAGE_APP_URI });
    expect(read.contents).toEqual([
      {
        uri: PAGE_APP_URI,
        mimeType: "text/html;profile=mcp-app",
        text: pageAppHtml(),
        _meta: meta,
      },
    ]);
  });

  it("offers canvas-embed://{slug} as a template, never as a listed resource", async () => {
    client = await makeTestDb(dialect);
    const { owner, connect } = await setup(client);
    const mcp = await connect(owner.id);
    const { resourceTemplates } = await mcp.listResourceTemplates();
    expect(resourceTemplates.map((t) => t.uriTemplate)).toContain(EMBED_RESOURCE_TEMPLATE);
    expect(resourceTemplates.find((t) => t.uriTemplate === EMBED_RESOURCE_TEMPLATE)).toMatchObject({
      mimeType: "text/plain",
    });
    const { resources } = await mcp.listResources();
    expect(resources.some((r) => r.uri.startsWith("canvas-embed:"))).toBe(false);
  });

  it("reads a fresh single-use entry link for the caller on every read", async () => {
    client = await makeTestDb(dialect);
    const { h, page, owner, connect } = await setup(client);
    const mcp = await connect(owner.id);
    const first = await readEmbed(mcp, "page");
    const second = await readEmbed(mcp, "page");
    expect(first.contents).toHaveLength(1);
    const content = first.contents[0] as { uri: string; mimeType: string; text: string };
    expect(content.uri).toBe("canvas-embed://page");
    expect(content.mimeType).toBe("text/plain");
    const url = new URL(content.text);
    expect(`${url.origin}${url.pathname}`).toBe(
      `https://${PAGE_HOST}/.well-known/canvas-drop/embed`,
    );
    const claims = verifyEmbedToken(
      "link",
      EMBED_ENV.CANVAS_DROP_EMBED_SECRET,
      url.searchParams.get("t"),
    );
    expect(claims).toMatchObject({ canvasId: page.id, userId: owner.id });
    expect((second.contents[0] as { text: string }).text).not.toBe(content.text);

    await h.audit.flush();
    const rows = await auditRepository(client).recent();
    expect(rows.filter((r) => r.action === "embed_link_create")).toHaveLength(2);
  });

  it("serves a person who can only view the page", async () => {
    client = await makeTestDb(dialect);
    const { viewer, connect } = await setup(client);
    const read = await readEmbed(await connect(viewer.id), "page");
    expect((read.contents[0] as { text: string }).text).toMatch(/^https:\/\/page\./);
  });

  it("refuses alike a page the caller cannot open and an unknown slug", async () => {
    client = await makeTestDb(dialect);
    const { stranger, connect } = await setup(client);
    const mcp = await connect(stranger.id);
    await expect(readEmbed(mcp, "page")).rejects.toThrow(/canvas not found/);
    await expect(readEmbed(mcp, "nope")).rejects.toThrow(/canvas not found/);
  });

  it("refuses a page with no live version", async () => {
    client = await makeTestDb(dialect);
    const { owner, connect } = await setup(client);
    await expect(readEmbed(await connect(owner.id), "draft-only")).rejects.toThrow(/NOT_PUBLISHED/);
  });

  it("refuses while the integration is off", async () => {
    client = await makeTestDb(dialect);
    const { owner, connect } = await setup(client, {});
    await expect(readEmbed(await connect(owner.id), "page")).rejects.toThrow(/EMBED_DISABLED/);
  });

  it("the read link opens the page once through the entry route, then is refused", async () => {
    client = await makeTestDb(dialect);
    const { h, owner, connect } = await setup(client);
    const link = (await readEmbed(await connect(owner.id), "page")).contents[0] as {
      text: string;
    };
    const enter = () =>
      h.app.request(link.text, {
        headers: { host: PAGE_HOST, accept: "text/html", "sec-fetch-dest": "iframe" },
      });
    const first = await enter();
    expect(first.status).toBe(303);
    expect(first.headers.get("location")).toBe("/");
    const cookie = first.headers.getSetCookie()[0] ?? "";
    expect(cookie).toMatch(/^__Secure-cd_embed_/);
    expect(cookie).toMatch(/; SameSite=None/);
    expect(cookie).toMatch(/; Partitioned/);
    expect(cookie).toMatch(/; Secure/);
    expect((await enter()).status).toBe(401);
  });

  it("deploy_canvas carries slug and url in structuredContent", async () => {
    client = await makeTestDb(dialect);
    const { page, owner, connect } = await setup(client);
    const res = await (await connect(owner.id)).callTool({
      name: "deploy_canvas",
      arguments: { id: page.id, files: [{ path: "index.html", content: "<h1>v2</h1>" }] },
    });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent).toMatchObject({
      slug: "page",
      url: `https://${PAGE_HOST}/`,
      outcome: "published",
    });
    // The JSON text stays identical to structuredContent, as for every canvas-drop tool.
    expect(JSON.parse((res.content as { text: string }[])[0]?.text ?? "")).toEqual(
      res.structuredContent,
    );
  });

  it("publish_changes and publish_draft carry slug and url too", async () => {
    client = await makeTestDb(dialect);
    const { page, owner, connect } = await setup(client);
    const mcp = await connect(owner.id);
    const read = await mcp.callTool({ name: "get_canvas", arguments: { id: page.id } });
    const text = (read.content as { text: string }[])[0]?.text ?? "";
    const token = (JSON.parse(text) as { publicationToken: string }).publicationToken;
    const changed = await mcp.callTool({
      name: "publish_changes",
      arguments: {
        id: page.id,
        expectedPublicationToken: token,
        files: [{ path: "about.html", content: "<p>about</p>" }],
      },
    });
    expect(changed.isError).toBeFalsy();
    expect(changed.structuredContent).toMatchObject({
      slug: "page",
      url: `https://${PAGE_HOST}/`,
      pageAccess: "owner",
    });
    const drafted = await mcp.callTool({ name: "publish_draft", arguments: { id: page.id } });
    expect(drafted.isError).toBeFalsy();
    expect(drafted.structuredContent).toMatchObject({
      slug: "page",
      url: `https://${PAGE_HOST}/`,
    });
  });

  it("a client that lists the tools first accepts every page result against its output schema", async () => {
    client = await makeTestDb(dialect);
    const { page, owner, connect } = await setup(client);
    const mcp = await connect(owner.id);
    // Listing caches each outputSchema in the SDK client: callTool then validates
    // structuredContent against it and throws on a field the schema does not name.
    await mcp.listTools();
    const deployed = await mcp.callTool({
      name: "deploy_canvas",
      arguments: { id: page.id, files: [{ path: "index.html", content: "<h1>v2</h1>" }] },
    });
    expect(deployed.structuredContent).toMatchObject({ pageAccess: "owner" });
    const read = await mcp.callTool({ name: "get_canvas", arguments: { id: page.id } });
    expect(read.structuredContent).toMatchObject({ pageAccess: "owner" });
    const token = (read.structuredContent as { publicationToken: string }).publicationToken;
    const changed = await mcp.callTool({
      name: "publish_changes",
      arguments: {
        id: page.id,
        expectedPublicationToken: token,
        files: [{ path: "about.html", content: "<p>about</p>" }],
      },
    });
    expect(changed.isError).toBeFalsy();
    expect(changed.structuredContent).toMatchObject({ pageAccess: "owner" });
    const drafted = await mcp.callTool({ name: "publish_draft", arguments: { id: page.id } });
    expect(drafted.structuredContent).toMatchObject({ pageAccess: "owner" });
  });

  it("get_canvas says whose page it shows: owner, or shared for a page shared with the caller", async () => {
    client = await makeTestDb(dialect);
    const { h, page, owner, stranger, connect } = await setup(client);
    const editor = await h.repos.users.upsert({
      providerSub: "editor",
      email: "editor@example.com",
      name: "editor",
      isAdmin: false,
    });
    await h.repos.canvases.addAllowlistEntry({
      canvasId: page.id,
      principalKind: "member",
      userId: editor.id,
      role: "editor",
    });
    for (const view of ["full", "brief"] as const) {
      const mine = await (await connect(owner.id)).callTool({
        name: "get_canvas",
        arguments: { id: page.id, view },
      });
      expect(mine.structuredContent, view).toMatchObject({
        slug: "page",
        url: `https://${PAGE_HOST}/`,
        pageAccess: "owner",
      });
      const shared = await (await connect(editor.id)).callTool({
        name: "get_canvas",
        arguments: { id: page.id, view },
      });
      expect(shared.structuredContent, view).toMatchObject({ slug: "page", pageAccess: "shared" });
    }
    // A page the caller has no role on stays unknown to get_canvas: no App, no page.
    const foreign = await (await connect(stranger.id)).callTool({
      name: "get_canvas",
      arguments: { id: page.id },
    });
    expect(foreign.isError).toBe(true);
    expect(foreign.structuredContent).toBeUndefined();
  });

  it("get_canvas of a page with no live version says so in structuredContent, for the shell", async () => {
    client = await makeTestDb(dialect);
    const { h, owner, connect } = await setup(client);
    const draft = await h.repos.canvases.findBySlug("draft-only");
    const mcp = await connect(owner.id);
    await mcp.listTools();
    for (const view of ["full", "brief"] as const) {
      const read = await mcp.callTool({ name: "get_canvas", arguments: { id: draft?.id, view } });
      expect(read.isError, view).toBeFalsy();
      expect(read.structuredContent, view).toMatchObject({
        slug: "draft-only",
        currentVersion: null,
      });
    }
  });

  it("finalize_deploy carries slug and url too", async () => {
    client = await makeTestDb(dialect);
    const { page, owner, connect } = await setup(client);
    const mcp = await connect(owner.id);
    const content = "<h1>staged</h1>";
    const bytes = new TextEncoder().encode(content);
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    const hex = Buffer.from(hash).toString("hex");
    const begun = await mcp.callTool({
      name: "begin_deploy",
      arguments: { id: page.id, manifest: [{ path: "index.html", hash: hex, size: bytes.length }] },
    });
    const { uploadId } = JSON.parse((begun.content as { text: string }[])[0]?.text ?? "{}");
    await mcp.callTool({
      name: "add_files",
      arguments: { id: page.id, uploadId, files: [{ path: "index.html", content }] },
    });
    const done = await mcp.callTool({
      name: "finalize_deploy",
      arguments: { id: page.id, uploadId },
    });
    expect(done.isError).toBeFalsy();
    expect(done.structuredContent).toMatchObject({ slug: "page", url: `https://${PAGE_HOST}/` });
  });
});

// The shell runs in the host's sandboxed frame. Here its script runs against a minimal fake
// window: `parent.postMessage` collects what it sends, `deliver` plays what the host sends.
type Sent = { jsonrpc: string; id?: number; method?: string; params?: unknown };
function runShell() {
  const sent: Sent[] = [];
  const parent = { postMessage: (message: Sent) => sent.push(message) };
  const listeners: ((event: { source: unknown; data: unknown }) => void)[] = [];
  const status = { textContent: "", hidden: false };
  const frames: { src: string; title: string; remove(): void }[] = [];
  const body = {
    append(node: { src: string; title: string; remove(): void }) {
      frames.push(node);
    },
  };
  const document = {
    getElementById: (id: string) => (id === "status" ? status : null),
    createElement: (tag: string) => {
      if (tag !== "iframe") throw new Error(`unexpected element ${tag}`);
      const node = {
        src: "",
        title: "",
        remove() {
          frames.splice(frames.indexOf(node), 1);
        },
      };
      return node;
    },
    body,
  };
  const window = {
    parent,
    addEventListener: (type: string, listener: (typeof listeners)[number]) => {
      if (type === "message") listeners.push(listener);
    },
  };
  runInNewContext(pageAppScript, { window, document, URL });
  const deliver = async (data: unknown, source: unknown = parent) => {
    for (const listener of listeners) listener({ source, data });
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const last = (method: string) => sent.filter((m) => m.method === method).at(-1);
  return { sent, status, frames, deliver, last, parent };
}

async function initialized() {
  const shell = runShell();
  const init = shell.last("ui/initialize");
  await shell.deliver({ jsonrpc: "2.0", id: init?.id, result: { protocolVersion: "2026-01-26" } });
  return shell;
}

const toolResult = (structuredContent: unknown) => ({
  jsonrpc: "2.0",
  method: "ui/notifications/tool-result",
  params: { content: [{ type: "text", text: "{}" }], structuredContent },
});

describe("page app shell (fork snotra)", () => {
  it("opens with ui/initialize, then announces initialized and its size", async () => {
    const shell = runShell();
    expect(shell.sent[0]).toMatchObject({
      jsonrpc: "2.0",
      method: "ui/initialize",
      params: {
        protocolVersion: "2026-01-26",
        appInfo: { name: "canvas-drop-page" },
        appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] },
      },
    });
    expect(shell.last("ui/notifications/initialized")).toBeUndefined();
    await shell.deliver({ jsonrpc: "2.0", id: shell.sent[0]?.id, result: {} });
    expect(shell.last("ui/notifications/initialized")).toBeDefined();
    expect(shell.last("ui/notifications/size-changed")?.params).toMatchObject({
      height: expect.any(Number),
    });
  });

  it("reads canvas-embed://{slug} from a tool result and frames the link", async () => {
    const shell = await initialized();
    await shell.deliver(toolResult({ slug: "page", url: "https://page.example.com/" }));
    const read = shell.last("resources/read");
    expect(read?.params).toEqual({ uri: "canvas-embed://page" });
    const link = "https://page.example.com/.well-known/canvas-drop/embed?t=cdl1.a.b";
    await shell.deliver({
      jsonrpc: "2.0",
      id: read?.id,
      result: { contents: [{ uri: "canvas-embed://page", mimeType: "text/plain", text: link }] },
    });
    expect(shell.frames.map((f) => f.src)).toEqual([link]);
    expect(shell.status.hidden).toBe(true);
  });

  it("says in words why a page cannot be shown", async () => {
    const cases: [string, RegExp][] = [
      ["MCP error -32602: NOT_PUBLISHED: this canvas has no live version", /not published/i],
      ["MCP error -32602: canvas not found", /cannot open this page/i],
      ["MCP error -32602: EMBED_DISABLED: embedding is not configured", /does not allow/i],
    ];
    for (const [message, said] of cases) {
      const shell = await initialized();
      await shell.deliver(toolResult({ slug: "page" }));
      const read = shell.last("resources/read");
      await shell.deliver({ jsonrpc: "2.0", id: read?.id, error: { code: -32602, message } });
      expect(shell.status.textContent).toMatch(said);
      expect(shell.status.hidden).toBe(false);
      expect(shell.frames).toHaveLength(0);
    }
  });

  it("says a page with no live version is not published yet, and reads nothing", async () => {
    // B1 (QA 23/12): LibreChat answers the refused read with a bare 500 and drops the
    // refusal text, so the shell must know a draft from the tool result itself.
    const shell = await initialized();
    await shell.deliver(toolResult({ slug: "page", currentVersion: null }));
    expect(shell.last("resources/read")).toBeUndefined();
    expect(shell.status.textContent).toMatch(/not published/i);
    expect(shell.status.hidden).toBe(false);
    expect(shell.frames).toHaveLength(0);
  });

  it("keeps the draft message when an earlier read answers late", async () => {
    const shell = await initialized();
    await shell.deliver(toolResult({ slug: "page", url: "https://page.example.com/" }));
    const read = shell.last("resources/read");
    await shell.deliver(toolResult({ slug: "draft-only", currentVersion: null }));
    await shell.deliver({
      jsonrpc: "2.0",
      id: read?.id,
      result: {
        contents: [{ text: "https://page.example.com/.well-known/canvas-drop/embed?t=x" }],
      },
    });
    expect(shell.frames).toHaveLength(0);
    expect(shell.status.textContent).toMatch(/not published/i);
  });

  it("shows the tool's own error and reads nothing when the tool failed", async () => {
    const shell = await initialized();
    await shell.deliver({
      jsonrpc: "2.0",
      method: "ui/notifications/tool-result",
      params: { isError: true, content: [{ type: "text", text: "canvas not found" }] },
    });
    expect(shell.last("resources/read")).toBeUndefined();
    expect(shell.status.textContent).toMatch(/canvas not found/);
  });

  it("reads nothing for a result without a valid slug, and never a link that is not http(s)", async () => {
    const shell = await initialized();
    await shell.deliver(toolResult({ slug: "../x" }));
    expect(shell.last("resources/read")).toBeUndefined();
    await shell.deliver(toolResult({ slug: "page" }));
    const read = shell.last("resources/read");
    await shell.deliver({
      jsonrpc: "2.0",
      id: read?.id,
      result: { contents: [{ text: "javascript:alert(1)" }] },
    });
    expect(shell.frames).toHaveLength(0);
  });

  it("ignores messages from any window but its host", async () => {
    const shell = await initialized();
    await shell.deliver(toolResult({ slug: "page" }), {});
    expect(shell.last("resources/read")).toBeUndefined();
  });

  it("answers the host's ping and teardown", async () => {
    const shell = await initialized();
    await shell.deliver({ jsonrpc: "2.0", id: 41, method: "ping" });
    await shell.deliver({ jsonrpc: "2.0", id: 42, method: "ui/resource-teardown", params: {} });
    expect(shell.sent).toEqual(
      expect.arrayContaining([
        { jsonrpc: "2.0", id: 41, result: {} },
        { jsonrpc: "2.0", id: 42, result: {} },
      ]),
    );
  });
});
