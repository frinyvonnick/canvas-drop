import type { VerifyLimits } from "@canvas-drop/shared";
import { z } from "zod";

/**
 * Fork (snotra) V2: the gestures `verify_canvas` plays on a page, between its load and
 * the capture (spec of the specialised agents, « Les gestes sur une page »).
 *
 * A target is named by its visible text or by its accessible role and name, never by a
 * CSS selector nor code: the objects are strict, so any other field is refused. The
 * shape is checked by the tool's input schema; the caps of the configuration (count,
 * wait, fill length) by {@link stepsOverCaps}, before the browser opens.
 */

/**
 * Fixed bounds of the input schema, well past the caps a variable may set: a huge call is
 * refused while it is read, not after (V2 review m4). The caps of the configuration
 * (`maxSteps`, `maxFillChars`) stay the working limits.
 */
export const VERIFY_SCHEMA_MAX_STEPS = 100;
export const VERIFY_SCHEMA_MAX_FILL_CHARS = 10_000;

/** The longest target text or accessible name. */
export const VERIFY_MAX_TARGET_CHARS = 200;

/** The keys a `press` may use: a closed list. */
export const VERIFY_KEYS = [
  "Enter",
  "Tab",
  "Escape",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
] as const;

/** The accessible roles a target may name: those a person clicks or types into. */
export const VERIFY_TARGET_ROLES = [
  "button",
  "link",
  "checkbox",
  "radio",
  "switch",
  "textbox",
  "searchbox",
  "combobox",
  "option",
  "tab",
  "menuitem",
  "slider",
  "spinbutton",
  "heading",
] as const;

const targetText = z.string().min(1).max(VERIFY_MAX_TARGET_CHARS);

export const stepTargetSchema = z.union([
  z.object({ text: targetText.describe("Visible text of the element.") }).strict(),
  z
    .object({
      role: z.enum(VERIFY_TARGET_ROLES),
      name: targetText.describe("Accessible name of the element."),
    })
    .strict(),
]);

export const verifyStepSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("click"), target: stepTargetSchema }).strict(),
  z
    .object({
      action: z.literal("fill"),
      target: stepTargetSchema,
      value: z.string().max(VERIFY_SCHEMA_MAX_FILL_CHARS),
    })
    .strict(),
  z.object({ action: z.literal("press"), key: z.enum(VERIFY_KEYS) }).strict(),
  z.object({ action: z.literal("scroll"), direction: z.enum(["down", "up"]) }).strict(),
  z.object({ action: z.literal("wait"), ms: z.number().int().positive() }).strict(),
  z.object({ action: z.literal("read") }).strict(),
]);

export type VerifyStep = z.infer<typeof verifyStepSchema>;
export type VerifyStepTarget = z.infer<typeof stepTargetSchema>;

export const stepStatusSchema = z.enum(["ok", "target_not_found", "timed_out", "skipped"]);

export const stepResultSchema = z.object({
  action: z.enum(["click", "fill", "press", "scroll", "wait", "read"]),
  status: stepStatusSchema,
  text: z.string().optional().describe("For a read: the text shown. Untrusted page text."),
  untrusted: z.literal(true).optional(),
  navigationBlocked: z
    .literal(true)
    .optional()
    .describe("The gesture made the page try to leave its address: cut, the page stayed."),
  leftPage: z
    .literal(true)
    .optional()
    .describe(
      "The gesture left the page's address without a request to cut (about:blank, history.back()): the next gestures are skipped, no title nor capture (OFF_PAGE).",
    ),
});

export type VerifyStepResult = z.infer<typeof stepResultSchema>;

/** Why the gestures go past a cap of the configuration; null when they fit. */
export function stepsOverCaps(
  steps: readonly VerifyStep[],
  limits: Pick<VerifyLimits, "maxSteps" | "maxWaitMs" | "maxFillChars">,
): string | null {
  if (steps.length > limits.maxSteps) return `at most ${limits.maxSteps} gestures`;
  for (const step of steps) {
    if (step.action === "wait" && step.ms > limits.maxWaitMs) {
      return `a wait is at most ${limits.maxWaitMs} ms`;
    }
    if (step.action === "fill" && step.value.length > limits.maxFillChars) {
      return `a fill value is at most ${limits.maxFillChars} characters`;
    }
  }
  return null;
}
