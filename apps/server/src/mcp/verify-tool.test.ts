import { loadConfig } from "@canvas-drop/shared";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import { canvasUrl } from "../canvas/url.js";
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
import { createVerifyRuntime, installVerifyRuntime } from "../verify/runtime.js";
import { VERIFY_SCHEMA_MAX_FILL_CHARS, VERIFY_SCHEMA_MAX_STEPS } from "../verify/steps.js";
import { fakeVerifyRuntime, type Scene } from "../verify/testing.js";
import { checkToolInventory, TOOL_MIN_ROLE } from "./tool-roles.js";
import { VERIFY_TOOL_NAME, verifyToolOutputSchema } from "./verify-tool.js";

// Fork (snotra) VC1: `verify_canvas`, public pages, through the real MCP server and its
// shared role gate. The browser is a scripted fake; the real one is proven in
// `verify/run.integration.test.ts`.

const EMBED_ENV = {
  CANVAS_DROP_EMBED_SECRET: "embed-test-secret-0123456789abcdef-0123",
  CANVAS_DROP_EMBED_FRAME_ANCESTORS: "https://chat.example.com",
};

async function* folder(files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    yield { path, bytes: new TextEncoder().encode(content) };
  }
}

async function setup(client: DbClient, extraEnv: Record<string, string> = {}) {
  // The fake verifier's base URL: pages live on its subdomains.
  const h: Harness = makeHarness(client, {
    config: scenarioConfig({
      CANVAS_DROP_URL_MODE: "subdomain",
      CANVAS_DROP_BASE_URL: "https://canvases.example.com",
      ...extraEnv,
    }),
  });
  const { users, canvases } = h.repos;
  const mk = async (who: string) => {
    const user = await users.upsert({
      providerSub: who,
      email: `${who}@example.com`,
      name: who,
      isAdmin: false,
    });
    await users.setPublishPublic(user.id, true);
    return user;
  };
  const owner = await mk("owner");
  const editor = await mk("editor");
  const viewer = await mk("viewer");
  const stranger = await mk("stranger");
  const publish = async (slug: string, access: "public_link" | "private" | "whole_org") => {
    const page = await canvases.create({ ownerId: owner.id, slug, apiKeyHash: `h-${slug}` });
    await h.engine.deploy(page, "api", folder({ "index.html": "<h1>hi</h1>" }), owner.id);
    await canvases.addAllowlistEntry({
      canvasId: page.id,
      principalKind: "member",
      userId: editor.id,
      role: "editor",
    });
    await canvases.addAllowlistEntry({
      canvasId: page.id,
      principalKind: "member",
      userId: viewer.id,
    });
    return canvases.setAccess(page.id, access);
  };
  const connect = (userId: string) => connectMcp(h, { userId });
  return { h, canvases, users, publish, owner, editor, viewer, stranger, connect };
}

// biome-ignore lint/suspicious/noExplicitAny: MCP tool results are loosely typed here.
type Result = any;
const text = (result: Result): string => result.content[0].text;
const call = (mcp: Client, id: string): Promise<Result> =>
  mcp.callTool({ name: VERIFY_TOOL_NAME, arguments: { id } });

/** Install a scripted verifier for one test; `afterEach` removes it. */
function installFake(scene: Scene = {}, env: Record<string, string> = {}) {
  const runtime = fakeVerifyRuntime(scene, env);
  installVerifyRuntime(runtime);
  return runtime;
}

describe.each(DIALECTS)("verify_canvas (fork VC1) [%s]", (dialect) => {
  let client: DbClient;
  afterEach(async () => {
    installVerifyRuntime(undefined);
    await client?.close();
  });

  it("is declared read-only, takes an id only, and needs the editor role", async () => {
    client = await makeTestDb(dialect);
    installFake();
    const { owner, connect } = await setup(client);
    const { tools } = await (await connect(owner.id)).listTools();
    const tool = tools.find((t) => t.name === VERIFY_TOOL_NAME);
    expect(tool?.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    // V2: an id, and optional gestures; never an address nor a selector.
    expect(Object.keys(tool?.inputSchema.properties ?? {})).toEqual(["id", "steps"]);
    expect(tool?.inputSchema.required).toEqual(["id"]);
    expect(tool?.description).not.toMatch(/public pages only/i);
    expect(tool?.description).toMatch(/steps/);
    // V2 review m7: what a fill types may leave through the page.
    expect(tool?.description).toMatch(/Never fill in a secret/);
    expect(tool?.description).toMatch(/untrusted/i);
    expect(tool?.description).toMatch(/blocked/);
    expect(TOOL_MIN_ROLE[VERIFY_TOOL_NAME]).toBe("editor");
  });

  it("refuses an address in place of an id", async () => {
    client = await makeTestDb(dialect);
    const runtime = installFake();
    const { owner, connect } = await setup(client);
    const result = await call(await connect(owner.id), "https://evil.example/");
    expect(result.isError).toBe(true);
    expect(runtime.opened).toEqual([]);
  });

  it("verifies the live version of a public page, opening the address canvasUrl gives", async () => {
    client = await makeTestDb(dialect);
    const runtime = installFake({
      title: "Demo",
      steps: [
        { console: "boom" },
        { request: "https://demo.canvases.example.com/data.json?x=1", status: 404 },
        { request: "https://cdn.jsdelivr.net/gh/a/b.js" },
      ],
    });
    const { h, publish, editor, connect } = await setup(client);
    const page = await publish("demo", "public_link");
    const expectedUrl = canvasUrl(h.config, "demo");
    const result: Result = await call(await connect(editor.id), page.id);
    expect(result.isError).toBeFalsy();
    expect(runtime.opened).toEqual([expectedUrl]);
    const out = result.structuredContent;
    expect(verifyToolOutputSchema.safeParse(out).success).toBe(true);
    expect(JSON.parse(text(result))).toEqual(out);
    expect(out).toMatchObject({
      canvasId: page.id,
      version: 1,
      url: expectedUrl,
      status: "errors",
      httpStatus: 200,
      loadError: null,
      title: "Demo",
      consoleErrors: [{ kind: "console", text: "boom" }],
      failedRequests: [
        { url: "https://demo.canvases.example.com/data.json", method: "GET", status: 404 },
      ],
      // No CDN listed (CANVAS_DROP_VERIFY_CDN_HOSTS empty): the CDN is another host.
      blocked: [{ host: "cdn.jsdelivr.net", reason: "other_host", count: 1 }],
      screenshotError: null,
    });
    const image = result.content[1];
    expect(image).toMatchObject({ type: "image", mimeType: "image/jpeg" });
    expect(Buffer.from(image.data, "base64").length).toBe(out.screenshot.bytes);
    expect(out.screenshot.bytes).toBeLessThanOrEqual(runtime.limits.maxScreenshotBytes);
    await h.audit.flush();
    const rows = (await auditRepository(client).recent()).filter(
      (row) => row.action === "canvas_verify",
    );
    expect(rows).toEqual([
      expect.objectContaining({
        actorId: editor.id,
        targetType: "canvas",
        targetId: page.id,
        meta: expect.objectContaining({ status: "errors" }),
      }),
    ]);
  });

  it("returns no image block when the capture stayed too big", async () => {
    client = await makeTestDb(dialect);
    const huge = new Uint8Array(4096);
    installFake({ screenshots: [huge, huge] }, { CANVAS_DROP_VERIFY_MAX_SCREENSHOT_BYTES: "2048" });
    const { publish, owner, connect } = await setup(client);
    const page = await publish("big", "public_link");
    const result: Result = await call(await connect(owner.id), page.id);
    expect(result.content).toHaveLength(1);
    expect(result.structuredContent).toMatchObject({
      screenshot: null,
      screenshotError: "SCREENSHOT_TOO_LARGE",
    });
  });

  it("canvas not found: an unknown page, a page without access, and a viewer only, alike", async () => {
    client = await makeTestDb(dialect);
    const runtime = installFake();
    const { publish, stranger, viewer, connect } = await setup(client);
    const page = await publish("secret", "public_link");
    for (const [who, id] of [
      [stranger.id, "0190b5d4-0000-7000-8000-000000000000"],
      [stranger.id, page.id],
      [viewer.id, page.id],
    ] as const) {
      const result = await call(await connect(who), id);
      expect(result.isError).toBe(true);
      expect(text(result)).toBe("canvas not found");
    }
    expect(runtime.opened).toEqual([]);
  });

  it("NOT_PUBLISHED: a page with no live version", async () => {
    client = await makeTestDb(dialect);
    installFake();
    const { canvases, owner, connect } = await setup(client);
    const draft = await canvases.create({ ownerId: owner.id, slug: "draft", apiKeyHash: "h-d" });
    await canvases.setAccess(draft.id, "public_link");
    expect(text(await call(await connect(owner.id), draft.id))).toMatch(/^NOT_PUBLISHED:/);
  });

  it("ARCHIVED for an editor, canvas not found for anyone else", async () => {
    client = await makeTestDb(dialect);
    installFake();
    const { canvases, publish, editor, stranger, connect } = await setup(client);
    const page = await publish("old", "public_link");
    await canvases.setStatus(page.id, "archived");
    expect(text(await call(await connect(editor.id), page.id))).toMatch(/^ARCHIVED:/);
    expect(text(await call(await connect(stranger.id), page.id))).toBe("canvas not found");
  });

  it("PRIVATE_NEEDS_EMBED with embedding off: restricted, organisation, password, expired share, public link off", async () => {
    client = await makeTestDb(dialect);
    const runtime = installFake();
    const { canvases, users, publish, owner, connect } = await setup(client);
    const mcp = await connect(owner.id);
    const restricted = await publish("mine", "private");
    const org = await publish("org", "whole_org");
    const locked = await publish("locked", "public_link");
    await canvases.setPassword(locked.id, "argon2-hash-placeholder");
    const expired = await publish("expired", "public_link");
    await canvases.updateSettings(expired.id, { sharedExpiresAt: Date.now() - 1000 });
    for (const page of [restricted, org, locked, expired]) {
      expect(text(await call(mcp, page.id))).toMatch(/^PRIVATE_NEEDS_EMBED:/);
    }
    // The owner may no longer publish public links: the link is out of service.
    const open = await publish("open", "public_link");
    await users.setPublishPublic(owner.id, false);
    expect(text(await call(mcp, open.id))).toMatch(/^PRIVATE_NEEDS_EMBED:/);
    expect(runtime.opened).toEqual([]);
  });

  it("VC2: with T2 embedding on, a non-public page is entered by a link made for the caller", async () => {
    client = await makeTestDb(dialect);
    const runtime = installFake({ title: "Mine" });
    const { h, canvases, publish, owner, editor, connect } = await setup(client, EMBED_ENV);
    const restricted = await publish("mine", "private");
    const locked = await publish("locked", "public_link");
    await canvases.setPassword(locked.id, "argon2-hash-placeholder");
    for (const [caller, page] of [
      [owner, restricted],
      [editor, locked],
    ] as const) {
      const result: Result = await call(await connect(caller.id), page.id);
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({ canvasId: page.id, status: "ok" });
      const entry = runtime.entered.at(-1) ?? "";
      const pageUrl = canvasUrl(h.config, page.slug);
      expect(runtime.opened.at(-1)).toBe(pageUrl);
      expect(entry.startsWith(`${pageUrl}.well-known/canvas-drop/embed?t=cdl1.`)).toBe(true);
      const claims = verifyEmbedToken(
        "link",
        EMBED_ENV.CANVAS_DROP_EMBED_SECRET,
        new URL(entry).searchParams.get("t") ?? undefined,
      );
      expect(claims).toMatchObject({ canvasId: page.id, userId: caller.id });
      const all = JSON.stringify(result);
      expect(all).not.toContain("cdl1");
      expect(all).not.toContain("/.well-known/canvas-drop/embed");
    }
    // A public page needs no entry link: no identity is carried.
    const open = await publish("open", "public_link");
    await call(await connect(owner.id), open.id);
    expect(runtime.entered).toHaveLength(2);
  });

  it("VERIFY_BUSY: a second verification while one runs", async () => {
    client = await makeTestDb(dialect);
    const runtime = installFake();
    const { publish, owner, connect } = await setup(client);
    const page = await publish("busy", "public_link");
    const hold = runtime.acquire();
    const mcp = await connect(owner.id);
    expect(text(await call(mcp, page.id))).toMatch(/^VERIFY_BUSY:/);
    expect(runtime.opened).toEqual([]);
    hold?.();
    expect((await call(mcp, page.id)).isError).toBeFalsy();
  });

  it("keeps its slot until the browser is really closed, after the answer", async () => {
    client = await makeTestDb(dialect);
    let finish = () => {};
    const closed = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const fake = fakeVerifyRuntime();
    const runtime = {
      ...fake,
      run: async (url: string) => ({ ...(await fake.run(url)), closed }),
    };
    installVerifyRuntime(runtime);
    const { publish, owner, connect } = await setup(client);
    const page = await publish("slow-close", "public_link");
    expect((await call(await connect(owner.id), page.id)).isError).toBeFalsy();
    expect(runtime.acquire()).toBeNull();
    finish();
    await closed;
    await new Promise((resolve) => setImmediate(resolve));
    expect(runtime.acquire()).toBeTypeOf("function");
  });

  it("releases its slot even when the browser cannot start, with a named error", async () => {
    client = await makeTestDb(dialect);
    const runtime = createVerifyRuntime({
      baseUrl: "https://canvases.example.com",
      verify: loadConfig({ CANVAS_DROP_VERIFY: "on" }).verify,
      launch: () => Promise.reject(new Error("no chromium")),
    });
    installVerifyRuntime(runtime);
    const { publish, owner, connect } = await setup(client);
    const page = await publish("nochrome", "public_link");
    expect(text(await call(await connect(owner.id), page.id))).toMatch(/^VERIFY_UNAVAILABLE:/);
    expect(runtime.acquire()).toBeTypeOf("function");
  });

  it("logs why the browser did not start, and answers only the generic error", async () => {
    client = await makeTestDb(dialect);
    const lines: Array<Record<string, unknown>> = [];
    const log = pino({ level: "info" }, { write: (s: string) => lines.push(JSON.parse(s)) });
    installVerifyRuntime(
      createVerifyRuntime({
        baseUrl: "https://canvases.example.com",
        verify: loadConfig({ CANVAS_DROP_VERIFY: "on" }).verify,
        launch: () =>
          Promise.reject(new Error("No usable sandbox! at /home/someone/.cache/chrome")),
      }),
    );
    const { h, publish, owner } = await setup(client);
    const page = await publish("nosandbox", "public_link");
    const answer = text(await call(await connectMcp(h, { userId: owner.id }, { log }), page.id));
    expect(answer).toBe("VERIFY_UNAVAILABLE: the verification browser could not start");
    const logged = lines.filter((line) => line.level === 50);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      canvasId: page.id,
      cause: { name: "Error", message: "No usable sandbox! at <path>" },
    });
    expect(JSON.stringify(lines)).not.toMatch(/someone|stack/);
  });

  it("never lets an entry address nor a cdl1 token out, errors and audit included", async () => {
    client = await makeTestDb(dialect);
    const leak =
      "https://leaky.canvases.example.com/.well-known/canvas-drop/embed?t=cdl1.payload.sig";
    installFake({
      title: leak,
      steps: [{ console: leak }, { pageError: leak }, { request: leak, status: 500 }],
    });
    const { h, publish, owner, connect } = await setup(client);
    const page = await publish("leaky", "public_link");
    const mcp = await connect(owner.id);
    const outputs = [
      await call(mcp, page.id),
      await call(mcp, "0190b5d4-0000-7000-8000-000000000000"),
      await call(mcp, leak),
    ];
    await h.audit.flush();
    const audit = (await auditRepository(client).recent()).filter(
      (row) => row.action === "canvas_verify",
    );
    expect(audit).toHaveLength(1);
    for (const output of [...outputs, audit]) {
      const all = JSON.stringify(output);
      expect(all).not.toContain("cdl1");
      expect(all).not.toContain("/.well-known/canvas-drop/embed");
    }
  });
});

describe.each(DIALECTS)("verify_canvas gestures (fork V2) [%s]", (dialect) => {
  let client: DbClient;
  afterEach(async () => {
    installVerifyRuntime(undefined);
    await client?.close();
  });

  const callWith = (mcp: Client, id: string, steps: unknown): Promise<Result> =>
    mcp.callTool({ name: VERIFY_TOOL_NAME, arguments: { id, steps } });

  it("hands the gestures to the browser and returns their results", async () => {
    client = await makeTestDb(dialect);
    const runtime = installFake({ targets: ["text:Démarrer"], reads: ["05:00"] });
    const { publish, owner, connect } = await setup(client);
    const page = await publish("timer", "public_link");
    const steps = [{ action: "click", target: { text: "Démarrer" } }, { action: "read" }];
    const result = await callWith(await connect(owner.id), page.id, steps);
    expect(result.isError).toBeFalsy();
    expect(runtime.gestures).toEqual([steps]);
    expect(result.structuredContent.steps).toEqual([
      { action: "click", status: "ok" },
      { action: "read", status: "ok", text: "05:00", untrusted: true },
    ]);
    expect(verifyToolOutputSchema.safeParse(result.structuredContent).success).toBe(true);
  });

  it("refuses, before opening the browser: a CSS selector, a key off the list, too many gestures, a wait too long, a fill too long", async () => {
    client = await makeTestDb(dialect);
    const runtime = installFake();
    const { publish, owner, connect } = await setup(client);
    const page = await publish("contract", "public_link");
    const mcp = await connect(owner.id);
    const limits = runtime.limits;
    // V2 review m5: each refusal says where it comes from, the schema or a cap.
    const bySchema = /Input validation error/;
    const refused: Array<[string, unknown, RegExp]> = [
      ["css selector as target", [{ action: "click", target: "#start" }], bySchema],
      ["css selector field", [{ action: "click", target: { selector: "#start" } }], bySchema],
      ["code", [{ action: "click", target: { text: "Go" }, script: "alert(1)" }], bySchema],
      ["key off the list", [{ action: "press", key: "Control+A" }], bySchema],
      ["unknown role", [{ action: "click", target: { role: "div", name: "Go" } }], bySchema],
      [
        "too many",
        Array.from({ length: limits.maxSteps + 1 }, () => ({ action: "read" })),
        /^STEPS_REFUSED: at most \d+ gestures/,
      ],
      [
        "wait too long",
        [{ action: "wait", ms: limits.maxWaitMs + 1 }],
        /^STEPS_REFUSED: a wait is at most/,
      ],
      [
        "fill too long",
        [{ action: "fill", target: { text: "Nom" }, value: "x".repeat(limits.maxFillChars + 1) }],
        /^STEPS_REFUSED: a fill value is at most/,
      ],
      // V2 review m4: the schema itself bounds the sizes, past any cap a variable may set.
      [
        "huge list",
        Array.from({ length: VERIFY_SCHEMA_MAX_STEPS + 1 }, () => ({ action: "read" })),
        bySchema,
      ],
      [
        "huge value",
        [
          {
            action: "fill",
            target: { text: "Nom" },
            value: "x".repeat(VERIFY_SCHEMA_MAX_FILL_CHARS + 1),
          },
        ],
        bySchema,
      ],
    ];
    for (const [why, steps, reason] of refused) {
      const result = await callWith(mcp, page.id, steps);
      expect(result.isError, why).toBe(true);
      expect(text(result), why).toMatch(reason);
    }
    expect(runtime.opened).toEqual([]);
  });

  it("without steps, the answer has no steps field, as before V2", async () => {
    client = await makeTestDb(dialect);
    installFake();
    const { publish, owner, connect } = await setup(client);
    const page = await publish("plain", "public_link");
    const result = await call(await connect(owner.id), page.id);
    expect(result.structuredContent.steps).toBeUndefined();
  });
});

describe("verify_canvas — registration in the real MCP server", () => {
  let client: DbClient;
  afterEach(async () => {
    installVerifyRuntime(undefined);
    await client?.close();
  });

  /** The listed tools, and the count `whoami` announces (a client compares the two). */
  const surface = async (): Promise<{ names: string[]; announced: number }> => {
    client = await makeTestDb("sqlite");
    const h = makeHarness(client);
    const owner = await h.repos.users.upsert({
      providerSub: "owner",
      email: "owner@example.com",
      name: "owner",
      isAdmin: false,
    });
    const mcp = await connectMcp(h, { userId: owner.id });
    const names = (await mcp.listTools()).tools.map((t) => t.name);
    const whoami: Result = await mcp.callTool({ name: "whoami", arguments: {} });
    return { names, announced: JSON.parse(text(whoami)).catalog.tools };
  };

  it("off: the inventory is the role table minus verify_canvas, and nothing else", async () => {
    installVerifyRuntime(undefined);
    const { names, announced } = await surface();
    expect(checkToolInventory(names)).toEqual({
      missingFromTable: [],
      missingFromServer: [VERIFY_TOOL_NAME],
    });
    expect(announced).toBe(names.length);
  });

  it("on: the inventory equals the role table", async () => {
    installFake();
    const { names, announced } = await surface();
    expect(checkToolInventory(names)).toEqual({ missingFromTable: [], missingFromServer: [] });
    expect(announced).toBe(names.length);
  });

  it("with T2 merged: create_embed_link and verify_canvas both listed, each with its role", async () => {
    installFake();
    const { names } = await surface();
    expect(names).toEqual(expect.arrayContaining(["create_embed_link", VERIFY_TOOL_NAME]));
    expect([TOOL_MIN_ROLE.create_embed_link, TOOL_MIN_ROLE.verify_canvas]).toEqual([
      "any",
      "editor",
    ]);
  });
});
