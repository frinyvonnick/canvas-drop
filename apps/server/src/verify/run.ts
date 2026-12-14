import sharp from "sharp";
import type { VerifyLimits } from "./config.js";
import { type AllowedHosts, type BlockReason, classifyRequest } from "./network-gate.js";
import { scrubText, scrubUrl, type VerifyReport } from "./output.js";

/**
 * Fork (snotra) VC1: run one page in a fresh headless Chromium and report what a
 * person would meet: console errors, failed requests, and a JPEG of the viewport.
 *
 * A browser is launched for the call and closed after it (no idle Chromium on the
 * VPS). Every request of the page passes the gate of `network-gate.ts`; WebSockets,
 * dialogs, popups, downloads and service workers are refused. The page is the public
 * address, as a visitor opens it: no cookie, no capture token.
 *
 * Structurally typed against the minimal Playwright surface it drives, like the
 * capture engine (`screenshots/capture.ts`), so the unit tests use a scripted page.
 */

/** Viewport of the capture, at density 1. */
export const VERIFY_VIEWPORT = { width: 1280, height: 800 } as const;
/** JPEG quality of the capture, then of the one retake when it is too big. */
export const VERIFY_JPEG_QUALITY = 75;
export const VERIFY_JPEG_RETRY_QUALITY = 50;
/** How long a browser close may take before its handle is dropped. */
export const VERIFY_CLOSE_TIMEOUT_MS = 5_000;
/** Chromium's own log line for a failed resource: already in failedRequests or blocked. */
const RESOURCE_FAILURE_LOG = "Failed to load resource";

// ── Minimal structural types (Playwright's Page, Context and Browser satisfy them) ──
export interface VerifyRequest {
  url(): string;
  method(): string;
  isNavigationRequest(): boolean;
  failure(): { errorText: string } | null;
  sizes(): Promise<{ responseBodySize: number; responseHeadersSize: number }>;
}
export interface VerifyResponse {
  status(): number;
  url(): string;
  request(): VerifyRequest;
}
export interface VerifyRoute {
  request(): VerifyRequest;
  continue(): Promise<void>;
  abort(errorCode?: string): Promise<void>;
}
export interface VerifyWebSocketRoute {
  url(): string;
  close(options?: { code?: number; reason?: string }): Promise<void>;
}
export interface VerifyConsoleMessage {
  type(): string;
  text(): string;
  location(): { url: string; lineNumber: number; columnNumber: number };
}
export interface VerifyPage {
  on(event: "console", handler: (message: VerifyConsoleMessage) => void): void;
  on(event: "pageerror", handler: (error: Error) => void): void;
  on(event: "response", handler: (response: VerifyResponse) => void): void;
  on(event: "requestfailed", handler: (request: VerifyRequest) => void): void;
  on(event: "requestfinished", handler: (request: VerifyRequest) => void): void;
  on(event: "dialog", handler: (dialog: { dismiss(): Promise<void> }) => void): void;
  route(pattern: string, handler: (route: VerifyRoute) => unknown): Promise<void>;
  routeWebSocket(
    pattern: RegExp,
    handler: (socket: VerifyWebSocketRoute) => unknown,
  ): Promise<void>;
  goto(
    url: string,
    options: { waitUntil: "load"; timeout: number },
  ): Promise<VerifyResponse | null>;
  waitForTimeout(ms: number): Promise<void>;
  title(): Promise<string>;
  screenshot(options: { type: "jpeg"; quality: number; timeout: number }): Promise<Uint8Array>;
}
export interface VerifyContextOptions {
  viewport: { width: number; height: number };
  deviceScaleFactor: number;
  serviceWorkers: "block";
  acceptDownloads: false;
}
export interface VerifyContext {
  newPage(): Promise<VerifyPage>;
  on(event: "page", handler: (page: { close(): Promise<void> }) => void): void;
  close(): Promise<void>;
}
export interface VerifyBrowser {
  newContext(options: VerifyContextOptions): Promise<VerifyContext>;
  close(): Promise<void>;
}

/** The browser did not start: a fault of the instance, never of the page. */
export class VerifyLaunchError extends Error {
  override name = "VerifyLaunchError";
  constructor() {
    super("the verification browser could not start");
  }
}

export interface VerifyInput {
  /** The public page address, resolved by the tool from the canvas id. */
  url: string;
  launch: () => Promise<VerifyBrowser>;
  allowed: AllowedHosts;
  limits: VerifyLimits;
}

export interface VerifyRunResult {
  report: VerifyReport;
  /** The JPEG, absent when it could not be taken or stayed too big. */
  image?: Uint8Array;
}

/** Everything the page shows during the run; read even after a timeout. */
function collector(limits: VerifyLimits) {
  const consoleErrors: VerifyReport["consoleErrors"] = [];
  const failedRequests: VerifyReport["failedRequests"] = [];
  const blocked = new Map<string, { host: string; reason: BlockReason; count: number }>();
  const totals = { consoleErrors: 0, failedRequests: 0 };
  let requestsCapped = false;
  const text = (value: string) => scrubText(value, limits.maxTextChars);
  return {
    consoleError(entry: VerifyReport["consoleErrors"][number]) {
      totals.consoleErrors++;
      if (consoleErrors.length < limits.maxConsoleErrors) {
        consoleErrors.push({
          kind: entry.kind,
          text: text(entry.text),
          ...(entry.source ? { source: text(entry.source) } : {}),
        });
      }
    },
    failedRequest(entry: VerifyReport["failedRequests"][number]) {
      totals.failedRequests++;
      if (failedRequests.length < limits.maxFailedRequests) {
        failedRequests.push({ ...entry, url: scrubUrl(entry.url) });
      }
    },
    block(host: string, reason: BlockReason) {
      if (reason === "request_limit") requestsCapped = true;
      const key = `${reason} ${host}`;
      const entry = blocked.get(key) ?? {
        host: scrubText(host, limits.maxTextChars),
        reason,
        count: 0,
      };
      entry.count++;
      blocked.set(key, entry);
    },
    text,
    snapshot() {
      return {
        consoleErrors: [...consoleErrors],
        failedRequests: [...failedRequests],
        blocked: [...blocked.values()].map((entry) => ({ ...entry })),
        truncated: {
          consoleErrors: totals.consoleErrors > consoleErrors.length,
          failedRequests: requestsCapped || totals.failedRequests > failedRequests.length,
        },
        totals: { ...totals },
      };
    },
  };
}

/** `file:line` of a stack's first frame that names an address, 1-based like an editor. */
function sourceOfStack(stack: string | undefined): string | undefined {
  const frame = stack?.match(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s)]+):(\d+):\d+/i);
  return frame ? `${frame[1]}:${frame[2]}` : undefined;
}

function hostOf(address: string): string {
  return URL.parse(address)?.hostname ?? "";
}

async function closeWithin(resource: { close(): Promise<void> }, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    resource.close().catch(() => {}),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]);
  clearTimeout(timer);
}

export async function runVerify(input: VerifyInput): Promise<VerifyRunResult> {
  const { limits, allowed } = input;
  const started = performance.now();
  const remaining = () => Math.max(1, Math.ceil(started + limits.timeoutMs - performance.now()));
  const seen = collector(limits);
  const cut = new WeakSet<VerifyRequest>();
  let requests = 0;
  let bytes = 0;
  let httpStatus: number | null = null;
  let loaded = false;
  let title = "";
  let shot:
    | { image: Uint8Array; width: number; height: number }
    | "too_large"
    | "failed"
    | undefined;

  let launching: Promise<VerifyBrowser> | undefined;
  const drive = async () => {
    launching = input.launch();
    const browser = await launching;
    const context = await browser.newContext({
      viewport: { ...VERIFY_VIEWPORT },
      deviceScaleFactor: 1,
      serviceWorkers: "block",
      acceptDownloads: false,
    });
    const page = await context.newPage();
    // Any later page is a popup opened by the canvas: closed at once.
    context.on("page", (popup) => {
      if ((popup as unknown) !== page) void popup.close().catch(() => {});
    });
    page.on("dialog", (dialog) => {
      void dialog.dismiss().catch(() => {});
    });
    page.on("console", (message) => {
      if (message.type() !== "error" || message.text().startsWith(RESOURCE_FAILURE_LOG)) return;
      const { url, lineNumber } = message.location();
      seen.consoleError({
        kind: "console",
        text: message.text(),
        ...(url ? { source: `${scrubUrl(url)}:${lineNumber + 1}` } : {}),
      });
    });
    page.on("pageerror", (error) => {
      const source = sourceOfStack(error.stack);
      seen.consoleError({ kind: "pageerror", text: error.message, ...(source ? { source } : {}) });
    });
    page.on("response", (response) => {
      if (response.status() >= 400) {
        seen.failedRequest({
          url: response.url(),
          method: response.request().method(),
          status: response.status(),
        });
      }
    });
    page.on("requestfailed", (request) => {
      if (cut.has(request)) return;
      seen.failedRequest({
        url: request.url(),
        method: request.method(),
        status: null,
        error: request.failure()?.errorText ?? "failed",
      });
    });
    page.on("requestfinished", (request) => {
      void request
        .sizes()
        .then((size) => {
          bytes += size.responseBodySize + size.responseHeadersSize;
        })
        .catch(() => {});
    });
    await page.route("**/*", (route) => {
      const request = route.request();
      requests++;
      const host = hostOf(request.url());
      const decision: { allow: true } | { allow: false; reason: BlockReason; host: string } =
        requests > limits.maxRequests
          ? { allow: false, reason: "request_limit", host }
          : bytes > limits.maxBytes
            ? { allow: false, reason: "byte_limit", host }
            : classifyRequest(allowed, { url: request.url(), method: request.method() });
      if (decision.allow) return route.continue().catch(() => {});
      cut.add(request);
      seen.block(decision.host, decision.reason);
      return route.abort("blockedbyclient").catch(() => {});
    });
    await page.routeWebSocket(/.*/, (socket) => {
      seen.block(hostOf(socket.url()), "websocket");
      return socket.close().catch(() => {});
    });

    try {
      const response = await page.goto(input.url, { waitUntil: "load", timeout: remaining() });
      httpStatus = response?.status() ?? null;
      loaded = httpStatus === 200;
    } catch {
      loaded = false;
    }
    if (loaded) await page.waitForTimeout(limits.settleMs);
    title = await page.title().catch(() => "");
    shot = await capture(page, limits, remaining);
  };

  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const running = drive();
  try {
    await Promise.race([
      running,
      new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          timedOut = true;
          resolve();
        }, limits.timeoutMs);
      }),
    ]);
  } catch {
    // A failure past the navigation (context, route) reads as a page that did not load.
  } finally {
    clearTimeout(timer);
  }
  const durationMs = Math.round(performance.now() - started);
  const snapshot = seen.snapshot();
  // Closing the browser ends whatever the timed-out drive still awaits.
  running.catch(() => {});
  if (launching) {
    const opened = launching;
    let wait: ReturnType<typeof setTimeout> | undefined;
    const browser = await Promise.race([
      opened.then(
        (handle) => handle,
        () => "failed" as const,
      ),
      new Promise<undefined>((resolve) => {
        wait = setTimeout(() => resolve(undefined), VERIFY_CLOSE_TIMEOUT_MS);
      }),
    ]);
    clearTimeout(wait);
    if (browser === "failed") throw new VerifyLaunchError();
    if (browser) await closeWithin(browser, VERIFY_CLOSE_TIMEOUT_MS);
    // A launch still hanging past the deadline is closed whenever it ends.
    else void opened.then((late) => closeWithin(late, VERIFY_CLOSE_TIMEOUT_MS)).catch(() => {});
  }

  const image = !timedOut && typeof shot === "object" ? shot : undefined;
  const status: VerifyReport["status"] = timedOut
    ? "timed_out"
    : !loaded
      ? "load_failed"
      : snapshot.totals.consoleErrors > 0 || snapshot.totals.failedRequests > 0
        ? "errors"
        : "ok";
  const report: VerifyReport = {
    url: scrubUrl(input.url),
    status,
    httpStatus,
    title: seen.text(title),
    durationMs,
    ...snapshot,
    screenshot: image
      ? {
          mimeType: "image/jpeg",
          width: image.width,
          height: image.height,
          bytes: image.image.length,
        }
      : null,
    ...(!timedOut && shot === "too_large"
      ? { screenshotError: "SCREENSHOT_TOO_LARGE" as const }
      : {}),
    ...(!timedOut && shot === "failed" ? { screenshotError: "SCREENSHOT_FAILED" as const } : {}),
  };
  return image ? { report, image: image.image } : { report };
}

/** The viewport as JPEG, retaken once at a lower quality when over the cap. */
async function capture(
  page: VerifyPage,
  limits: VerifyLimits,
  remaining: () => number,
): Promise<{ image: Uint8Array; width: number; height: number } | "too_large" | "failed"> {
  try {
    for (const quality of [VERIFY_JPEG_QUALITY, VERIFY_JPEG_RETRY_QUALITY]) {
      const image = await page.screenshot({ type: "jpeg", quality, timeout: remaining() });
      if (image.length <= limits.maxScreenshotBytes) {
        const { width, height } = await sharp(image).metadata();
        return {
          image,
          width: width ?? VERIFY_VIEWPORT.width,
          height: height ?? VERIFY_VIEWPORT.height,
        };
      }
    }
    return "too_large";
  } catch {
    return "failed";
  }
}
