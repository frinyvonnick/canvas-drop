import { loadConfig } from "@canvas-drop/shared";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { AppEnv } from "../http/types.js";
import { frameSessionResolver } from "./session-resolver.js";

// Generated test key only.
const EMBED_SECRET = "embed-test-secret-0123456789abcdef-0123";
const config = loadConfig({
  CANVAS_DROP_AUTH_MODE: "oidc",
  CANVAS_DROP_URL_MODE: "subdomain",
  CANVAS_DROP_BASE_URL: "https://canvases.example.com",
  CANVAS_DROP_SESSION_SECRET: "x".repeat(40),
  CANVAS_DROP_ALLOWED_EMAIL_DOMAINS: "example.com",
  CANVAS_DROP_OIDC_ISSUER: "https://idp.example.com",
  CANVAS_DROP_OIDC_CLIENT_ID: "id",
  CANVAS_DROP_OIDC_CLIENT_SECRET: "client-secret-placeholder",
  CANVAS_DROP_EMBED_SECRET: EMBED_SECRET,
  CANVAS_DROP_EMBED_FRAME_ANCESTORS: "https://chat.example.dev",
});

describe("frameSessionResolver (fork T2)", () => {
  it("never reads the database for a request without any frame cookie", async () => {
    let lookups = 0;
    const app = new Hono<AppEnv>();
    app.use(
      "*",
      frameSessionResolver({
        config,
        canvases: {
          findBySlug: async () => {
            lookups += 1;
            return null;
          },
        },
        users: { findById: async () => null },
        allowedEmails: { isAllowed: async () => false },
        orgMembership: async () => new Set<string>(),
      }),
    );
    app.get("*", (c) => c.text(c.get("principal") ? "member" : "none"));

    const page = await app.request("https://page.canvases.example.com/", {
      headers: { host: "page.canvases.example.com", cookie: "other=1" },
    });
    const api = await app.request("https://canvases.example.com/v1/c/page/me", {
      headers: { host: "canvases.example.com" },
    });

    expect(await page.text()).toBe("none");
    expect(await api.text()).toBe("none");
    expect(lookups).toBe(0);
  });
});
