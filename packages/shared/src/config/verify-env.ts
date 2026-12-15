import { z } from "zod";

/**
 * Fork (snotra) VC1: the settings of `verify_canvas`, read with the rest of the config.
 *
 * The tool has its own switch, `CANVAS_DROP_VERIFY` (off by default), independent of
 * `CANVAS_DROP_SCREENSHOTS`: turning verification on never starts the capture worker.
 * Each limit is a named constant a variable may override. `env.ts` only spreads
 * {@link VERIFY_ENV_SHAPE}, calls {@link checkVerifyEnv} and {@link verifyConfigOf}, so
 * the upstream schema keeps three fork lines.
 */

/** The whole call, browser launch included. Past it the run reports `timed_out`. */
export const VERIFY_TIMEOUT_MS = 20_000;
/** Wait after the `load` event, for late errors. */
export const VERIFY_SETTLE_MS = 1_500;
/** Requests past this count are cut (`budget`). */
export const VERIFY_MAX_REQUESTS = 200;
/** Bytes received past which later requests are cut (`budget`). */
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

// V2 (spec of the specialised agents, « Les gestes sur une page »): the gesture caps.
// The test pages of V2 (a timer: click, read, wait 2 s, read; a tracker: click, read)
// play in about 2.5 s; the caps leave room for a longer path and stay inside the call.
/** Gestures per call. More are refused before the browser opens. */
export const VERIFY_MAX_STEPS = 20;
/** How long one gesture waits for its target; past it, `target_not_found` or `timed_out`. */
export const VERIFY_STEP_TIMEOUT_MS = 2_000;
/** The longest `wait`. A longer one is refused before the browser opens. */
export const VERIFY_MAX_WAIT_MS = 5_000;
/** All the gestures of a call, inside VERIFY_TIMEOUT_MS. Past it, the rest is skipped. */
export const VERIFY_STEPS_TIMEOUT_MS = 10_000;
/** The longest text a `fill` may type. */
export const VERIFY_MAX_FILL_CHARS = 500;
/** Every text a `read` returns is cut to this length. */
export const VERIFY_MAX_READ_CHARS = 2_000;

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
  maxSteps: number;
  stepTimeoutMs: number;
  maxWaitMs: number;
  stepsTimeoutMs: number;
  maxFillChars: number;
  maxReadChars: number;
}

export interface VerifyConfig {
  enabled: boolean;
  limits: VerifyLimits;
  /** CDN hosts the page may read from (GET, HEAD). Empty: none. */
  cdnHosts: string[];
}

const positiveInt = (fallback: number) =>
  z
    .string()
    .optional()
    .transform((s) => (s === undefined || s === "" ? fallback : Number(s)))
    .refine((n) => Number.isInteger(n) && n >= 1, { message: "must be an integer >= 1" });

/** The verify variables, spread into the upstream schema. */
export const VERIFY_ENV_SHAPE = {
  CANVAS_DROP_VERIFY: z.enum(["on", "off"]).optional().default("off"),
  CANVAS_DROP_VERIFY_CDN_HOSTS: z.string().optional(),
  CANVAS_DROP_VERIFY_TIMEOUT_MS: positiveInt(VERIFY_TIMEOUT_MS),
  CANVAS_DROP_VERIFY_SETTLE_MS: positiveInt(VERIFY_SETTLE_MS),
  CANVAS_DROP_VERIFY_MAX_REQUESTS: positiveInt(VERIFY_MAX_REQUESTS),
  CANVAS_DROP_VERIFY_MAX_BYTES: positiveInt(VERIFY_MAX_BYTES),
  CANVAS_DROP_VERIFY_MAX_CONSOLE_ERRORS: positiveInt(VERIFY_MAX_CONSOLE_ERRORS),
  CANVAS_DROP_VERIFY_MAX_FAILED_REQUESTS: positiveInt(VERIFY_MAX_FAILED_REQUESTS),
  CANVAS_DROP_VERIFY_MAX_TEXT_CHARS: positiveInt(VERIFY_MAX_TEXT_CHARS),
  CANVAS_DROP_VERIFY_MAX_SCREENSHOT_BYTES: positiveInt(VERIFY_MAX_SCREENSHOT_BYTES),
  CANVAS_DROP_VERIFY_CONCURRENCY: positiveInt(VERIFY_CONCURRENCY),
  CANVAS_DROP_VERIFY_MAX_STEPS: positiveInt(VERIFY_MAX_STEPS),
  CANVAS_DROP_VERIFY_STEP_TIMEOUT_MS: positiveInt(VERIFY_STEP_TIMEOUT_MS),
  CANVAS_DROP_VERIFY_MAX_WAIT_MS: positiveInt(VERIFY_MAX_WAIT_MS),
  CANVAS_DROP_VERIFY_STEPS_TIMEOUT_MS: positiveInt(VERIFY_STEPS_TIMEOUT_MS),
  CANVAS_DROP_VERIFY_MAX_FILL_CHARS: positiveInt(VERIFY_MAX_FILL_CHARS),
  CANVAS_DROP_VERIFY_MAX_READ_CHARS: positiveInt(VERIFY_MAX_READ_CHARS),
};

type VerifyRaw = z.output<z.ZodObject<typeof VERIFY_ENV_SHAPE>>;

/** A bare lower-case host name: no scheme, path, port nor wildcard. */
const HOST_PATTERN =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** Space-separated host names. Returns the first bad entry, if any. */
export function parseVerifyCdnHosts(
  raw: string | undefined,
): { hosts: string[] } | { invalid: string } {
  const hosts = (raw ?? "").split(/\s+/).filter(Boolean);
  const invalid = hosts.find((host) => !HOST_PATTERN.test(host));
  return invalid === undefined ? { hosts: [...new Set(hosts)] } : { invalid };
}

/**
 * The hosts of `hosts` that no `https://` source of the page policy names. After T1
 * (`CANVAS_DROP_PAGE_CSP`), a non-empty answer refuses startup: the verifier may never
 * read beyond what a page may load.
 */
export function cdnHostsOutsidePolicy(hosts: readonly string[], pageCsp: string): string[] {
  const allowed = new Set(
    [...pageCsp.matchAll(/https:\/\/([a-z0-9.-]+)(?=[/\s;:]|$)/gi)].map((m) =>
      (m[1] ?? "").toLowerCase(),
    ),
  );
  return hosts.filter((host) => !allowed.has(host));
}

type Issue = { code: "custom"; path: string[]; message: string };

/**
 * Cross-field rules, called from the upstream `superRefine`. `pageCsp` is the page
 * policy of T1 when the merged branch has it; before T1 there is none to compare with.
 */
export function checkVerifyEnv(
  r: VerifyRaw & { NODE_ENV?: string; CANVAS_DROP_SCREENSHOTS_SANDBOX?: string },
  ctx: { addIssue(issue: Issue): void },
  pageCsp?: string,
): void {
  const cdn = parseVerifyCdnHosts(r.CANVAS_DROP_VERIFY_CDN_HOSTS);
  if ("invalid" in cdn) {
    ctx.addIssue({
      code: "custom",
      path: ["CANVAS_DROP_VERIFY_CDN_HOSTS"],
      message: `"${cdn.invalid}" is not a bare host name (no scheme, path, port nor wildcard)`,
    });
    return;
  }
  if (pageCsp?.trim()) {
    const outside = cdnHostsOutsidePolicy(cdn.hosts, pageCsp);
    if (outside.length > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["CANVAS_DROP_VERIFY_CDN_HOSTS"],
        message: `not allowed by CANVAS_DROP_PAGE_CSP: ${outside.join(" ")}`,
      });
    }
  }
  // V2: the gestures fit inside the call, and one wait or one target inside the gestures.
  if (r.CANVAS_DROP_VERIFY_STEPS_TIMEOUT_MS >= r.CANVAS_DROP_VERIFY_TIMEOUT_MS) {
    ctx.addIssue({
      code: "custom",
      path: ["CANVAS_DROP_VERIFY_STEPS_TIMEOUT_MS"],
      message: "must be less than CANVAS_DROP_VERIFY_TIMEOUT_MS",
    });
  }
  for (const key of [
    "CANVAS_DROP_VERIFY_MAX_WAIT_MS",
    "CANVAS_DROP_VERIFY_STEP_TIMEOUT_MS",
  ] as const) {
    if (r[key] > r.CANVAS_DROP_VERIFY_STEPS_TIMEOUT_MS) {
      ctx.addIssue({
        code: "custom",
        path: [key],
        message: "must not exceed CANVAS_DROP_VERIFY_STEPS_TIMEOUT_MS",
      });
    }
  }
  // The verifier runs pages a model wrote, next to the database and the secrets.
  if (
    r.CANVAS_DROP_VERIFY === "on" &&
    r.NODE_ENV === "production" &&
    r.CANVAS_DROP_SCREENSHOTS_SANDBOX !== "on"
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["CANVAS_DROP_SCREENSHOTS_SANDBOX"],
      message: "CANVAS_DROP_VERIFY=on in production requires CANVAS_DROP_SCREENSHOTS_SANDBOX=on",
    });
  }
}

/** The typed verify settings, after validation. */
export function verifyConfigOf(r: VerifyRaw): VerifyConfig {
  const cdn = parseVerifyCdnHosts(r.CANVAS_DROP_VERIFY_CDN_HOSTS);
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
      maxSteps: r.CANVAS_DROP_VERIFY_MAX_STEPS,
      stepTimeoutMs: r.CANVAS_DROP_VERIFY_STEP_TIMEOUT_MS,
      maxWaitMs: r.CANVAS_DROP_VERIFY_MAX_WAIT_MS,
      stepsTimeoutMs: r.CANVAS_DROP_VERIFY_STEPS_TIMEOUT_MS,
      maxFillChars: r.CANVAS_DROP_VERIFY_MAX_FILL_CHARS,
      maxReadChars: r.CANVAS_DROP_VERIFY_MAX_READ_CHARS,
    },
    cdnHosts: "hosts" in cdn ? cdn.hosts : [],
  };
}
