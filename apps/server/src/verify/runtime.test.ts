import { ConfigError, loadConfig } from "@canvas-drop/shared";
import { afterEach, describe, expect, it } from "vitest";
import { verifyLaunchArgs } from "./network-gate.js";
import {
  createVerifyRuntime,
  installedVerifyRuntime,
  installVerifyRuntime,
  startVerify,
  VerifyConfigError,
} from "./runtime.js";
import { fakeBrowser } from "./testing.js";

const env = {
  CANVAS_DROP_AUTH_MODE: "dev",
  CANVAS_DROP_URL_MODE: "subdomain",
  CANVAS_DROP_BASE_URL: "https://canvases.example.com",
};
const config = loadConfig(env);
const configOn = loadConfig({
  ...env,
  CANVAS_DROP_VERIFY: "on",
  CANVAS_DROP_VERIFY_CDN_HOSTS: "cdn.jsdelivr.net",
});

/** A Playwright `chromium` stand-in: where its browser lives, and what it was asked. */
function chromiumAt(path: string) {
  const launches: unknown[] = [];
  return {
    launches,
    executablePath: () => path,
    launch: async (options: unknown) => {
      launches.push(options);
      return fakeBrowser({}).launch();
    },
  };
}

afterEach(() => installVerifyRuntime(undefined));

describe("createVerifyRuntime (fork snotra, VC1)", () => {
  it("derives the allowed hosts from the base URL", () => {
    const runtime = createVerifyRuntime({
      baseUrl: "https://canvases.example.com",
      verify: configOn.verify,
      launch: async () => fakeBrowser({}).launch(),
    });
    expect(runtime.allowed).toEqual({
      scheme: "https:",
      port: "",
      baseHost: "canvases.example.com",
      cdnHosts: ["cdn.jsdelivr.net"],
    });
  });

  it("hands out VERIFY_CONCURRENCY slots, then none until one is released", () => {
    const runtime = createVerifyRuntime({
      baseUrl: "https://canvases.example.com",
      verify: configOn.verify,
      launch: async () => fakeBrowser({}).launch(),
    });
    const release = runtime.acquire();
    expect(release).toBeTypeOf("function");
    expect(runtime.acquire()).toBeNull();
    release?.();
    expect(runtime.acquire()).toBeTypeOf("function");
  });

  it("launches the browser with the gate's resolver flags", async () => {
    const seen: string[][] = [];
    const runtime = createVerifyRuntime({
      baseUrl: "https://canvases.example.com",
      verify: configOn.verify,
      launch: async (args) => {
        seen.push(args);
        return fakeBrowser({}).launch();
      },
    });
    const { report } = await runtime.run("https://demo.canvases.example.com/");
    expect(report.status).toBe("ok");
    expect(seen).toEqual([verifyLaunchArgs(runtime.allowed)]);
  });
});

describe("startVerify", () => {
  it("installs nothing when off, and never looks for Chromium", async () => {
    const runtime = await startVerify(
      config,
      () => Promise.reject(new Error("must not load Playwright")),
      () => {
        throw new Error("must not look");
      },
    );
    expect(runtime).toBeUndefined();
    expect(installedVerifyRuntime()).toBeUndefined();
  });

  it("refuses to start when on without Chromium: an error is not hidden as a missing tool", async () => {
    expect(new VerifyConfigError("x")).toBeInstanceOf(ConfigError);
    await expect(
      startVerify(
        configOn,
        async () => chromiumAt("/nowhere/chrome"),
        () => false,
      ),
    ).rejects.toBeInstanceOf(VerifyConfigError);
    expect(installedVerifyRuntime()).toBeUndefined();
  });

  it("installs a runtime when on with Chromium, launching with the sandbox setting and the deadline", async () => {
    const chromium = chromiumAt("/ms-playwright/chrome");
    const runtime = await startVerify(
      configOn,
      async () => chromium,
      () => true,
    );
    expect(installedVerifyRuntime()).toBe(runtime);
    await runtime?.run("https://demo.canvases.example.com/");
    expect(chromium.launches).toEqual([
      {
        args: verifyLaunchArgs(runtime?.allowed ?? ({} as never)),
        chromiumSandbox: config.screenshots.chromiumSandbox,
        // A hanging launch ends with the call's deadline, not Playwright's own.
        timeout: configOn.verify.limits.timeoutMs,
      },
    ]);
  });
});
