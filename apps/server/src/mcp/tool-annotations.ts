import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import type { ToolName } from "./tool-roles.js";

/**
 * Fork (snotra): the MCP tool annotations of every tool, one table (spec 2025-11-25,
 * `ToolAnnotations`). A host such as LibreChat chooses its default approval from them, so
 * each hint follows what the handler really does:
 *  - `readOnlyHint` is always explicit;
 *  - a tool that writes says `destructiveHint` (deletes, overwrites, unpublishes, lowers or
 *    removes an access, rotates a key: true; adds only: false, unless it widens an access)
 *    and `idempotentHint` (a second identical call has no further effect);
 *  - `openWorldHint` is true when the call can expose content beyond the people already on
 *    the canvas (publication, a live link, a cover on the signed-out card), mail someone,
 *    or let the page reach outside hosts (capabilities), and for `verify_canvas`, whose
 *    browser loads the CDN hosts a page uses.
 *  - never less cautious than upstream, but for the exceptions that
 *    `tool-annotations.upstream.test.ts` names with their reason.
 *
 * Hints only: authorization and every mutation check stay in the handlers.
 * `tool-descriptors.ts` applies this table once, at load (`applyToolAnnotations`).
 */

type WriteHints = { destructive: boolean; idempotent: boolean; openWorld: boolean };

const read = (title: string, openWorld = false): ToolAnnotations => ({
  title,
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: openWorld,
});

const write = (title: string, hints: WriteHints): ToolAnnotations => ({
  title,
  readOnlyHint: false,
  destructiveHint: hints.destructive,
  idempotentHint: hints.idempotent,
  openWorldHint: hints.openWorld,
});

export const TOOL_ANNOTATIONS = {
  // Identity, discovery and reads.
  whoami: read("Who am I"),
  choose_canvas: read("Choose a canvas"),
  list_canvas_connections: read("List canvas connections"),
  list_canvases: read("List my canvases"),
  list_pins: read("List pins"),
  search_canvases: read("Search canvases"),
  list_shared_canvases: read("List shared canvases"),
  get_canvas: read("Get canvas"),
  inspect_version: read("Inspect a version"),
  list_versions: read("List versions"),
  preview_version_prune: read("Preview version pruning"),
  get_canvas_file: read("Get a live file"),
  get_canvas_usage: read("Get canvas usage"),
  get_link_card: read("Get the link card"),
  search_people: read("Search people"),
  explain_access: read("Explain an access"),
  list_access: read("List access"),
  list_teams: read("List teams"),
  list_team_members: read("List team members"),
  read_draft_file: read("Read a draft file"),
  create_embed_link: read("Create an embed link"),
  verify_canvas: read("Verify a canvas in a browser", true),

  // Writes that add only.
  review_canvas: write("Review draft changes", {
    destructive: false,
    idempotent: true,
    openWorld: false,
  }),
  get_draft: write("Get the draft", { destructive: false, idempotent: true, openWorld: false }),
  create_canvas: write("Create a canvas", {
    destructive: false,
    idempotent: false,
    openWorld: false,
  }),
  clone_canvas: write("Clone a canvas", {
    destructive: false,
    idempotent: false,
    openWorld: false,
  }),
  create_team: write("Create a team", { destructive: false, idempotent: false, openWorld: false }),
  begin_deploy: write("Begin a staged deploy", {
    destructive: false,
    idempotent: false,
    openWorld: false,
  }),
  add_files: write("Stage deploy files", {
    destructive: false,
    idempotent: true,
    openWorld: false,
  }),
  add_canvas_alias: write("Add a canvas alias", {
    destructive: false,
    idempotent: true,
    openWorld: true,
  }),

  // Writes that overwrite, remove or take offline.
  // unarchive_canvas and add_team_member delete nothing, but widen an access (a link back
  // online, a member who sees every canvas of the team). A host may weigh only readOnlyHint
  // and destructiveHint to choose its approval: they stay destructive, as upstream has them.
  unarchive_canvas: write("Unarchive a canvas", {
    destructive: true,
    idempotent: true,
    openWorld: true,
  }),
  add_team_member: write("Add a team member", {
    destructive: true,
    idempotent: false,
    openWorld: true,
  }),
  update_pin: write("Pin, unpin or move a pin", {
    destructive: true,
    idempotent: false,
    openWorld: false,
  }),
  prune_versions: write("Prune versions", {
    destructive: true,
    idempotent: true,
    openWorld: false,
  }),
  delete_version: write("Delete a version", {
    destructive: true,
    idempotent: true,
    openWorld: false,
  }),
  unpublish_canvas: write("Unpublish a canvas", {
    destructive: true,
    idempotent: true,
    openWorld: false,
  }),
  archive_canvas: write("Archive a canvas", {
    destructive: true,
    idempotent: true,
    openWorld: false,
  }),
  delete_canvas: write("Delete a canvas", {
    destructive: true,
    idempotent: true,
    openWorld: false,
  }),
  remove_canvas_alias: write("Remove a canvas alias", {
    destructive: true,
    idempotent: true,
    openWorld: false,
  }),
  revoke_access: write("Revoke an access", {
    destructive: true,
    idempotent: true,
    openWorld: false,
  }),
  rename_team: write("Rename a team", { destructive: true, idempotent: true, openWorld: false }),
  delete_team: write("Delete a team", { destructive: true, idempotent: true, openWorld: false }),
  remove_team_member: write("Remove a team member", {
    destructive: true,
    idempotent: true,
    openWorld: false,
  }),
  cancel_team_invite: write("Cancel a team invite", {
    destructive: true,
    idempotent: true,
    openWorld: false,
  }),
  import_draft: write("Import into the draft", {
    destructive: true,
    idempotent: false,
    openWorld: false,
  }),
  write_draft_file: write("Write a draft file", {
    destructive: true,
    idempotent: true,
    openWorld: false,
  }),
  delete_draft_file: write("Delete a draft file", {
    destructive: true,
    idempotent: true,
    openWorld: false,
  }),
  rename_draft_file: write("Rename a draft file", {
    destructive: true,
    idempotent: true,
    openWorld: false,
  }),
  restore_draft_file: write("Restore a draft file", {
    destructive: true,
    idempotent: true,
    openWorld: false,
  }),
  restore_draft: write("Restore the draft", {
    destructive: true,
    idempotent: true,
    openWorld: false,
  }),

  // Writes that overwrite and can expose content or mail someone.
  regenerate_deploy_key: write("Regenerate the deploy key", {
    destructive: true,
    idempotent: false,
    openWorld: true, // mails the owner (notifyOwnerOfKeyRegen)
  }),
  confirm_publication: write("Confirm a publication", {
    destructive: true,
    idempotent: false,
    openWorld: true,
  }),
  deploy_canvas: write("Deploy a full replacement", {
    destructive: true,
    idempotent: false,
    openWorld: true,
  }),
  finalize_deploy: write("Finalize a staged deploy", {
    destructive: true,
    idempotent: false,
    openWorld: true,
  }),
  publish_changes: write("Publish live changes", {
    destructive: true,
    idempotent: true,
    openWorld: true,
  }),
  publish_draft: write("Publish the draft", {
    destructive: true,
    idempotent: false,
    openWorld: true,
  }),
  rollback_canvas: write("Roll back to a version", {
    destructive: true,
    idempotent: true,
    openWorld: true,
  }),
  set_capabilities: write("Set capabilities", {
    destructive: true,
    idempotent: true,
    openWorld: true,
  }),
  set_canvas_slug: write("Change the canvas slug", {
    destructive: true,
    idempotent: false,
    openWorld: true,
  }),
  update_canvas: write("Update canvas settings", {
    destructive: true,
    idempotent: false, // a password hashes again and drops gated non-owners each call
    openWorld: true,
  }),
  set_canvas_preview: write("Set the canvas cover", {
    destructive: true,
    idempotent: true,
    openWorld: true,
  }),
  grant_access: write("Grant access", { destructive: true, idempotent: false, openWorld: true }),
  invite_to_canvas: write("Invite to a canvas", {
    destructive: true,
    idempotent: false,
    openWorld: true,
  }),
  set_access_role: write("Change an access role", {
    destructive: true,
    idempotent: true,
    openWorld: true, // mails the person and may mail the owner (people-service.ts)
  }),
  transfer_canvas: write("Transfer ownership", {
    destructive: true,
    idempotent: true,
    openWorld: true, // mails the new owner (notifyOwnershipReceived)
  }),
} satisfies Record<ToolName, ToolAnnotations>;

/** Give every descriptor its annotations from the table, once, before any registration. */
export function applyToolAnnotations(
  descriptors: Record<ToolName, { annotations: ToolAnnotations }>,
): void {
  for (const name of Object.keys(TOOL_ANNOTATIONS) as ToolName[]) {
    descriptors[name].annotations = { ...TOOL_ANNOTATIONS[name] };
  }
}
