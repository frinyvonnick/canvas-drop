import sharp from "sharp";
import type {
  VerifyBrowser,
  VerifyConsoleMessage,
  VerifyContext,
  VerifyPage,
  VerifyRequest,
  VerifyResponse,
} from "./run.js";

/**
 * A scripted stand-in for Playwright, in the shape `runVerify` drives. A scene lists
 * what the page does once loaded; the fake routes each request through the page's
 * gate exactly like Chromium, then emits the events a real page would.
 */

export type SceneStep =
  | { request: string; method?: string; status?: number; bytes?: number; netError?: string }
  | { console: string; type?: string; url?: string; line?: number }
  | { pageError: string; stack?: string }
  | { websocket: string }
  | { dialog: true }
  | { popup: true }
  | { navigate: string };

export interface Scene {
  /** Status of the page document; `null` makes navigation itself fail. */
  documentStatus?: number | null;
  title?: string;
  steps?: SceneStep[];
  /** Bytes returned by each successive screenshot call. */
  screenshots?: Uint8Array[];
  /** goto never settles: the deadline must fire. */
  hangOnLoad?: boolean;
}

export interface FakeTrace {
  launched: number;
  browserClosed: boolean;
  contextOptions: unknown;
  continued: string[];
  aborted: string[];
  websocketsClosed: string[];
  dialogsDismissed: number;
  popupsClosed: number;
  settleWaits: number[];
  screenshotQualities: number[];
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
  constructor(
    private readonly address: string,
    private readonly verb: string,
    private readonly navigation: boolean,
    readonly bytes: number,
    public errorText: string | null = null,
  ) {}
  url() {
    return this.address;
  }
  method() {
    return this.verb;
  }
  isNavigationRequest() {
    return this.navigation;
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
    websocketsClosed: [],
    dialogsDismissed: 0,
    popupsClosed: 0,
    settleWaits: [],
    screenshotQualities: [],
  };
  const handlers = new Map<string, Handler[]>();
  const emit = (event: string, arg: unknown) => {
    for (const handler of handlers.get(event) ?? []) (handler as (a: unknown) => unknown)(arg);
  };
  let gate: ((route: unknown) => unknown) | undefined;
  let socketGate: ((socket: unknown) => unknown) | undefined;
  const contextHandlers: Array<(page: { close(): Promise<void> }) => unknown> = [];
  const screenshots = [...(scene.screenshots ?? [])];

  /** Route one request through the page's gate; resolve whether it went out. */
  async function send(request: FakeRequest): Promise<boolean> {
    let decided: "continue" | "abort" | undefined;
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
    });
    if (decided !== "continue") {
      // Playwright hands the same Request object to the route and to its events.
      request.errorText = "net::ERR_BLOCKED_BY_CLIENT";
      emit("requestfailed", request);
      // Chromium also logs the cut resource, which is not the page's own error.
      emit(
        "console",
        consoleMessage(
          "Failed to load resource: net::ERR_BLOCKED_BY_CLIENT",
          "error",
          request.url(),
        ),
      );
      return false;
    }
    return true;
  }

  function consoleMessage(text: string, type: string, url = "", line = 0): VerifyConsoleMessage {
    return {
      type: () => type,
      text: () => text,
      location: () => ({ url, lineNumber: line, columnNumber: 0 }),
    };
  }

  async function play(step: SceneStep) {
    if ("request" in step) {
      const request = new FakeRequest(step.request, step.method ?? "GET", false, step.bytes ?? 100);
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
            `Failed to load resource: the server responded with a status of ${status}`,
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
    } else if ("dialog" in step) {
      emit("dialog", {
        dismiss: async () => {
          trace.dialogsDismissed++;
        },
      });
    } else if ("popup" in step) {
      for (const handler of contextHandlers)
        handler({
          close: async () => {
            trace.popupsClosed++;
          },
        });
    } else if ("navigate" in step) {
      await send(new FakeRequest(step.navigate, "GET", true, 0));
    }
  }

  function response(request: FakeRequest, status: number): VerifyResponse {
    return { status: () => status, url: () => request.url(), request: () => request };
  }

  const page: VerifyPage = {
    on(event: string, handler: Handler) {
      handlers.set(event, [...(handlers.get(event) ?? []), handler]);
    },
    async route(_pattern, handler) {
      gate = handler as (route: unknown) => unknown;
    },
    async routeWebSocket(_pattern, handler) {
      socketGate = handler as (socket: unknown) => unknown;
    },
    async goto(url) {
      if (scene.hangOnLoad) {
        for (const step of scene.steps ?? []) await play(step);
        return new Promise<never>(() => {});
      }
      const document = new FakeRequest(url, "GET", true, 1000);
      if (!(await send(document))) throw new Error("net::ERR_BLOCKED_BY_CLIENT");
      if (scene.documentStatus === null) throw new Error("net::ERR_CONNECTION_REFUSED");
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
      return screenshots.shift() ?? (await jpeg(1280, 800, options.quality));
    },
  };

  const context: VerifyContext = {
    async newPage() {
      return page;
    },
    on(_event, handler) {
      contextHandlers.push(handler);
    },
    async close() {},
  };

  const browser: VerifyBrowser = {
    async newContext(options) {
      trace.contextOptions = options;
      return context;
    },
    async close() {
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
