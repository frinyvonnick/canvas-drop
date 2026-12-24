import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, it, vi } from "vitest";

// Fork (snotra): the fork's annotations are at least as cautious as upstream's, tool by
// tool. With `applyToolAnnotations` turned off here, `tool()` hands back the annotations
// upstream wrote in tool-descriptors.ts; the fork's table is read apart.
vi.mock("./tool-annotations.js", async (importActual) => ({
  ...(await importActual<typeof import("./tool-annotations.js")>()),
  applyToolAnnotations: () => {},
}));

const { tool } = await import("./tool-descriptors.js");
const { TOOL_ANNOTATIONS } = await import("./tool-annotations.js");
const { TOOL_MIN_ROLE } = await import("./tool-roles.js");
type ToolName = keyof typeof TOOL_MIN_ROLE;

type Hint = "readOnlyHint" | "destructiveHint" | "openWorldHint";

/** Where the fork is knowingly less cautious than upstream, and why. */
const LESS_CAUTIOUS_THAN_UPSTREAM: Partial<Record<ToolName, { hint: Hint; reason: string }>> = {
  remove_canvas_alias: {
    hint: "openWorldHint",
    reason: "takes a link offline and mails no one: it exposes nothing to anyone new",
  },
};

/** The hints where the fork is less cautious than upstream for one tool. */
function lessCautious(upstream: ToolAnnotations, fork: ToolAnnotations): Hint[] {
  const faults: Hint[] = [];
  if (fork.readOnlyHint === true && upstream.readOnlyHint !== true) faults.push("readOnlyHint");
  if (upstream.destructiveHint === true && fork.destructiveHint !== true)
    faults.push("destructiveHint");
  if (upstream.openWorldHint === true && fork.openWorldHint !== true) faults.push("openWorldHint");
  return faults;
}

describe("MCP tool annotations against upstream (fork snotra)", () => {
  it("reads upstream's own annotations here, not the fork's", () => {
    expect(tool("get_canvas")[1].annotations).not.toHaveProperty("title");
  });

  it("is at least as cautious as upstream on every tool, but for the named exceptions", () => {
    const names = Object.keys(TOOL_MIN_ROLE) as ToolName[];
    expect(names).toHaveLength(65);
    const faults = names.flatMap((name) => {
      const upstream = tool(name)[1].annotations as ToolAnnotations;
      const allowed = LESS_CAUTIOUS_THAN_UPSTREAM[name]?.hint;
      return lessCautious(upstream, TOOL_ANNOTATIONS[name])
        .filter((hint) => hint !== allowed)
        .map((hint) => `${name}: ${hint}`);
    });
    expect(faults).toEqual([]);
  });

  it("keeps each named exception a real one", () => {
    for (const [name, exception] of Object.entries(LESS_CAUTIOUS_THAN_UPSTREAM)) {
      const upstream = tool(name as ToolName)[1].annotations as ToolAnnotations;
      expect(lessCautious(upstream, TOOL_ANNOTATIONS[name as ToolName]), name).toContain(
        exception?.hint,
      );
    }
  });
});
