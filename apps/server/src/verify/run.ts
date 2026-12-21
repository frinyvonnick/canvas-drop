import type { VerifyLimits } from "@canvas-drop/shared";
import sharp from "sharp";
import { isPlatformPath } from "../http/canvas-host-guard.js";
import {
  type AllowedHosts,
  type BlockReason,
  classifyRequest,
  type RequestDecision,
} from "./network-gate.js";
import { scrubText, scrubUrl, type VerifyReport } from "./output.js";
import type { VerifyStep, VerifyStepResult, VerifyStepTarget } from "./steps.js";

/**
 * Fork (snotra) VC1: run one page in a fresh headless Chromium and report what a
 * person would meet: console errors, failed requests, and a JPEG of the viewport.
 *
 * A browser is launched for the call and closed after it (no idle Chromium on the
 * VPS). Every request of the browser context (page, frames, workers, popups) passes
 * the gate of `network-gate.ts`, plus two rules of its own: the main frame may not
 * leave the page's address once the page is reached (`navigation`: its origin, and in
 * path mode its path; V2), and a popup's
 * requests are cut the same way. A write the gate cuts is answered with an empty 204,
 * as if it had worked: the page goes on as a visitor's would, and nothing is written.
 * Any other cut request is aborted. WebSockets, dialogs, downloads and service workers
 * are refused. The page is the public address, as a visitor opens it: no capture token.
 *
 * VC2: a non-public page is opened with the caller's rights. The tool hands an entry link
 * of T2, made in memory for the caller. The browser opens it; the entry route sets the
 * frame cookie and answers 303 to the page, so the same navigation loads the page,
 * once. Nothing of the entry is reported: the listeners and the request budget start
 * with the page's own document request, after the redirect, when the token has left the
 * address. An entry that does not reach the page reads `EMBED_ENTRY_FAILED`, never
 * Playwright's message, which quotes the link; a page that fails after a good entry
 * reads `PAGE_LOAD_FAILED`. The gate holds from the start: a write is cut with the
 * caller's rights too.
 *
 * V2: the gestures of the call (`steps`) play after the load and its settle wait, before
 * the capture, through the same context and the same gate: a gesture that makes the page
 * write is cut like any write. Each gets a status; after one that is not `ok`, the next
 * are `skipped`. They share their own time cap, inside the call's.
 *
 * Structurally typed against the minimal Playwright surface it drives, like the
 * capture engine (`screenshots/capture.ts`), so the unit tests use a scripted page.
 */

/** Viewport of the capture, at density 1. */
export const VERIFY_VIEWPORT = { width: 1280, height: 800 } as const;
/** JPEG quality of the capture, then of the one retake when it is too big. */
export const VERIFY_JPEG_QUALITY = 75;
export const VERIFY_JPEG_RETRY_QUALITY = 50;
/**
 * How long the answer waits for the browser to close. The verification slot waits for
 * the close itself, through `closed`.
 */
export const VERIFY_CLOSE_TIMEOUT_MS = 5_000;
/** The status of the simulated answer to a cut write: empty, and a success. */
export const VERIFY_WRITE_ANSWER_STATUS = 204;
/**
 * Chromium's own log lines for a failed resource or a refused WebSocket: already in
 * failedRequests or blocked (every WebSocket is cut). A page policy refusal
 * ("Refused to load…") is kept: a visitor meets it too.
 */
const BROWSER_NETWORK_LOG = /^(?:Failed to load resource\b|WebSocket connection to '[^']*' failed)/;

// ── Minimal structural types (Playwright's Page, Context and Browser satisfy them) ──
export interface VerifyFrame {
  page(): unknown;
}
export interface VerifyRequest {
  url(): string;
  method(): string;
  isNavigationRequest(): boolean;
  /** Throws for a worker's request, which has no frame. */
  frame(): VerifyFrame;
  failure(): { errorText: string } | null;
  headerValue(name: string): Promise<string | null>;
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
  fulfill(options: { status: number; headers?: Record<string, string> }): Promise<void>;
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
/** V2: an element a gesture aims at, found by text or by role and name. */
export interface VerifyLocator {
  first(): VerifyLocator;
  filter(options: { visible: true }): VerifyLocator;
  waitFor(options: { state: "visible"; timeout: number }): Promise<void>;
  click(options: { timeout: number }): Promise<void>;
  fill(value: string, options: { timeout: number }): Promise<void>;
  innerText(options: { timeout: number }): Promise<string>;
}
export interface VerifyPage {
  url(): string;
  getByText(text: string): VerifyLocator;
  getByRole(role: string, options: { name: string }): VerifyLocator;
  /** Only ever `body`, for a read: never a selector from the caller. */
  locator(selector: "body"): VerifyLocator;
  keyboard: { press(key: string): Promise<void> };
  mouse: { wheel(deltaX: number, deltaY: number): Promise<void> };
  on(event: "console", handler: (message: VerifyConsoleMessage) => void): void;
  on(event: "pageerror", handler: (error: Error) => void): void;
  on(event: "response", handler: (response: VerifyResponse) => void): void;
  on(event: "requestfailed", handler: (request: VerifyRequest) => void): void;
  on(event: "requestfinished", handler: (request: VerifyRequest) => void): void;
  on(event: "request", handler: (request: VerifyRequest) => void): void;
  on(event: "dialog", handler: (dialog: { dismiss(): Promise<void> }) => void): void;
  on(event: "download", handler: (download: { url(): string }) => void): void;
  mainFrame(): VerifyFrame;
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
  bypassCSP: false;
}
export interface VerifyContext {
  newPage(): Promise<VerifyPage>;
  on(event: "page", handler: (page: { close(): Promise<void> }) => void): void;
  route(pattern: string, handler: (route: VerifyRoute) => unknown): Promise<void>;
  routeWebSocket(
    pattern: RegExp,
    handler: (socket: VerifyWebSocketRoute) => unknown,
  ): Promise<void>;
  close(): Promise<void>;
}
export interface VerifyBrowser {
  newContext(options: VerifyContextOptions): Promise<VerifyContext>;
  close(): Promise<void>;
}

/** The browser did not start: a fault of the instance, never of the page. */
export class VerifyLaunchError extends Error {
  override name = "VerifyLaunchError";
  /** `cause`: what the browser launch rejected with, for the server log only. */
  constructor(options?: { cause?: unknown }) {
    super("the verification browser could not start", options);
  }
}

/** The longest name or message of a launch failure the server log keeps. */
export const VERIFY_LAUNCH_CAUSE_MAX_CHARS = 1_000;
/** An absolute file path, Unix or Windows, that starts a word: never a web address. */
const FILE_PATH = /(^|[\s'"(=])(?:[A-Za-z]:[\\/]|\/)[^\s'")]*/g;

function cut(text: string): string {
  return text.length > VERIFY_LAUNCH_CAUSE_MAX_CHARS
    ? `${text.slice(0, VERIFY_LAUNCH_CAUSE_MAX_CHARS)}…`
    : text;
}

/**
 * Fork (snotra): why the browser did not start, fit for the server log. The name and the
 * message of the cause only (never its stack nor other fields), file paths hidden, both cut.
 * A launch opens no page, so its message carries no page data.
 */
export function launchFailureSummary(error: VerifyLaunchError): { name: string; message: string } {
  const cause = error.cause;
  const name = cause instanceof Error ? cause.name : "unknown";
  const message = cause instanceof Error ? cause.message : cause === undefined ? "" : String(cause);
  return { name: cut(name), message: cut(message.replace(FILE_PATH, "$1<path>")) };
}

export interface VerifyInput {
  /** The page address, resolved by the tool from the canvas id. */
  url: string;
  /**
   * VC2: the entry link of T2 the tool made for the caller, opened before the page.
   * Absent for a public page. Never reported, never logged.
   */
  entryUrl?: string;
  /** V2: the gestures to play after the load, already checked against the caps. */
  steps?: VerifyStep[];
  launch: () => Promise<VerifyBrowser>;
  allowed: AllowedHosts;
  limits: VerifyLimits;
  /** How long the answer waits for the close; {@link VERIFY_CLOSE_TIMEOUT_MS} by default. */
  closeTimeoutMs?: number;
}

export interface VerifyRunResult {
  report: VerifyReport;
  /** The JPEG, absent when it could not be taken or stayed too big. */
  image?: Uint8Array;
  /**
   * Settles once the browser is really closed, even when the answer stopped waiting
   * (a launch past the deadline, a slow close). The verification slot is held until then.
   */
  closed: Promise<void>;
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
      if (reason === "budget") requestsCapped = true;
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
      };
    },
    totals() {
      return { ...totals };
    },
  };
}

/** `file:line` of a stack's first frame that names an address, 1-based like an editor. */
function sourceOfStack(stack: string | undefined): string | undefined {
  const frame = stack?.match(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s)]+):(\d+):\d+/i);
  return frame ? `${frame[1]}:${frame[2]}` : undefined;
}

/** Same address, query and fragment aside: the entry landed on the page, not elsewhere. */
function sameDocument(address: string, expected: string): boolean {
  const landed = URL.parse(address);
  const target = URL.parse(expected);
  return (
    !!landed && !!target && landed.origin === target.origin && landed.pathname === target.pathname
  );
}

function hostOf(address: string): string {
  return URL.parse(address)?.hostname ?? "";
}

/** `promise`, or `fallback` once `ms` have passed. */
async function within<T, F>(promise: Promise<T>, ms: number, fallback: F): Promise<T | F> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<F>((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** CORS headers for a simulated answer to a cross-origin write, the page API's case. */
async function writeAnswerHeaders(request: VerifyRequest): Promise<Record<string, string>> {
  const origin = await request.headerValue("origin").catch(() => null);
  return origin
    ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" }
    : {};
}

export async function runVerify(input: VerifyInput): Promise<VerifyRunResult> {
  const { limits, allowed } = input;
  const started = performance.now();
  const remaining = () => Math.max(1, Math.ceil(started + limits.timeoutMs - performance.now()));
  const seen = collector(limits);
  const cut = new WeakSet<VerifyRequest>();
  let requests = 0;
  let bytes = 0;
  /** VC2 review m1: what the entry loads has a budget of its own, the same caps. */
  let entryRequests = 0;
  let entryBytes = 0;
  /** VC2 review m2: the entry led the main frame elsewhere than the page. */
  let offPage = false;
  /** V2: one result per gesture; `skipped` until played. */
  const stepResults: VerifyStepResult[] = (input.steps ?? []).map((step) => ({
    action: step.action,
    status: "skipped",
  }));
  let httpStatus: number | null = null;
  let loaded = false;
  /**
   * Listeners and the budget count nothing before the page's own document is requested:
   * the entry of VC2 is not seen. Without an entry, from the start.
   */
  let observing = !input.entryUrl;
  /** VC2: the navigation never reached the page itself (refused, failed, elsewhere). */
  let entryFailed = false;
  /** The document answered: from then on the main frame keeps the page's origin. */
  let reached = false;
  const pageAddress = URL.parse(input.url);
  /**
   * V2 review I1: in path mode every page shares the origin; the path tells them apart.
   * Review n2: in subdomain mode the page is its whole host, but the host guard answers
   * its platform paths itself (`/auth/login` with a 302 to the base host, a target the
   * route never sees). Those are not the page, compared decoded as Hono reads them; a
   * path that does not decode is not the page either.
   */
  const insidePage = (address: string) => {
    const target = URL.parse(address);
    if (!target || !pageAddress || target.origin !== pageAddress.origin) return false;
    if (!target.pathname.startsWith(pageAddress.pathname)) return false;
    const decoded = decodedPath(target.pathname);
    return decoded !== null && !isPlatformPath(decoded);
  };
  /** Main-frame navigations cut once the page is reached: a gesture reads it (V2). */
  let navigationsCut = 0;
  /** Requests answered 204 so the page stays where it is (V2). */
  const stays = new WeakSet<VerifyRequest>();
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
      bypassCSP: false,
    });
    const page = await context.newPage();
    // Any later page is a popup opened by the canvas: closed at once.
    context.on("page", (popup) => {
      if ((popup as unknown) !== page) void popup.close().catch(() => {});
    });
    // V2 review m3: the context refuses downloads; the report says one was tried.
    page.on("download", (download) => {
      if (observing) seen.block(hostOf(download.url()), "download");
    });
    page.on("dialog", (dialog) => {
      void dialog.dismiss().catch(() => {});
    });
    page.on("console", (message) => {
      if (!observing) return;
      if (message.type() !== "error" || BROWSER_NETWORK_LOG.test(message.text())) return;
      const { url, lineNumber } = message.location();
      seen.consoleError({
        kind: "console",
        text: message.text(),
        ...(url ? { source: `${scrubUrl(url)}:${lineNumber + 1}` } : {}),
      });
    });
    page.on("pageerror", (error) => {
      if (!observing) return;
      const source = sourceOfStack(error.stack);
      seen.consoleError({ kind: "pageerror", text: error.message, ...(source ? { source } : {}) });
    });
    page.on("response", (response) => {
      if (!observing) return;
      if (response.request().isNavigationRequest() && isMainFrame(response.request())) {
        reached = true;
      }
      if (response.status() >= 400) {
        seen.failedRequest({
          url: response.url(),
          method: response.request().method(),
          status: response.status(),
        });
      }
    });
    page.on("requestfailed", (request) => {
      if (!observing || cut.has(request)) return;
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
          const received = size.responseBodySize + size.responseHeadersSize;
          if (observing) bytes += received;
          else entryBytes += received;
        })
        .catch(() => {});
    });
    /** A worker's request has no frame; Playwright throws when asked for it. */
    const frameOf = (request: VerifyRequest) => {
      try {
        return request.frame();
      } catch {
        return undefined;
      }
    };
    const isMainFrame = (request: VerifyRequest) => frameOf(request) === page.mainFrame();
    // VC2: the entry's 303 led the main frame to the page itself; observe from here on.
    page.on("request", (request) => {
      if (
        !observing &&
        request.isNavigationRequest() &&
        isMainFrame(request) &&
        sameDocument(request.url(), input.url)
      ) {
        observing = true;
      }
    });
    const decide = (request: VerifyRequest): RequestDecision => {
      const host = hostOf(request.url());
      const frame = frameOf(request);
      // A popup lives in another page of the context: nothing of it goes out. Its first
      // navigation comes before its frame exists, so Playwright gives it no frame.
      if (
        (frame && (frame.page() as unknown) !== page) ||
        (!frame && request.isNavigationRequest())
      ) {
        return { allow: false, reason: "navigation", host };
      }
      if (
        reached &&
        request.isNavigationRequest() &&
        frame === page.mainFrame() &&
        !insidePage(request.url())
      ) {
        stays.add(request);
        return { allow: false, reason: "navigation", host };
      }
      // The entry (VC2) is not the page's: it counts in a budget of its own.
      const over = observing
        ? ++requests > limits.maxRequests || bytes > limits.maxBytes
        : ++entryRequests > limits.maxRequests || entryBytes > limits.maxBytes;
      if (over) return { allow: false, reason: "budget", host };
      return classifyRequest(allowed, { url: request.url(), method: request.method() });
    };
    await context.route("**/*", (route) => {
      const request = route.request();
      const decision = decide(request);
      if (decision.allow) return route.continue().catch(() => {});
      cut.add(request);
      if (observing) seen.block(decision.host, decision.reason);
      // V2: a 204 to the page's own navigation leaves it in place, not on an error page.
      if (stays.has(request)) {
        navigationsCut++;
        return route.fulfill({ status: VERIFY_WRITE_ANSWER_STATUS }).catch(() => {});
      }
      if (decision.reason === "write") {
        return writeAnswerHeaders(request)
          .then((headers) => route.fulfill({ status: VERIFY_WRITE_ANSWER_STATUS, headers }))
          .catch(() => {});
      }
      return route.abort("blockedbyclient").catch(() => {});
    });
    await context.routeWebSocket(/.*/, (socket) => {
      if (observing) seen.block(hostOf(socket.url()), "websocket");
      return socket.close().catch(() => {});
    });

    try {
      const response = await page.goto(input.entryUrl ?? input.url, {
        waitUntil: "load",
        timeout: remaining(),
      });
      httpStatus = response?.status() ?? null;
      // With an entry, the page counts only once the navigation reached it.
      loaded = httpStatus === 200 && observing;
    } catch {
      loaded = false;
    }
    entryFailed = !observing;
    // An entry that led elsewhere: nothing of that other page is shown.
    // V2 review I3: only a web page other than the entry and the page is « elsewhere »;
    // an unreachable entry leaves `about:blank` or an error page, captured as such.
    const landed = page.url();
    offPage =
      entryFailed &&
      !!input.entryUrl &&
      /^https?:/.test(landed) &&
      !sameDocument(landed, input.entryUrl) &&
      !sameDocument(landed, input.url);
    if (offPage) return;
    if (loaded) await page.waitForTimeout(limits.settleMs);
    if (loaded && input.steps?.length) {
      await playSteps(page, input.steps, stepResults, limits, remaining, {
        navigationsCut: () => navigationsCut,
        // Review n1: `about:blank` (a link, or history.back() to the first entry) is no
        // request, so the route above cannot cut it; the address tells it.
        leftPage: () => !insidePage(page.url()),
      });
      // The last gesture's navigation may land once it returned: checked once more.
      const last = stepResults.findLast((result) => result.status !== "skipped");
      if (last && !insidePage(page.url())) last.leftPage = true;
      // Nothing of the address a gesture led to is shown, like an entry that led elsewhere.
      offPage = stepResults.some((result) => result.leftPage);
      if (offPage) return;
    }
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
  const totals = seen.totals();
  // Closing the browser ends whatever the timed-out drive still awaits.
  running.catch(() => {});
  const closeWait = input.closeTimeoutMs ?? VERIFY_CLOSE_TIMEOUT_MS;
  let closed: Promise<void> = Promise.resolve();
  if (launching) {
    const opened = launching;
    // A launch still hanging past the deadline is closed whenever it ends.
    closed = opened.then(
      (browser) => browser.close().catch(() => {}),
      () => {},
    );
    let launchFailure: unknown;
    const launched = await within(
      opened.then(
        () => "launched" as const,
        (error: unknown) => {
          launchFailure = error;
          return "failed" as const;
        },
      ),
      closeWait,
      "pending" as const,
    );
    if (launched === "failed") throw new VerifyLaunchError({ cause: launchFailure });
    await within(closed, closeWait, undefined);
  }

  const image = !timedOut && typeof shot === "object" ? shot : undefined;
  const status: VerifyReport["status"] = timedOut
    ? "timed_out"
    : !loaded
      ? "load_failed"
      : totals.consoleErrors > 0 || totals.failedRequests > 0
        ? "errors"
        : "ok";
  const report: VerifyReport = {
    url: scrubUrl(input.url),
    status,
    httpStatus,
    loadError:
      status !== "load_failed" ? null : entryFailed ? "EMBED_ENTRY_FAILED" : "PAGE_LOAD_FAILED",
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
    screenshotError: offPage
      ? "OFF_PAGE"
      : timedOut
        ? "TIMED_OUT"
        : shot === "too_large"
          ? "SCREENSHOT_TOO_LARGE"
          : shot === "failed" || !image
            ? "SCREENSHOT_FAILED"
            : null,
  };
  if (input.steps?.length) report.steps = stepResults.map((result) => ({ ...result }));
  return image ? { report, image: image.image, closed } : { report, closed };
}

/** A path decoded as Hono's `c.req.path` reads it; null when it does not decode. */
function decodedPath(path: string): string | null {
  try {
    return decodeURI(path);
  } catch {
    return null;
  }
}

/** The element a gesture aims at: by visible text, or by accessible role and name. */
function locate(page: VerifyPage, target: VerifyStepTarget): VerifyLocator {
  return (
    "text" in target
      ? page.getByText(target.text)
      : page.getByRole(target.role, { name: target.name })
  )
    .filter({ visible: true })
    .first();
}

/**
 * V2: play the gestures in order, inside their own time cap and the call's. A result is
 * marked `timed_out` before its gesture runs, so one cut by the call's deadline reads
 * as such; it is overwritten when the gesture ends. After a gesture that is not `ok`,
 * the next stay `skipped`.
 */
async function playSteps(
  page: VerifyPage,
  steps: readonly VerifyStep[],
  results: VerifyStepResult[],
  limits: VerifyLimits,
  callLeft: () => number,
  watch: { navigationsCut: () => number; leftPage: () => boolean },
): Promise<void> {
  const deadline = performance.now() + limits.stepsTimeoutMs;
  const left = () => Math.min(Math.floor(deadline - performance.now()), callLeft());
  for (const [index, step] of steps.entries()) {
    const result = results[index];
    if (!result) return;
    // A gesture whose navigation landed after it returned: marked now, the rest skipped.
    const previous = results[index - 1];
    if (previous && watch.leftPage()) {
      previous.leftPage = true;
      return;
    }
    result.status = "timed_out";
    if (left() <= 0) return;
    const cutBefore = watch.navigationsCut();
    const outcome = await playStep(page, step, limits, left);
    result.status = outcome.status;
    if (watch.navigationsCut() > cutBefore) result.navigationBlocked = true;
    if (watch.leftPage()) {
      result.leftPage = true;
      return;
    }
    if (outcome.text !== undefined) {
      result.text = outcome.text;
      result.untrusted = true;
    }
    if (outcome.status !== "ok") return;
  }
}

async function playStep(
  page: VerifyPage,
  step: VerifyStep,
  limits: VerifyLimits,
  left: () => number,
): Promise<{ status: VerifyStepResult["status"]; text?: string }> {
  const budget = () => Math.max(1, Math.min(limits.stepTimeoutMs, left()));
  const timedOut = { status: "timed_out" as const };
  switch (step.action) {
    case "click":
    case "fill": {
      const element = locate(page, step.target);
      try {
        await element.waitFor({ state: "visible", timeout: budget() });
      } catch {
        return left() <= 0 ? timedOut : { status: "target_not_found" };
      }
      try {
        if (step.action === "click") await element.click({ timeout: budget() });
        else await element.fill(step.value, { timeout: budget() });
        return { status: "ok" };
      } catch (error) {
        // V2 review m1: an element that refuses the gesture (a fill on a button) is not
        // the target asked for; only a wait that ran out is `timed_out`.
        return error instanceof Error && error.name === "TimeoutError"
          ? timedOut
          : { status: "target_not_found" };
      }
    }
    case "press":
      return (await within(
        page.keyboard.press(step.key).then(
          () => true,
          () => false,
        ),
        budget(),
        false,
      ))
        ? { status: "ok" }
        : timedOut;
    case "scroll": {
      const delta = step.direction === "down" ? VERIFY_VIEWPORT.height : -VERIFY_VIEWPORT.height;
      return (await within(
        page.mouse.wheel(0, delta).then(
          () => true,
          () => false,
        ),
        budget(),
        false,
      ))
        ? { status: "ok" }
        : timedOut;
    }
    case "wait":
      if (step.ms > left()) return timedOut;
      await page.waitForTimeout(step.ms);
      return { status: "ok" };
    case "read":
      try {
        // The text a person sees, laid out: hidden elements and scripts left out.
        // biome-ignore lint/performance/useDomNodeTextContent: Playwright locator, not a DOM node.
        const text = await page.locator("body").innerText({ timeout: budget() });
        return { status: "ok", text: scrubText(text, limits.maxReadChars) };
      } catch {
        return timedOut;
      }
  }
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
