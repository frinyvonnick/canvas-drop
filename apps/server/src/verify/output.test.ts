import { loadConfig } from "@canvas-drop/shared";
import { describe, expect, it } from "vitest";
import { canvasUrl } from "../canvas/url.js";
import { EMBED_ENTRY_PATH } from "../embed/frame-session.js";
import { signEmbedToken } from "../embed/token.js";
import { scrubText, scrubUrl } from "./output.js";

// Fork (snotra) T2 x VC1: the scrubbing of verify_canvas against the real entry link of
// create_embed_link, built as `mcp/embed-tool.ts` builds it, in both URL modes.

const SECRET = "embed-test-secret-0123456789abcdef-0123";
const subject = { canvasId: "canvas-1", userId: "user-1" };

const entryLink = (env: Record<string, string>) =>
  `${canvasUrl(loadConfig(env), "demo")}${EMBED_ENTRY_PATH}?t=${signEmbedToken("link", SECRET, subject, 120)}`;

describe("verify output against the T2 entry link", () => {
  for (const env of [
    { CANVAS_DROP_URL_MODE: "subdomain", CANVAS_DROP_BASE_URL: "https://canvases.example.com" },
    { CANVAS_DROP_URL_MODE: "path", CANVAS_DROP_BASE_URL: "https://canvases.example.com" },
  ]) {
    it(`keeps neither the entry path nor a token (${env.CANVAS_DROP_URL_MODE} mode)`, () => {
      const link = entryLink(env);
      const session = signEmbedToken("session", SECRET, subject, 1800);
      const outputs = [scrubUrl(link), scrubText(`opened ${link} then cookie ${session}`, 10_000)];
      for (const output of outputs) {
        expect(output).not.toMatch(/cdl1|cds1|well-known/);
      }
    });
  }
});
