import type { Config } from "@canvas-drop/shared";
import {
  type McpServer,
  ProtocolError,
  ProtocolErrorCode,
  ResourceTemplate,
} from "@modelcontextprotocol/server";
import type { ManagementRole } from "../canvas/role.js";
import { canvasUrl } from "../canvas/url.js";
import { CHAT_MIME } from "./chat-schema.js";
import { type EmbedToolDeps, embedLinkFor } from "./embed-tool.js";
import type { McpCaller } from "./server.js";
import { ok, type ToolResult } from "./tool-kit.js";

/**
 * Fork (snotra): the page app, an MCP App that shows a published page inside the host.
 *
 * The tools that publish a page (`deploy_canvas`, `finalize_deploy`, `publish_changes`,
 * `publish_draft`) and the one that reads it (`get_canvas`) point at the `ui://` shell below and
 * put `slug`, `url` and `pageAccess` in `structuredContent`. `pageAccess` tells the host whose page
 * it is, `owner` or `shared`: the host opens the App on its own for those only (decision of
 * 23/12, revised 14:47); every managed page is one or the other, since these tools need a
 * management role. On the tool result, the
 * shell reads `canvas-embed://{slug}` through the host bridge: each read is a NEW single-use entry
 * link, made for the authenticated MCP caller with their right to view the page (the
 * `create_embed_link` mechanism of T2). The shell frames that link; the entry route
 * swaps it for the partitioned frame cookie and redirects to the page.
 *
 * The shell is written by hand, with no bundle: it only speaks the few MCP Apps messages
 * it needs (spec 2026-01-26), as JSON-RPC over `postMessage`.
 */

/** URI of the shell. It stays stable: hosts read the shell afresh on each open, but keep the
 *  URI in their tool lists and in past messages. Change it only while the old one is still served. */
export const PAGE_APP_URI = "ui://canvas-drop/page-v1.html";

/** The resource template that hands out a fresh entry link for one page. */
export const EMBED_RESOURCE_TEMPLATE = "canvas-embed://{slug}";

/** Height the shell asks for when the host lays it out inline. */
export const PAGE_APP_PREFERRED_HEIGHT_PX = 640;

/** A canvas slug, as the router reads it. */
const SLUG = /^[a-z0-9-]{1,63}$/;

/**
 * Where the shell may frame pages: every page subdomain of the base host in subdomain
 * mode, the base origin in path mode. Derived from the page host settings, never fixed.
 */
export function pagesFrameSource(config: Config): string {
  const base = new URL(config.baseUrl);
  return config.urlMode === "subdomain" ? `${base.protocol}//*.${base.host}` : base.origin;
}

/** `_meta` of the shell, on the listed resource and on its content. `preferredDisplayMode`
 *  asks the host to open the side panel at once. */
export function pageAppMeta(config: Config) {
  return {
    ui: {
      csp: { frameDomains: [pagesFrameSource(config)] },
      preferredDisplayMode: "fullscreen",
    },
  };
}

/** Whose page a result shows, as the host reads it: the caller's own, or shared with them. */
export type PageAccess = "owner" | "shared";

export function pageAccessOf(role: ManagementRole): PageAccess {
  return role === "owner" ? "owner" : "shared";
}

/** A tool result that shows a page: the usual object plus `slug`, `pageAccess` and, when it has none,
 *  `url`, the same in the JSON text and in `structuredContent`, where the host finds the
 *  page of a result. An existing `url` is kept as it is. */
export function pageResult(
  config: Config,
  data: object,
  slug: string,
  pageAccess: PageAccess,
): ToolResult & { structuredContent: Record<string, unknown> } {
  const shown = { url: canvasUrl(config, slug), ...data, slug, pageAccess };
  return { ...ok(shown), structuredContent: shown };
}

/** The shell's script, inlined in its page. It speaks to the host only (`window.parent`). */
export const pageAppScript = `(() => {
  "use strict";
  const PROTOCOL_VERSION = "2026-01-26";
  const PREFERRED_HEIGHT_PX = ${PAGE_APP_PREFERRED_HEIGHT_PX};
  const SLUG = ${SLUG};
  const status = document.getElementById("status");
  const pending = new Map();
  let nextId = 1;
  let frame = null;
  let shown = 0;
  const send = (message) => window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
  const request = (method, params) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      send({ id, method, params });
    });
  const notify = (method, params) => send({ method, params });
  const say = (text) => {
    if (frame) frame.remove();
    frame = null;
    status.textContent = text;
    status.hidden = false;
  };
  const explain = (message) => {
    if (/NOT_PUBLISHED/.test(message)) return "This page is not published yet. Publish it, then open it again.";
    if (/EMBED_DISABLED/.test(message)) return "This Canvas Drop instance does not allow showing pages here.";
    if (/canvas not found/.test(message)) return "You cannot open this page, or it no longer exists.";
    return "The page could not be opened: " + message;
  };
  const textOf = (result) => {
    const first = Array.isArray(result && result.content) ? result.content[0] : null;
    return first && typeof first.text === "string" ? first.text : "";
  };
  async function show(result) {
    const turn = ++shown;
    if (!result || result.isError) return say(textOf(result) || "The tool did not succeed.");
    const slug = result.structuredContent && result.structuredContent.slug;
    if (typeof slug !== "string" || !SLUG.test(slug)) return say("This result has no page to show.");
    // A draft with no live version: the read would be refused, and a host may hide why (B1).
    if (result.structuredContent.currentVersion === null) return say(explain("NOT_PUBLISHED"));
    say("Opening the page…");
    let link;
    try {
      const read = await request("resources/read", { uri: "canvas-embed://" + slug });
      link = read && Array.isArray(read.contents) && read.contents[0] ? read.contents[0].text : null;
    } catch (error) {
      if (turn === shown) say(explain(String((error && error.message) || error)));
      return;
    }
    if (turn !== shown) return;
    let url = null;
    try { url = new URL(link); } catch {}
    if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) return say("The host gave no page link.");
    frame = document.createElement("iframe");
    frame.src = url.href;
    frame.title = "Canvas Drop page " + slug;
    status.hidden = true;
    document.body.append(frame);
  }
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    const message = event.data;
    if (!message || message.jsonrpc !== "2.0") return;
    if (message.method === undefined) {
      const waiting = pending.get(message.id);
      if (!waiting) return;
      pending.delete(message.id);
      if (message.error) waiting.reject(new Error(String(message.error.message)));
      else waiting.resolve(message.result);
      return;
    }
    if (message.method === "ui/notifications/tool-result") return void show(message.params);
    if (message.id === undefined) return;
    if (message.method === "ping" || message.method === "ui/resource-teardown")
      return send({ id: message.id, result: {} });
    send({ id: message.id, error: { code: -32601, message: "Method not found" } });
  });
  request("ui/initialize", {
    protocolVersion: PROTOCOL_VERSION,
    appInfo: { name: "canvas-drop-page", version: "1" },
    appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] },
  }).then(
    () => {
      notify("ui/notifications/initialized", {});
      notify("ui/notifications/size-changed", { height: PREFERRED_HEIGHT_PX });
    },
    () => say("The host did not answer."),
  );
})();`;

/** The shell page: a status line and, once read, the frame of the page. */
export function pageAppHtml(): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Canvas Drop page</title>
<style>html,body{margin:0;height:100%}body{font:14px/1.45 system-ui,sans-serif;color:#26221e;background:#fcfbf9}#status{margin:0;padding:16px}iframe{display:block;border:0;width:100%;height:100%}</style>
</head><body><p id="status" role="status">Loading the page…</p>
<script>${pageAppScript}</script></body></html>`;
}

/** Register the shell and the entry link template on one MCP server, for one caller. */
export function registerPageApp(server: McpServer, deps: EmbedToolDeps, caller: McpCaller) {
  const meta = pageAppMeta(deps.config);
  const html = pageAppHtml();
  server.registerResource(
    "Canvas Drop page",
    PAGE_APP_URI,
    { mimeType: CHAT_MIME, _meta: meta },
    async () => ({
      contents: [{ uri: PAGE_APP_URI, mimeType: CHAT_MIME, text: html, _meta: meta }],
    }),
  );
  // `list: undefined`: the links are never listed, a host reads them by URI only.
  server.registerResource(
    "Canvas Drop page entry link",
    new ResourceTemplate(EMBED_RESOURCE_TEMPLATE, { list: undefined }),
    {
      mimeType: "text/plain",
      description:
        "For the page app only: a single-use link, valid two minutes, that opens one published page in a frame with the caller's own access.",
    },
    async (uri, variables) => {
      const slug = String(variables.slug ?? "");
      const canvas = SLUG.test(slug) ? await deps.canvases.findBySlug(slug) : null;
      const outcome = await embedLinkFor(deps, caller, canvas);
      if ("refusal" in outcome)
        throw new ProtocolError(ProtocolErrorCode.InvalidParams, outcome.refusal);
      return { contents: [{ uri: uri.href, mimeType: "text/plain", text: outcome.link.embedUrl }] };
    },
  );
}
