import { describe, expect, it } from "vitest";
import {
  PAGE_POLICY_CDN_SOURCES,
  parseVerifyConfig,
  VERIFY_CONCURRENCY,
  VERIFY_MAX_BYTES,
  VERIFY_MAX_CONSOLE_ERRORS,
  VERIFY_MAX_FAILED_REQUESTS,
  VERIFY_MAX_REQUESTS,
  VERIFY_MAX_SCREENSHOT_BYTES,
  VERIFY_MAX_TEXT_CHARS,
  VERIFY_SETTLE_MS,
  VERIFY_TIMEOUT_MS,
  VerifyConfigError,
} from "./config.js";

describe("parseVerifyConfig (fork snotra, VC1)", () => {
  it("is off by default, with the named limits", () => {
    const config = parseVerifyConfig({});
    expect(config.enabled).toBe(false);
    expect(config.limits).toEqual({
      timeoutMs: VERIFY_TIMEOUT_MS,
      settleMs: VERIFY_SETTLE_MS,
      maxRequests: VERIFY_MAX_REQUESTS,
      maxBytes: VERIFY_MAX_BYTES,
      maxConsoleErrors: VERIFY_MAX_CONSOLE_ERRORS,
      maxFailedRequests: VERIFY_MAX_FAILED_REQUESTS,
      maxTextChars: VERIFY_MAX_TEXT_CHARS,
      maxScreenshotBytes: VERIFY_MAX_SCREENSHOT_BYTES,
      concurrency: VERIFY_CONCURRENCY,
    });
  });

  it("keeps the values of the spec", () => {
    expect(VERIFY_TIMEOUT_MS).toBe(20_000);
    expect(VERIFY_SETTLE_MS).toBe(1_500);
    expect(VERIFY_MAX_REQUESTS).toBe(200);
    expect(VERIFY_MAX_BYTES).toBe(20 * 1024 * 1024);
    expect(VERIFY_MAX_CONSOLE_ERRORS).toBe(50);
    expect(VERIFY_MAX_FAILED_REQUESTS).toBe(50);
    expect(VERIFY_MAX_TEXT_CHARS).toBe(500);
    expect(VERIFY_MAX_SCREENSHOT_BYTES).toBe(1024 * 1024);
    expect(VERIFY_CONCURRENCY).toBe(1);
  });

  it("turns on with CANVAS_DROP_VERIFY=on and off with off", () => {
    expect(parseVerifyConfig({ CANVAS_DROP_VERIFY: "on" }).enabled).toBe(true);
    expect(parseVerifyConfig({ CANVAS_DROP_VERIFY: "off" }).enabled).toBe(false);
  });

  it("refuses any other value of CANVAS_DROP_VERIFY instead of guessing", () => {
    expect(() => parseVerifyConfig({ CANVAS_DROP_VERIFY: "yes" })).toThrow(VerifyConfigError);
  });

  it("lets a variable override each limit", () => {
    const config = parseVerifyConfig({
      CANVAS_DROP_VERIFY_TIMEOUT_MS: "5000",
      CANVAS_DROP_VERIFY_SETTLE_MS: "10",
      CANVAS_DROP_VERIFY_MAX_REQUESTS: "3",
      CANVAS_DROP_VERIFY_MAX_BYTES: "1000",
      CANVAS_DROP_VERIFY_MAX_CONSOLE_ERRORS: "2",
      CANVAS_DROP_VERIFY_MAX_FAILED_REQUESTS: "4",
      CANVAS_DROP_VERIFY_MAX_TEXT_CHARS: "20",
      CANVAS_DROP_VERIFY_MAX_SCREENSHOT_BYTES: "2048",
      CANVAS_DROP_VERIFY_CONCURRENCY: "2",
    });
    expect(config.limits).toEqual({
      timeoutMs: 5000,
      settleMs: 10,
      maxRequests: 3,
      maxBytes: 1000,
      maxConsoleErrors: 2,
      maxFailedRequests: 4,
      maxTextChars: 20,
      maxScreenshotBytes: 2048,
      concurrency: 2,
    });
  });

  it("refuses a limit that is not a positive integer", () => {
    expect(() => parseVerifyConfig({ CANVAS_DROP_VERIFY_MAX_REQUESTS: "0" })).toThrow(
      VerifyConfigError,
    );
    expect(() => parseVerifyConfig({ CANVAS_DROP_VERIFY_TIMEOUT_MS: "soon" })).toThrow(
      VerifyConfigError,
    );
  });
});

describe("PAGE_POLICY_CDN_SOURCES", () => {
  it("names exactly the CDN sources of the page policy, jsDelivr narrowed to /npm/", () => {
    expect(PAGE_POLICY_CDN_SOURCES).toEqual([
      { host: "cdnjs.cloudflare.com", pathPrefix: "/" },
      { host: "cdn.jsdelivr.net", pathPrefix: "/npm/" },
      { host: "unpkg.com", pathPrefix: "/" },
      { host: "cdn.tailwindcss.com", pathPrefix: "/" },
      { host: "code.jquery.com", pathPrefix: "/" },
      { host: "cdn.plot.ly", pathPrefix: "/" },
      { host: "fonts.googleapis.com", pathPrefix: "/" },
      { host: "fonts.gstatic.com", pathPrefix: "/" },
    ]);
  });
});
