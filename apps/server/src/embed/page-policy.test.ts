import { ConfigError, loadConfig } from "@canvas-drop/shared";
import { describe, expect, it } from "vitest";
import { assertPagePolicyConfigured, withFrameAncestors } from "./page-policy.js";

const POLICY =
  "default-src 'none'; script-src 'self'; frame-src 'self'; base-uri 'none'; frame-ancestors 'self' https://example.page";

describe("withFrameAncestors (fork T2)", () => {
  it("replaces only the frame-ancestors directive", () => {
    expect(withFrameAncestors(POLICY, "'self' https://example.page https://chat.example.dev")).toBe(
      "default-src 'none'; script-src 'self'; frame-src 'self'; base-uri 'none'; frame-ancestors 'self' https://example.page https://chat.example.dev",
    );
  });

  it("matches the directive name in any case and keeps its position", () => {
    expect(withFrameAncestors("Frame-Ancestors 'none'; img-src 'self'", "'self'")).toBe(
      "frame-ancestors 'self'; img-src 'self'",
    );
  });

  it("appends the directive when the policy has none", () => {
    expect(withFrameAncestors("default-src 'none'", "'self'")).toBe(
      "default-src 'none'; frame-ancestors 'self'",
    );
  });
});

describe("assertPagePolicyConfigured (fork T1)", () => {
  const prod = {
    NODE_ENV: "production",
    CANVAS_DROP_AUTH_MODE: "oidc",
    CANVAS_DROP_URL_MODE: "subdomain",
    CANVAS_DROP_BASE_URL: "https://example.page",
    CANVAS_DROP_SESSION_SECRET: "s".repeat(40),
    CANVAS_DROP_OIDC_ISSUER: "https://idp.example.com",
    CANVAS_DROP_OIDC_CLIENT_ID: "id",
    CANVAS_DROP_OIDC_CLIENT_SECRET: "client-secret-placeholder",
    CANVAS_DROP_ALLOWED_EMAIL_DOMAINS: "example.com",
  };

  it("refuses to start in production without a page policy", () => {
    expect(() => assertPagePolicyConfigured(loadConfig(prod))).toThrow(ConfigError);
    expect(() => assertPagePolicyConfigured(loadConfig(prod))).toThrow(/CANVAS_DROP_PAGE_CSP/);
  });

  it("starts in production with a page policy", () => {
    const config = loadConfig({ ...prod, CANVAS_DROP_PAGE_CSP: POLICY });
    expect(() => assertPagePolicyConfigured(config)).not.toThrow();
  });

  it("starts outside production without one", () => {
    expect(() => assertPagePolicyConfigured(loadConfig({}))).not.toThrow();
  });
});
