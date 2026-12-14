import { ConfigError } from "@canvas-drop/shared";
import { z } from "zod";

/**
 * Fork (snotra) VC1: the settings of `verify_canvas`.
 *
 * The tool has its own switch, `CANVAS_DROP_VERIFY` (off by default), independent of
 * `CANVAS_DROP_SCREENSHOTS`: turning verification on never starts the capture worker.
 * Each limit is a named constant a variable may override. The fork reads these
 * variables here, apart from `packages/shared/src/config/env.ts`, so the upstream
 * config schema stays untouched.
 */

/** The whole call, browser launch included. Past it the run reports `timed_out`. */
export const VERIFY_TIMEOUT_MS = 20_000;
/** Wait after the load event, for late errors. */
export const VERIFY_SETTLE_MS = 1_500;
/** Requests past this count are cut. */
export const VERIFY_MAX_REQUESTS = 200;
/** Bytes received past which later requests are cut. */
export const VERIFY_MAX_BYTES = 20 * 1024 * 1024;
/** Console errors past this count are counted, not returned. */
export const VERIFY_MAX_CONSOLE_ERRORS = 50;
/** Failed requests past this count are counted, not returned. */
export const VERIFY_MAX_FAILED_REQUESTS = 50;
/** Every text read from the page is cut to this length. */
export const VERIFY_MAX_TEXT_CHARS = 500;
/** A bigger capture is retaken at a lower quality, then dropped. */
export const VERIFY_MAX_SCREENSHOT_BYTES = 1024 * 1024;
/** Verifications at once. One more is refused with VERIFY_BUSY. */
export const VERIFY_CONCURRENCY = 1;

/**
 * A source the page policy lets a page load from. `pathPrefix` narrows the host the
 * way the policy does (`https://cdn.jsdelivr.net/npm/` allows only `/npm/`).
 */
export interface CdnSource {
  host: string;
  pathPrefix: string;
}

/**
 * Libraries: the `script-src` and `style-src` CDNs of the page policy (Traefik label
 * `canvas-drop-pages-csp` today, `CANVAS_DROP_PAGE_CSP` after T1). Decision of 14/12
 * (Q7): the verifier reads them, GET and HEAD only, so the capture shows the page as a
 * person sees it.
 */
export const PAGE_POLICY_LIBRARY_CDNS: readonly CdnSource[] = [
  { host: "cdnjs.cloudflare.com", pathPrefix: "/" },
  { host: "cdn.jsdelivr.net", pathPrefix: "/npm/" },
  { host: "unpkg.com", pathPrefix: "/" },
  { host: "cdn.tailwindcss.com", pathPrefix: "/" },
  { host: "code.jquery.com", pathPrefix: "/" },
  { host: "cdn.plot.ly", pathPrefix: "/" },
];

/** Fonts: the `style-src` and `font-src` font hosts of the same page policy. */
export const PAGE_POLICY_FONT_HOSTS: readonly CdnSource[] = [
  { host: "fonts.googleapis.com", pathPrefix: "/" },
  { host: "fonts.gstatic.com", pathPrefix: "/" },
];

/** Every CDN source the verifier may read. Must follow the page policy. */
export const PAGE_POLICY_CDN_SOURCES: readonly CdnSource[] = [
  ...PAGE_POLICY_LIBRARY_CDNS,
  ...PAGE_POLICY_FONT_HOSTS,
];

export interface VerifyLimits {
  timeoutMs: number;
  settleMs: number;
  maxRequests: number;
  maxBytes: number;
  maxConsoleErrors: number;
  maxFailedRequests: number;
  maxTextChars: number;
  maxScreenshotBytes: number;
  concurrency: number;
}

export interface VerifyConfig {
  enabled: boolean;
  limits: VerifyLimits;
}

/** A bad verify setting. A {@link ConfigError}, so startup stops on it like on any bad setting. */
export class VerifyConfigError extends ConfigError {
  constructor(problem: string) {
    super([problem]);
    this.name = "VerifyConfigError";
  }
}

const positiveInt = (fallback: number) =>
  z
    .string()
    .regex(/^\d+$/, "must be a positive integer")
    .transform(Number)
    .pipe(z.number().int().positive())
    .optional()
    .transform((value) => value ?? fallback);

const schema = z.object({
  CANVAS_DROP_VERIFY: z.enum(["on", "off"]).default("off"),
  CANVAS_DROP_VERIFY_TIMEOUT_MS: positiveInt(VERIFY_TIMEOUT_MS),
  CANVAS_DROP_VERIFY_SETTLE_MS: positiveInt(VERIFY_SETTLE_MS),
  CANVAS_DROP_VERIFY_MAX_REQUESTS: positiveInt(VERIFY_MAX_REQUESTS),
  CANVAS_DROP_VERIFY_MAX_BYTES: positiveInt(VERIFY_MAX_BYTES),
  CANVAS_DROP_VERIFY_MAX_CONSOLE_ERRORS: positiveInt(VERIFY_MAX_CONSOLE_ERRORS),
  CANVAS_DROP_VERIFY_MAX_FAILED_REQUESTS: positiveInt(VERIFY_MAX_FAILED_REQUESTS),
  CANVAS_DROP_VERIFY_MAX_TEXT_CHARS: positiveInt(VERIFY_MAX_TEXT_CHARS),
  CANVAS_DROP_VERIFY_MAX_SCREENSHOT_BYTES: positiveInt(VERIFY_MAX_SCREENSHOT_BYTES),
  CANVAS_DROP_VERIFY_CONCURRENCY: positiveInt(VERIFY_CONCURRENCY),
});

/** Read the verify settings from an environment. Throws {@link VerifyConfigError}. */
export function parseVerifyConfig(env: Record<string, string | undefined>): VerifyConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new VerifyConfigError(`invalid verify_canvas settings: ${detail}`);
  }
  const r = parsed.data;
  return {
    enabled: r.CANVAS_DROP_VERIFY === "on",
    limits: {
      timeoutMs: r.CANVAS_DROP_VERIFY_TIMEOUT_MS,
      settleMs: r.CANVAS_DROP_VERIFY_SETTLE_MS,
      maxRequests: r.CANVAS_DROP_VERIFY_MAX_REQUESTS,
      maxBytes: r.CANVAS_DROP_VERIFY_MAX_BYTES,
      maxConsoleErrors: r.CANVAS_DROP_VERIFY_MAX_CONSOLE_ERRORS,
      maxFailedRequests: r.CANVAS_DROP_VERIFY_MAX_FAILED_REQUESTS,
      maxTextChars: r.CANVAS_DROP_VERIFY_MAX_TEXT_CHARS,
      maxScreenshotBytes: r.CANVAS_DROP_VERIFY_MAX_SCREENSHOT_BYTES,
      concurrency: r.CANVAS_DROP_VERIFY_CONCURRENCY,
    },
  };
}
