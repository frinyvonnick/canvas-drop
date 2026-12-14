import { ConfigError, loadConfig } from "@canvas-drop/shared";
import { afterEach, describe, expect, it } from "vitest";
import { parseVerifyConfig, VerifyConfigError } from "./config.js";
import { verifyLaunchArgs } from "./network-gate.js";
import {
  createVerifyRuntime,
  installedVerifyRuntime,
  installVerifyRuntime,
  startVerify,
} from "./runtime.js";
import { fakeBrowser } from "./testing.js";

const config = loadConfig({
  CANVAS_DROP_AUTH_MODE: "dev",
  CANVAS_DROP_URL_MODE: "subdomain",
  CANVAS_DROP_BASE_URL: "https://canvases.example.com",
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
      verify: parseVerifyConfig({ CANVAS_DROP_VERIFY: "on" }),
      launch: async () => fakeBrowser({}).launch(),
    });
    expect(runtime.allowed).toMatchObject({ scheme: "https:", baseHost: "canvases.example.com" });
  });

  it("hands out VERIFY_CONCURRENCY slots, then none until one is released", () => {
    const runtime = createVerifyRuntime({
      baseUrl: "https://canvases.example.com",
      verify: parseVerifyConfig({ CANVAS_DROP_VERIFY: "on" }),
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
      verify: parseVerifyConfig({ CANVAS_DROP_VERIFY: "on" }),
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
      {},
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
        config,
        { CANVAS_DROP_VERIFY: "on" },
        async () => chromiumAt("/nowhere/chrome"),
        () => false,
      ),
    ).rejects.toBeInstanceOf(VerifyConfigError);
    expect(installedVerifyRuntime()).toBeUndefined();
  });

  it("refuses a bad setting", async () => {
    await expect(
      startVerify(
        config,
        { CANVAS_DROP_VERIFY: "maybe" },
        async () => chromiumAt("/x"),
        () => true,
      ),
    ).rejects.toBeInstanceOf(VerifyConfigError);
  });

  it("installs a runtime when on with Chromium, launching with the sandbox setting", async () => {
    const chromium = chromiumAt("/ms-playwright/chrome");
    const runtime = await startVerify(
      config,
      { CANVAS_DROP_VERIFY: "on" },
      async () => chromium,
      () => true,
    );
    expect(installedVerifyRuntime()).toBe(runtime);
    await runtime?.run("https://demo.canvases.example.com/");
    expect(chromium.launches).toEqual([
      {
        args: verifyLaunchArgs(runtime?.allowed ?? ({} as never)),
        chromiumSandbox: config.screenshots.chromiumSandbox,
      },
    ]);
  });
});
