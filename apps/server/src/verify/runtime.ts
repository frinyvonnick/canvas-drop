import { existsSync } from "node:fs";
import {
  type Config,
  ConfigError,
  type VerifyConfig,
  type VerifyLimits,
} from "@canvas-drop/shared";
import { type AllowedHosts, allowedHostsFor, verifyLaunchArgs } from "./network-gate.js";
import { runVerify, type VerifyBrowser, type VerifyRunResult } from "./run.js";
import type { VerifyStep } from "./steps.js";

/**
 * Fork (snotra) VC1: the process-wide verifier, set once at startup.
 *
 * `startVerify` reads the verify settings of the config (`CANVAS_DROP_VERIFY`). Off: nothing is installed, and
 * `verify_canvas` is never registered, so the model does not see it. On: Chromium must
 * be there, or startup stops; a broken setup is never hidden as a missing tool. The
 * MCP server is rebuilt for each request, so the tool reads the installed runtime;
 * this keeps the upstream wiring (`app.ts`, `mcp/routes.ts`) untouched.
 */
/** The verifier cannot start as configured: startup stops, like any bad setting. */
export class VerifyConfigError extends ConfigError {
  override name = "VerifyConfigError";
  constructor(problem: string) {
    super([problem]);
  }
}

export interface VerifyRuntime {
  limits: VerifyLimits;
  allowed: AllowedHosts;
  /** A verification slot, or null when VERIFY_CONCURRENCY are already running. */
  acquire(): (() => void) | null;
  /**
   * `entryUrl`: VC2, the entry link made for the caller, opened before the page.
   * `steps`: V2, the gestures, already checked against the caps.
   */
  run(url: string, options?: { entryUrl?: string; steps?: VerifyStep[] }): Promise<VerifyRunResult>;
}

export function createVerifyRuntime(options: {
  baseUrl: string;
  verify: VerifyConfig;
  launch: (args: string[]) => Promise<VerifyBrowser>;
}): VerifyRuntime {
  const { limits } = options.verify;
  const allowed = allowedHostsFor(options.baseUrl, options.verify.cdnHosts);
  let running = 0;
  return {
    limits,
    allowed,
    acquire() {
      if (running >= limits.concurrency) return null;
      running++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        running--;
      };
    },
    run(url, { entryUrl, steps } = {}) {
      return runVerify({
        url,
        ...(entryUrl ? { entryUrl } : {}),
        ...(steps?.length ? { steps } : {}),
        allowed,
        limits,
        launch: () => options.launch(verifyLaunchArgs(allowed)),
      });
    },
  };
}

let installed: VerifyRuntime | undefined;

export function installVerifyRuntime(runtime: VerifyRuntime | undefined): void {
  installed = runtime;
}

export function installedVerifyRuntime(): VerifyRuntime | undefined {
  return installed;
}

/** The part of Playwright's `chromium` the verifier needs. */
export interface ChromiumLauncher {
  executablePath(): string;
  launch(options: { args: string[]; chromiumSandbox: boolean; timeout: number }): Promise<unknown>;
}

/**
 * Check Chromium when on, install the runtime. Throws
 * {@link VerifyConfigError}. Playwright is loaded only when the tool is on.
 */
export async function startVerify(
  config: Pick<Config, "baseUrl" | "screenshots" | "verify">,
  loadChromium: () => Promise<ChromiumLauncher>,
  exists: (path: string) => boolean = existsSync,
): Promise<VerifyRuntime | undefined> {
  installVerifyRuntime(undefined);
  const { verify } = config;
  if (!verify.enabled) return undefined;
  const chromium = await loadChromium();
  const executable = chromium.executablePath();
  if (!executable || !exists(executable)) {
    throw new VerifyConfigError(
      "CANVAS_DROP_VERIFY=on but Chromium is not installed: build the image with --build-arg SCREENSHOTS=1, or set CANVAS_DROP_VERIFY=off",
    );
  }
  const runtime = createVerifyRuntime({
    baseUrl: config.baseUrl,
    verify,
    launch: async (args) =>
      (await chromium.launch({
        args,
        chromiumSandbox: config.screenshots.chromiumSandbox,
        // A hanging launch ends with the call's deadline, not Playwright's own.
        timeout: verify.limits.timeoutMs,
      })) as VerifyBrowser,
  });
  installVerifyRuntime(runtime);
  return runtime;
}
