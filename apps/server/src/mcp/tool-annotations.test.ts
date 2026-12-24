import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it } from "vitest";
import type { DbClient } from "../db/factory.js";
import { DIALECTS, makeTestDb } from "../db/testing.js";
import { connectMcp, makeHarness, scenarioConfig } from "../integration/scenario-harness.js";
import { tool } from "./tool-descriptors.js";
import { TOOL_MIN_ROLE, type ToolName } from "./tool-roles.js";

// Fork (snotra): every tool carries the MCP tool annotations (spec 2025-11-25), so a host
// such as LibreChat can choose its default approval from them. Generated test key only.

const EMBED_ENV = {
  CANVAS_DROP_EMBED_SECRET: "embed-test-secret-0123456789abcdef-0123",
  CANVAS_DROP_EMBED_FRAME_ANCESTORS: "https://chat.example.dev",
};

/** The faults of one tool's annotations; empty when every hint the spec weighs is explicit. */
function annotationFaults(name: string, annotations: ToolAnnotations | undefined): string[] {
  if (!annotations) return [`${name}: no annotations`];
  const faults: string[] = [];
  if (typeof annotations.title !== "string" || annotations.title.trim() === "")
    faults.push(`${name}: no title`);
  if (typeof annotations.readOnlyHint !== "boolean") faults.push(`${name}: readOnlyHint implicit`);
  if (typeof annotations.openWorldHint !== "boolean")
    faults.push(`${name}: openWorldHint implicit`);
  if (annotations.readOnlyHint === false) {
    if (typeof annotations.destructiveHint !== "boolean")
      faults.push(`${name}: destructiveHint implicit on a tool that writes`);
    if (typeof annotations.idempotentHint !== "boolean")
      faults.push(`${name}: idempotentHint implicit on a tool that writes`);
  }
  return faults;
}

const declared = (name: ToolName) => tool(name)[1].annotations as ToolAnnotations;

describe("MCP tool annotations (fork snotra)", () => {
  it("declares every tool's hints explicitly, verify_canvas included", () => {
    const names = Object.keys(TOOL_MIN_ROLE) as ToolName[];
    expect(names.flatMap((name) => annotationFaults(name, declared(name)))).toEqual([]);
  });

  it("marks the witness tools by what their handler does", () => {
    expect(declared("delete_canvas")).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
    });
    expect(declared("get_canvas")).toMatchObject({ readOnlyHint: true });
    expect(declared("unpublish_canvas")).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    });
    // Adds only: a new canvas each call.
    expect(declared("create_canvas")).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
    });
    // Deletes nothing, but puts the link back online: as cautious as upstream.
    expect(declared("unarchive_canvas")).toMatchObject({
      destructiveHint: true,
      openWorldHint: true,
    });
    // A password hashes again and drops gated non-owners on each call.
    expect(declared("update_canvas")).toMatchObject({ idempotentHint: false });
    // Can lower an existing editor to viewer, and may mail the person.
    expect(declared("grant_access")).toMatchObject({
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    });
    expect(declared("regenerate_deploy_key")).toMatchObject({
      destructiveHint: true,
      idempotentHint: false,
    });
    expect(declared("verify_canvas")).toMatchObject({ readOnlyHint: true });
    expect(declared("create_embed_link")).toMatchObject({ readOnlyHint: true });
  });
});

describe.each(DIALECTS)(
  "MCP tool annotations, as a host lists them (fork snotra) [%s]",
  (dialect) => {
    let client: DbClient;
    afterEach(async () => {
      await client?.close();
    });

    it("lists every exposed tool with its explicit hints and a title", async () => {
      client = await makeTestDb(dialect);
      const h = makeHarness(client, { config: scenarioConfig(EMBED_ENV) });
      const owner = await h.repos.users.upsert({
        providerSub: "owner",
        email: "owner@example.com",
        name: "owner",
        isAdmin: false,
      });
      const { tools } = await (await connectMcp(h, { userId: owner.id })).listTools();
      expect(tools.length).toBeGreaterThan(0);
      expect(tools.flatMap((t) => annotationFaults(t.name, t.annotations))).toEqual([]);
      for (const t of tools) expect(t.annotations, t.name).toEqual(declared(t.name as ToolName));
    });
  },
);
