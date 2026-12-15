import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "./env.js";
import {
  cdnHostsOutsidePolicy,
  checkVerifyEnv,
  parseVerifyCdnHosts,
  VERIFY_CONCURRENCY,
  VERIFY_MAX_BYTES,
  VERIFY_MAX_CONSOLE_ERRORS,
  VERIFY_MAX_FAILED_REQUESTS,
  VERIFY_MAX_FILL_CHARS,
  VERIFY_MAX_READ_CHARS,
  VERIFY_MAX_REQUESTS,
  VERIFY_MAX_SCREENSHOT_BYTES,
  VERIFY_MAX_STEPS,
  VERIFY_MAX_TEXT_CHARS,
  VERIFY_MAX_WAIT_MS,
  VERIFY_SETTLE_MS,
  VERIFY_STEP_TIMEOUT_MS,
  VERIFY_STEPS_TIMEOUT_MS,
  VERIFY_TIMEOUT_MS,
} from "./verify-env.js";

// Fork (snotra) VC1: the verify_canvas settings, read through the upstream loadConfig.

describe("verify settings in loadConfig", () => {
  it("are off by default, with the named limits and no CDN", () => {
    expect(loadConfig({}).verify).toEqual({
      enabled: false,
      cdnHosts: [],
      limits: {
        timeoutMs: VERIFY_TIMEOUT_MS,
        settleMs: VERIFY_SETTLE_MS,
        maxRequests: VERIFY_MAX_REQUESTS,
        maxBytes: VERIFY_MAX_BYTES,
        maxConsoleErrors: VERIFY_MAX_CONSOLE_ERRORS,
        maxFailedRequests: VERIFY_MAX_FAILED_REQUESTS,
        maxTextChars: VERIFY_MAX_TEXT_CHARS,
        maxScreenshotBytes: VERIFY_MAX_SCREENSHOT_BYTES,
        concurrency: VERIFY_CONCURRENCY,
        maxSteps: VERIFY_MAX_STEPS,
        stepTimeoutMs: VERIFY_STEP_TIMEOUT_MS,
        maxWaitMs: VERIFY_MAX_WAIT_MS,
        stepsTimeoutMs: VERIFY_STEPS_TIMEOUT_MS,
        maxFillChars: VERIFY_MAX_FILL_CHARS,
        maxReadChars: VERIFY_MAX_READ_CHARS,
      },
    });
  });

  it("keep the gesture caps of V2: 20 gestures, 2 s to find a target, a 5 s wait, 10 s in all", () => {
    expect([
      VERIFY_MAX_STEPS,
      VERIFY_STEP_TIMEOUT_MS,
      VERIFY_MAX_WAIT_MS,
      VERIFY_STEPS_TIMEOUT_MS,
      VERIFY_MAX_FILL_CHARS,
      VERIFY_MAX_READ_CHARS,
    ]).toEqual([20, 2_000, 5_000, 10_000, 500, 2_000]);
    // The gestures run inside the call's own deadline, with room for launch and load.
    expect(VERIFY_STEPS_TIMEOUT_MS).toBeLessThan(VERIFY_TIMEOUT_MS);
  });

  it("refuse gesture caps that do not fit: all gestures past the call, a wait past all gestures", () => {
    expect(() =>
      loadConfig({
        CANVAS_DROP_VERIFY_TIMEOUT_MS: "5000",
        CANVAS_DROP_VERIFY_STEPS_TIMEOUT_MS: "5000",
      }),
    ).toThrow(ConfigError);
    expect(() => loadConfig({ CANVAS_DROP_VERIFY_MAX_WAIT_MS: "11000" })).toThrow(ConfigError);
    expect(() => loadConfig({ CANVAS_DROP_VERIFY_STEP_TIMEOUT_MS: "11000" })).toThrow(ConfigError);
  });

  it("keep the values of the spec", () => {
    expect([
      VERIFY_TIMEOUT_MS,
      VERIFY_SETTLE_MS,
      VERIFY_MAX_REQUESTS,
      VERIFY_MAX_BYTES,
      VERIFY_MAX_CONSOLE_ERRORS,
      VERIFY_MAX_FAILED_REQUESTS,
      VERIFY_MAX_TEXT_CHARS,
      VERIFY_MAX_SCREENSHOT_BYTES,
      VERIFY_CONCURRENCY,
    ]).toEqual([20_000, 1_500, 200, 20 * 1024 * 1024, 50, 50, 500, 1024 * 1024, 1]);
  });

  it("turn on with CANVAS_DROP_VERIFY=on and refuse any other word", () => {
    expect(loadConfig({ CANVAS_DROP_VERIFY: "on" }).verify.enabled).toBe(true);
    expect(() => loadConfig({ CANVAS_DROP_VERIFY: "yes" })).toThrow(ConfigError);
  });

  it("let a variable override each limit, and refuse a non-positive one", () => {
    const { limits } = loadConfig({
      CANVAS_DROP_VERIFY_TIMEOUT_MS: "5000",
      CANVAS_DROP_VERIFY_SETTLE_MS: "10",
      CANVAS_DROP_VERIFY_MAX_REQUESTS: "3",
      CANVAS_DROP_VERIFY_MAX_BYTES: "1000",
      CANVAS_DROP_VERIFY_MAX_CONSOLE_ERRORS: "2",
      CANVAS_DROP_VERIFY_MAX_FAILED_REQUESTS: "4",
      CANVAS_DROP_VERIFY_MAX_TEXT_CHARS: "20",
      CANVAS_DROP_VERIFY_MAX_SCREENSHOT_BYTES: "2048",
      CANVAS_DROP_VERIFY_CONCURRENCY: "2",
      CANVAS_DROP_VERIFY_MAX_STEPS: "3",
      CANVAS_DROP_VERIFY_STEP_TIMEOUT_MS: "100",
      CANVAS_DROP_VERIFY_MAX_WAIT_MS: "200",
      CANVAS_DROP_VERIFY_STEPS_TIMEOUT_MS: "1000",
      CANVAS_DROP_VERIFY_MAX_FILL_CHARS: "8",
      CANVAS_DROP_VERIFY_MAX_READ_CHARS: "30",
    }).verify;
    expect(limits).toEqual({
      timeoutMs: 5000,
      settleMs: 10,
      maxRequests: 3,
      maxBytes: 1000,
      maxConsoleErrors: 2,
      maxFailedRequests: 4,
      maxTextChars: 20,
      maxScreenshotBytes: 2048,
      concurrency: 2,
      maxSteps: 3,
      stepTimeoutMs: 100,
      maxWaitMs: 200,
      stepsTimeoutMs: 1000,
      maxFillChars: 8,
      maxReadChars: 30,
    });
    expect(() => loadConfig({ CANVAS_DROP_VERIFY_MAX_REQUESTS: "0" })).toThrow(ConfigError);
    expect(() => loadConfig({ CANVAS_DROP_VERIFY_TIMEOUT_MS: "soon" })).toThrow(ConfigError);
  });

  it("read the CDN hosts, space-separated", () => {
    expect(
      loadConfig({ CANVAS_DROP_VERIFY_CDN_HOSTS: " cdn.jsdelivr.net  unpkg.com " }).verify.cdnHosts,
    ).toEqual(["cdn.jsdelivr.net", "unpkg.com"]);
  });

  it("refuse a CDN entry that is not a bare host", () => {
    for (const bad of ["*.jsdelivr.net", "https://unpkg.com", "cdn.jsdelivr.net/npm/", "x:443"]) {
      expect(() => loadConfig({ CANVAS_DROP_VERIFY_CDN_HOSTS: bad })).toThrow(ConfigError);
    }
  });

  it("refuse verify on in production without the Chromium sandbox", () => {
    const prod = {
      NODE_ENV: "production",
      CANVAS_DROP_VERIFY: "on",
      CANVAS_DROP_SCREENSHOTS_SANDBOX: "off",
    };
    const issues: string[] = [];
    checkVerifyEnv(prod as never, { addIssue: (issue) => issues.push(issue.path.join(".")) });
    expect(issues).toEqual(["CANVAS_DROP_SCREENSHOTS_SANDBOX"]);
    const sandboxed: string[] = [];
    checkVerifyEnv({ ...prod, CANVAS_DROP_SCREENSHOTS_SANDBOX: "on" } as never, {
      addIssue: (issue) => sandboxed.push(issue.message),
    });
    expect(sandboxed).toEqual([]);
  });
});

describe("startup in production", () => {
  // The shipped production example: a complete, valid prod config.
  const example = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), "../../../../.env.production.example"),
    "utf8",
  );
  const prod = Object.fromEntries(
    example
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => /^[A-Z][A-Z0-9_]*=/.test(line))
      .map((line) => {
        const eq = line.indexOf("=");
        return [
          line.slice(0, eq),
          line
            .slice(eq + 1)
            .replace(/\s+#.*$/, "")
            .trim(),
        ];
      }),
  );

  it("refuses verify on without the Chromium sandbox, and accepts it with", () => {
    expect(() =>
      loadConfig({ ...prod, CANVAS_DROP_VERIFY: "on", CANVAS_DROP_SCREENSHOTS_SANDBOX: "off" }),
    ).toThrow(/CANVAS_DROP_SCREENSHOTS_SANDBOX/);
    expect(
      loadConfig({ ...prod, CANVAS_DROP_VERIFY: "on", CANVAS_DROP_SCREENSHOTS_SANDBOX: "on" })
        .verify.enabled,
    ).toBe(true);
  });
});

describe("parseVerifyCdnHosts", () => {
  it("is empty when unset or blank", () => {
    expect(parseVerifyCdnHosts(undefined)).toEqual({ hosts: [] });
    expect(parseVerifyCdnHosts("   ")).toEqual({ hosts: [] });
  });
});

describe("cdnHostsOutsidePolicy (after T1)", () => {
  const csp =
    "default-src 'none'; script-src 'self' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net/npm/ https://unpkg.com; font-src https://fonts.gstatic.com";

  it("accepts the hosts of the policy's https sources", () => {
    expect(
      cdnHostsOutsidePolicy(["cdn.jsdelivr.net", "unpkg.com", "fonts.gstatic.com"], csp),
    ).toEqual([]);
  });

  it("names a host the policy does not allow", () => {
    expect(cdnHostsOutsidePolicy(["unpkg.com", "evil.example"], csp)).toEqual(["evil.example"]);
  });

  it("refuses startup through checkVerifyEnv when a policy is given", () => {
    const issues: string[] = [];
    checkVerifyEnv(
      { CANVAS_DROP_VERIFY_CDN_HOSTS: "evil.example" } as never,
      { addIssue: (issue) => issues.push(issue.message) },
      csp,
    );
    expect(issues).toEqual(["not allowed by CANVAS_DROP_PAGE_CSP: evil.example"]);
  });
});

describe("CDN hosts against the page policy in loadConfig (T1 merged)", () => {
  const csp = "default-src 'none'; script-src 'self' https://cdn.jsdelivr.net/npm/";

  it("refuses startup when a CDN host is not in CANVAS_DROP_PAGE_CSP", () => {
    expect(() =>
      loadConfig({ CANVAS_DROP_PAGE_CSP: csp, CANVAS_DROP_VERIFY_CDN_HOSTS: "unpkg.com" }),
    ).toThrow(/not allowed by CANVAS_DROP_PAGE_CSP: unpkg\.com/);
  });

  it("accepts CDN hosts the policy allows", () => {
    expect(
      loadConfig({ CANVAS_DROP_PAGE_CSP: csp, CANVAS_DROP_VERIFY_CDN_HOSTS: "cdn.jsdelivr.net" })
        .verify.cdnHosts,
    ).toEqual(["cdn.jsdelivr.net"]);
  });
});

describe("CDN hosts against the production page policy (no false refusal)", () => {
  // The page policy served in production on 14/12 (Traefik label `canvas-drop-pages-csp`,
  // Snotra `docs/reference/plan-installation-canvas-drop.md`), the T1 starting value.
  const productionPolicy =
    "default-src 'none'; script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net/npm/ https://unpkg.com https://cdn.tailwindcss.com https://code.jquery.com https://cdn.plot.ly; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net/npm/ https://unpkg.com; font-src 'self' data: https://fonts.gstatic.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net/npm/ https://unpkg.com; img-src 'self' data: blob: https://yvonnickfrin.page; media-src 'self' data: blob: https://yvonnickfrin.page; connect-src 'self' https://yvonnickfrin.page wss://yvonnickfrin.page; form-action 'self'; frame-src 'self'; base-uri 'none'; frame-ancestors 'self' https://yvonnickfrin.page";
  const productionCdnHosts =
    "cdnjs.cloudflare.com cdn.jsdelivr.net unpkg.com cdn.tailwindcss.com code.jquery.com cdn.plot.ly fonts.googleapis.com fonts.gstatic.com";

  it("accepts every CDN host of the production policy", () => {
    expect(
      loadConfig({
        CANVAS_DROP_PAGE_CSP: productionPolicy,
        CANVAS_DROP_VERIFY_CDN_HOSTS: productionCdnHosts,
      }).verify.cdnHosts,
    ).toEqual(productionCdnHosts.split(" "));
  });
});
