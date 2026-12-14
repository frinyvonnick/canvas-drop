import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "./env.js";

// Fork (snotra): the page policy and the signed embed link are read once, here, like every
// other setting. Generated values only: no real secret ever lives in a test.
const SECRET = "embed-test-secret-0123456789abcdef-0123";
const devEnv = (overrides: Record<string, string | undefined> = {}) => ({
  CANVAS_DROP_AUTH_MODE: "dev",
  ...overrides,
});

describe("page policy config (fork T1)", () => {
  it("leaves the page policy unset by default", () => {
    expect(loadConfig({}).pageCsp).toBeUndefined();
  });

  it("carries CANVAS_DROP_PAGE_CSP byte for byte", () => {
    const policy = "default-src 'none'; frame-src 'self'; frame-ancestors 'self' https://x.page";
    expect(loadConfig(devEnv({ CANVAS_DROP_PAGE_CSP: policy })).pageCsp).toBe(policy);
  });

  it.each([
    ["a line feed", "default-src 'none'\nX-Injected: 1"],
    ["a carriage return", "default-src 'none'\r"],
  ])("refuses a page policy with %s, which no header can carry", (_label, policy) => {
    expect(() => loadConfig(devEnv({ CANVAS_DROP_PAGE_CSP: policy }))).toThrow(
      /CANVAS_DROP_PAGE_CSP/,
    );
  });

  it("treats a blank page policy as unset", () => {
    expect(loadConfig(devEnv({ CANVAS_DROP_PAGE_CSP: "   " })).pageCsp).toBeUndefined();
  });
});

describe("embed link config (fork T2)", () => {
  it("is off by default, with the named durations", () => {
    const { embed } = loadConfig({});
    expect(embed.secret).toBeUndefined();
    expect(embed.frameAncestors).toEqual([]);
    expect(embed.linkTtlSec).toBe(120);
    expect(embed.sessionTtlSec).toBe(1800);
  });

  it("parses exact https origins separated by spaces", () => {
    const { embed } = loadConfig(
      devEnv({
        CANVAS_DROP_EMBED_SECRET: SECRET,
        CANVAS_DROP_EMBED_FRAME_ANCESTORS: " https://chat.example.dev  https://b.example.dev:8443 ",
      }),
    );
    expect(embed.secret).toBe(SECRET);
    expect(embed.frameAncestors).toEqual([
      "https://chat.example.dev",
      "https://b.example.dev:8443",
    ]);
  });

  it("lets each duration be overridden", () => {
    const { embed } = loadConfig(
      devEnv({
        CANVAS_DROP_EMBED_LINK_TTL_SECONDS: "60",
        CANVAS_DROP_EMBED_SESSION_TTL_SECONDS: "900",
      }),
    );
    expect(embed.linkTtlSec).toBe(60);
    expect(embed.sessionTtlSec).toBe(900);
  });

  it.each([
    ["a path", "https://chat.example.dev/app"],
    ["a wildcard", "https://*.example.dev"],
    ["plain http", "http://chat.example.dev"],
    ["a keyword", "'self'"],
    ["credentials", "https://u:p@chat.example.dev"],
    ["a query", "https://chat.example.dev?x=1"],
    // Each origin lands inside the `frame-ancestors` directive: a `;` would end it and
    // inject another directive, a `,` would start a second policy, a quote a keyword.
    ["a semicolon that injects a directive", "https://chat.example.dev;script-src"],
    ["a comma that starts a second policy", "https://chat.example.dev,x.dev"],
    ["a quote", "https://chat.example.dev'"],
    ["a character no host name has", "https://chat.example.dev!"],
  ])("refuses an embed origin with %s", (_label, origin) => {
    expect(() => loadConfig(devEnv({ CANVAS_DROP_EMBED_FRAME_ANCESTORS: origin }))).toThrow(
      /CANVAS_DROP_EMBED_FRAME_ANCESTORS/,
    );
  });

  it("refuses a short embed secret", () => {
    expect(() => loadConfig(devEnv({ CANVAS_DROP_EMBED_SECRET: "short" }))).toThrow(
      /CANVAS_DROP_EMBED_SECRET/,
    );
  });

  it("refuses an embed secret equal to the session secret", () => {
    expect(() =>
      loadConfig(devEnv({ CANVAS_DROP_SESSION_SECRET: SECRET, CANVAS_DROP_EMBED_SECRET: SECRET })),
    ).toThrow(ConfigError);
  });

  it("refuses a zero duration", () => {
    expect(() => loadConfig(devEnv({ CANVAS_DROP_EMBED_LINK_TTL_SECONDS: "0" }))).toThrow(
      /CANVAS_DROP_EMBED_LINK_TTL_SECONDS/,
    );
  });
});
