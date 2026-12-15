import { z } from "zod";
import { stepResultSchema } from "./steps.js";

/**
 * Fork (snotra) VC1: the shape `verify_canvas` returns, and the scrubbing every text
 * goes through before it leaves the tool.
 *
 * Everything read from the page (console messages, title, addresses) is untrusted
 * data. Every address loses its query and fragment. An embed entry address and the
 * `cdl1` / `cds1` tokens of T2 never come out, even when a page prints them itself.
 */

/** The embed entry route of T2 (`embed/frame-session.ts` on the snotra branch). */
export const EMBED_ENTRY_PATH = "/.well-known/canvas-drop/embed";
/** The link and session token prefixes of T2 (`embed/token.ts` on the snotra branch). */
const EMBED_TOKEN_PATTERN = /(?:cdl1|cds1)[A-Za-z0-9._~-]*/g;
const REDACTED = "[retiré]";
const ADDRESS_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>()`]+/gi;

export const blockReasonSchema = z.enum([
  "other_host",
  "write",
  "websocket",
  "navigation",
  "budget",
  "download",
]);

export const verifyReportSchema = z.object({
  url: z.string().describe("The page address, without query nor fragment."),
  status: z
    .enum(["ok", "errors", "load_failed", "timed_out"])
    .describe(
      "ok: no console error nor failed request. errors: some. load_failed: the page did not answer 200. timed_out: the time cap fell.",
    ),
  httpStatus: z.number().int().nullable(),
  loadError: z
    .enum(["EMBED_ENTRY_FAILED", "PAGE_LOAD_FAILED"])
    .nullable()
    .describe("With load_failed: a named code, never the browser's message."),
  title: z.string().describe("Untrusted page text."),
  durationMs: z.number().int().nonnegative(),
  consoleErrors: z.array(
    z.object({
      kind: z.enum(["console", "pageerror"]),
      text: z.string().describe("Untrusted page text."),
      source: z.string().optional(),
    }),
  ),
  failedRequests: z.array(
    z.object({
      url: z.string(),
      method: z.string(),
      status: z.number().int().nullable(),
      error: z.string().optional(),
    }),
  ),
  blocked: z
    .array(z.object({ host: z.string(), reason: blockReasonSchema, count: z.number().int() }))
    .describe("Cut by the verifier itself, not a fault of the page."),
  truncated: z.object({ consoleErrors: z.boolean(), failedRequests: z.boolean() }),
  screenshot: z
    .object({
      mimeType: z.literal("image/jpeg"),
      width: z.number().int(),
      height: z.number().int(),
      bytes: z.number().int(),
    })
    .nullable(),
  screenshotError: z
    .enum(["SCREENSHOT_TOO_LARGE", "SCREENSHOT_FAILED", "TIMED_OUT", "OFF_PAGE"])
    .nullable()
    .describe("Why screenshot is null. OFF_PAGE: the entry led elsewhere than the page."),
  steps: z
    .array(stepResultSchema)
    .optional()
    .describe(
      "V2: one result per gesture, in order. After a gesture that is not ok, the next ones are skipped. A read's text is untrusted page text.",
    ),
});

export type VerifyReport = z.infer<typeof verifyReportSchema>;

/** Origin and path only. An unreadable address is cut at its first `?` or `#`. */
export function scrubUrl(address: string): string {
  const url = URL.parse(address);
  // An embed entry address is dropped whole, not only its token.
  if (url?.pathname.startsWith(EMBED_ENTRY_PATH)) return REDACTED;
  const bare = url
    ? `${url.origin === "null" ? `${url.protocol}//${url.host}` : url.origin}${url.pathname}`
    : (address.split(/[?#]/, 1)[0] ?? "");
  return redact(bare);
}

function redact(text: string): string {
  return text.replace(EMBED_TOKEN_PATTERN, REDACTED).replaceAll(EMBED_ENTRY_PATH, REDACTED);
}

/** Scrub every address in a free text, redact the T2 secrets, cut to `maxChars`. */
export function scrubText(text: string, maxChars: number): string {
  const clean = redact(text.replace(ADDRESS_PATTERN, (address) => scrubUrl(address)));
  return clean.length > maxChars ? `${clean.slice(0, maxChars)}…` : clean;
}
