import { loadConfig } from "@canvas-drop/shared";
import sharp from "sharp";
import type {
  VerifyBrowser,
  VerifyConsoleMessage,
  VerifyContext,
  VerifyFrame,
  VerifyLocator,
  VerifyPage,
  VerifyRequest,
  VerifyResponse,
} from "./run.js";
import { createVerifyRuntime, type VerifyRuntime } from "./runtime.js";
import type { VerifyStep } from "./steps.js";

/**
 * A scripted stand-in for Playwright, in the shape `runVerify` drives (the capture
 * workshop's `CapturePage`, widened to the context routes, WebSockets and events). A
 * scene lists what the page does once loaded; the fake routes each request through the
 * context's gate exactly like Chromium, then emits the events a real page would.
 */

export type SceneStep =
  | {
      request: string;
      method?: string;
      status?: number;
      bytes?: number;
      netError?: string;
      /** The request's `Origin` header, as a cross-origin fetch sends it. */
      origin?: string;
    }
  | { console: string; type?: string; url?: string; line?: number }
  | { pageError: string; stack?: string }
  | { websocket: string }
  | { dialog: true }
  | { popup: string }
  | { worker: string; method?: string }
  | { navigate: string }
  /** The main frame moves to this address with no request, like `about:blank` (review n1). */
  | { leaveTo: string }
  /** The page starts a download of this address (V2 review m3). */
  | { download: string };

export interface Scene {
  /**
   * The entry link of T2 (VC2). Absent: it answers 303 and the same navigation lands on
   * the page, which loads as `documentStatus` and plays the steps; like Playwright, the
   * redirected document does not pass the context's routes. A number: the entry answers
   * that status itself, no redirect. `null`: the entry navigation fails.
   */
  entryStatus?: number | null;
  /** What a refused entry's own page does (VC2 review, m1 and m3): its requests. */
  entrySteps?: SceneStep[];
  /** The entry's 303 leads elsewhere than the page (VC2 review, m2): that address. */
  entryLandsOn?: string;
  /**
   * V2 gestures. The targets the page shows, as `text:<text>` or `role:<role>:<name>`;
   * any other target is absent. A target listed in `stuckTargets` is found but never
   * takes a click. `onAction` plays steps after a gesture, keyed `<action> <target>`
   * (`click text:Démarrer`), `press <key>` or `scroll <direction>`. `reads` are the
   * successive texts a `read` sees (the last one repeats).
   */
  targets?: string[];
  stuckTargets?: string[];
  /** Found, but refuse the gesture at once, like a fill on a button (V2 review m1). */
  refusingTargets?: string[];
  /** The keyboard and the mouse wheel throw, like a closed page (V2 review m6). */
  brokenInput?: boolean;
  onAction?: Record<string, SceneStep[]>;
  reads?: string[];
  /** Status of the page document; `null` makes navigation itself fail. */
  documentStatus?: number | null;
  title?: string;
  steps?: SceneStep[];
  /** Bytes returned by each successive screenshot call. */
  screenshots?: Uint8Array[];
  /** goto never settles: the deadline must fire. */
  hangOnLoad?: boolean;
  /** The browser's close settles only once this does. */
  closeGate?: Promise<void>;
}

export interface FakeTrace {
  launched: number;
  browserClosed: boolean;
  contextOptions: unknown;
  continued: string[];
  aborted: string[];
  fulfilled: Array<{ request: string; status: number; headers: Record<string, string> }>;
  websocketsClosed: string[];
  dialogsDismissed: number;
  popupsClosed: number;
  settleWaits: number[];
  screenshotQualities: number[];
  /** V2: the gestures the page took, in order, the screenshots included as `screenshot`. */
  actions: string[];
  /** V2 review I2: how each target was narrowed, e.g. `text:Go filter(visible) first`. */
  locatorChains: string[];
}

/** A verifier whose browser plays `scene`, recording the addresses it opened. */
export function fakeVerifyRuntime(
  scene: Scene = {},
  env: Record<string, string> = {},
): VerifyRuntime & { opened: string[]; entered: string[]; gestures: VerifyStep[][] } {
  const opened: string[] = [];
  /** Entry links the tool handed over (VC2); kept here only, like the tool's memory. */
  const entered: string[] = [];
  /** The gestures each run received (V2). */
  const gestures: VerifyStep[][] = [];
  const runtime = createVerifyRuntime({
    baseUrl: "https://canvases.example.com",
    verify: loadConfig({ CANVAS_DROP_VERIFY: "on", ...env }).verify,
    launch: () => fakeBrowser(scene).launch(),
  });
  return {
    ...runtime,
    opened,
    entered,
    gestures,
    run: (url, options = {}) => {
      opened.push(url);
      if (options.entryUrl) entered.push(options.entryUrl);
      if (options.steps) gestures.push(options.steps);
      return runtime.run(url, options);
    },
  };
}

export async function jpeg(width = 1280, height = 800, quality = 75): Promise<Uint8Array> {
  return new Uint8Array(
    await sharp({ create: { width, height, channels: 3, background: "#3a7" } })
      .jpeg({ quality })
      .toBuffer(),
  );
}

type Handler = (arg: never) => unknown;

class FakeRequest implements VerifyRequest {
  errorText: string | null = null;
  constructor(
    private readonly address: string,
    private readonly verb: string,
    private readonly navigation: boolean,
    private readonly owner: VerifyFrame | null,
    readonly bytes: number,
    private readonly origin?: string,
  ) {}
  async headerValue(name: string) {
    return name.toLowerCase() === "origin" ? (this.origin ?? null) : null;
  }
  url() {
    return this.address;
  }
  method() {
    return this.verb;
  }
  isNavigationRequest() {
    return this.navigation;
  }
  frame(): VerifyFrame {
    // Playwright throws for a worker's request: it has no frame.
    if (!this.owner) throw new Error("Request has no frame (worker)");
    return this.owner;
  }
  failure() {
    return this.errorText ? { errorText: this.errorText } : null;
  }
  async sizes() {
    return { responseBodySize: this.bytes, responseHeadersSize: 0 };
  }
}

export function fakeBrowser(scene: Scene): {
  launch: () => Promise<VerifyBrowser>;
  trace: FakeTrace;
} {
  const trace: FakeTrace = {
    launched: 0,
    browserClosed: false,
    contextOptions: undefined,
    continued: [],
    aborted: [],
    fulfilled: [],
    websocketsClosed: [],
    dialogsDismissed: 0,
    popupsClosed: 0,
    settleWaits: [],
    screenshotQualities: [],
    actions: [],
    locatorChains: [],
  };
  const handlers = new Map<string, Handler[]>();
  const emit = (event: string, arg: unknown) => {
    for (const handler of handlers.get(event) ?? []) (handler as (a: unknown) => unknown)(arg);
  };
  let gate: ((route: unknown) => unknown) | undefined;
  let socketGate: ((socket: unknown) => unknown) | undefined;
  const contextHandlers: Array<(page: unknown) => unknown> = [];
  const screenshots = [...(scene.screenshots ?? [])];

  function consoleMessage(text: string, type: string, url = "", line = 0): VerifyConsoleMessage {
    return {
      type: () => type,
      text: () => text,
      location: () => ({ url, lineNumber: line, columnNumber: 0 }),
    };
  }

  /**
   * Route one request through the context's gate; resolve whether it went out. A
   * fulfilled request is answered by the gate itself, with its response events.
   */
  async function send(request: FakeRequest): Promise<boolean> {
    emit("request", request);
    let decided: "continue" | "abort" | "fulfill" | undefined;
    let answered = 0;
    await gate?.({
      request: () => request,
      continue: async () => {
        decided = "continue";
        trace.continued.push(`${request.method()} ${request.url()}`);
      },
      abort: async () => {
        decided = "abort";
        trace.aborted.push(`${request.method()} ${request.url()}`);
      },
      fulfill: async (options: { status: number; headers?: Record<string, string> }) => {
        decided = "fulfill";
        answered = options.status;
        trace.fulfilled.push({
          request: `${request.method()} ${request.url()}`,
          status: options.status,
          headers: options.headers ?? {},
        });
      },
    });
    if (decided === "continue") return true;
    if (decided === "fulfill") {
      emit("response", response(request, answered));
      emit("requestfinished", request);
      return false;
    }
    // Playwright hands the same Request object to the route and to its events, and
    // Chromium logs the cut resource, which is not the page's own error.
    request.errorText = "net::ERR_FAILED";
    emit("requestfailed", request);
    emit(
      "console",
      consoleMessage("Failed to load resource: net::ERR_FAILED", "error", request.url()),
    );
    return false;
  }

  function response(request: FakeRequest, status: number): VerifyResponse {
    return { status: () => status, url: () => request.url(), request: () => request };
  }

  let page: VerifyPage;
  let currentUrl = "about:blank";
  const reads = [...(scene.reads ?? [])];
  /** A gesture target: present, stuck, or absent (its wait for it times out). */
  function locator(key: string, chain = key): VerifyLocator {
    const present = scene.targets?.includes(key) ?? false;
    const stuck = scene.stuckTargets?.includes(key) ?? false;
    const act = async (action: string, timeout: number) => {
      if (stuck) {
        await new Promise((resolve) => setTimeout(resolve, timeout));
        throw Object.assign(new Error(`Timeout ${timeout}ms exceeded on ${key}`), {
          name: "TimeoutError",
        });
      }
      if (scene.refusingTargets?.includes(key)) {
        throw new Error(`Error: ${key} is not an <input>, <textarea> or <select> element`);
      }
      trace.actions.push(`${action} ${key}`);
      for (const step of scene.onAction?.[`${action} ${key}`] ?? []) await play(step);
    };
    return {
      first: () => locator(key, `${chain} first`),
      filter: () => locator(key, `${chain} filter(visible)`),
      async waitFor(options) {
        trace.locatorChains.push(chain);
        if (!present && !stuck) {
          await new Promise((resolve) => setTimeout(resolve, options.timeout));
          throw new Error(`Timeout ${options.timeout}ms exceeded waiting for ${key}`);
        }
      },
      click: (options) => act("click", options.timeout),
      fill: (value, options) => act(`fill(${value})`, options.timeout),
      async innerText() {
        return "";
      },
    };
  }
  const mainFrame: VerifyFrame = { page: () => page };

  async function play(step: SceneStep) {
    if ("request" in step) {
      const request = new FakeRequest(
        step.request,
        step.method ?? "GET",
        false,
        mainFrame,
        step.bytes ?? 100,
        step.origin,
      );
      if (!(await send(request))) return;
      if (step.netError) {
        request.errorText = step.netError;
        emit("requestfailed", request);
        return;
      }
      const status = step.status ?? 200;
      emit("response", response(request, status));
      emit("requestfinished", request);
      if (status >= 400) {
        emit(
          "console",
          consoleMessage(
            `Failed to load resource: the server responded with a status of ${status} ()`,
            "error",
            step.request,
          ),
        );
      }
    } else if ("console" in step) {
      emit("console", consoleMessage(step.console, step.type ?? "error", step.url, step.line));
    } else if ("pageError" in step) {
      const error = new Error(step.pageError);
      error.stack = step.stack ?? `Error: ${step.pageError}`;
      emit("pageerror", error);
    } else if ("websocket" in step) {
      await socketGate?.({
        url: () => step.websocket,
        close: async () => {
          trace.websocketsClosed.push(step.websocket);
        },
      });
      emit(
        "console",
        consoleMessage(`WebSocket connection to '${step.websocket}' failed: `, "error"),
      );
    } else if ("dialog" in step) {
      emit("dialog", {
        dismiss: async () => {
          trace.dialogsDismissed++;
        },
      });
    } else if ("popup" in step) {
      const popup = {
        close: async () => {
          trace.popupsClosed++;
        },
      };
      for (const handler of contextHandlers) handler(popup);
      // Like Playwright, the popup's first navigation has no frame yet.
      await send(new FakeRequest(step.popup, "GET", true, null, 0));
      // Then a resource of the popup, in a frame of the popup's page.
      await send(new FakeRequest(`${step.popup}/app.js`, "GET", false, { page: () => popup }, 0));
    } else if ("worker" in step) {
      await send(new FakeRequest(step.worker, step.method ?? "GET", false, null, 0));
    } else if ("navigate" in step) {
      await send(new FakeRequest(step.navigate, "GET", true, mainFrame, 0));
    } else if ("leaveTo" in step) {
      currentUrl = step.leaveTo;
    } else if ("download" in step) {
      emit("download", { url: () => step.download });
    }
  }

  page = {
    on(event: string, handler: Handler) {
      handlers.set(event, [...(handlers.get(event) ?? []), handler]);
    },
    mainFrame: () => mainFrame,
    url: () => currentUrl,
    getByText: (text) => locator(`text:${text}`),
    getByRole: (role, options) => locator(`role:${role}:${options.name}`),
    locator: () => ({
      first() {
        return this;
      },
      filter() {
        return this;
      },
      async waitFor() {},
      async click() {},
      async fill() {},
      async innerText() {
        trace.actions.push("read");
        const text = reads.length > 1 ? reads.shift() : reads[0];
        return text ?? "";
      },
    }),
    keyboard: {
      async press(key) {
        if (scene.brokenInput) throw new Error("Target page, context or browser has been closed");
        trace.actions.push(`press ${key}`);
        for (const step of scene.onAction?.[`press ${key}`] ?? []) await play(step);
      },
    },
    mouse: {
      async wheel(_x, y) {
        if (scene.brokenInput) throw new Error("Target page, context or browser has been closed");
        const direction = y > 0 ? "down" : "up";
        trace.actions.push(`scroll ${direction}`);
        for (const step of scene.onAction?.[`scroll ${direction}`] ?? []) await play(step);
      },
    },
    async goto(url) {
      if (scene.hangOnLoad) {
        for (const step of scene.steps ?? []) await play(step);
        return new Promise<never>(() => {});
      }
      let document = new FakeRequest(url, "GET", true, mainFrame, 1000);
      if (!(await send(document))) throw new Error(`net::ERR_FAILED at ${url}`);
      if (url.includes(".well-known/canvas-drop/embed")) {
        if (scene.entryStatus === null) throw new Error(`net::ERR_CONNECTION_REFUSED at ${url}`);
        if (scene.entryStatus !== undefined) {
          const refused = response(document, scene.entryStatus);
          emit("response", refused);
          for (const step of scene.entrySteps ?? []) await play(step);
          return refused;
        }
        // The entry route's 303: the same navigation goes on to the page's own address.
        emit("response", response(document, 303));
        document = new FakeRequest(
          scene.entryLandsOn ?? url.replace(/\.well-known\/canvas-drop\/embed.*$/, ""),
          "GET",
          true,
          mainFrame,
          1000,
        );
        emit("request", document);
      }
      currentUrl = document.url();
      if (scene.documentStatus === null) throw new Error(`net::ERR_CONNECTION_REFUSED at ${url}`);
      const status = scene.documentStatus ?? 200;
      const answer = response(document, status);
      emit("response", answer);
      emit("requestfinished", document);
      for (const step of scene.steps ?? []) await play(step);
      return answer;
    },
    async waitForTimeout(ms) {
      trace.settleWaits.push(ms);
    },
    async title() {
      return scene.title ?? "";
    },
    async screenshot(options) {
      trace.screenshotQualities.push(options.quality);
      trace.actions.push("screenshot");
      return screenshots.shift() ?? (await jpeg(1280, 800, options.quality));
    },
  };

  const context: VerifyContext = {
    async newPage() {
      return page;
    },
    on(_event, handler) {
      contextHandlers.push(handler as (page: unknown) => unknown);
    },
    async route(_pattern, handler) {
      gate = handler as (route: unknown) => unknown;
    },
    async routeWebSocket(_pattern, handler) {
      socketGate = handler as (socket: unknown) => unknown;
    },
    async close() {},
  };

  const browser: VerifyBrowser = {
    async newContext(options) {
      trace.contextOptions = options;
      return context;
    },
    async close() {
      await scene.closeGate;
      trace.browserClosed = true;
    },
  };

  return {
    trace,
    launch: async () => {
      trace.launched++;
      return browser;
    },
  };
}
