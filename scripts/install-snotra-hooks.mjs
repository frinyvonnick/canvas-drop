#!/usr/bin/env node
/**
 * Fork (snotra): turns the fork's pre-push hook on by itself, as the `prepare` script of
 * the root package.json (run by `pnpm install`): `git config core.hooksPath .githooks`
 * in the package's own directory. Without it the UPSTREAM.md control is off until
 * someone remembers to switch it on.
 *
 * Where there is no git checkout (the Docker build copies the tree without `.git`), it
 * says so and succeeds: there is nothing to push from there. A refusal of git is a
 * failure, never hidden.
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const HOOKS_DIR = ".githooks";

function main() {
  const root = process.cwd();
  if (!existsSync(join(root, ".git"))) {
    console.log("install-snotra-hooks : pas de dépôt git ici, crochet du fork non posé.");
    return 0;
  }
  const set = spawnSync("git", ["config", "core.hooksPath", HOOKS_DIR], {
    cwd: root,
    encoding: "utf8",
  });
  if (set.status !== 0) {
    const reason = (set.stderr || set.error?.message || "").trim();
    console.error(`install-snotra-hooks : git refuse core.hooksPath ${HOOKS_DIR} : ${reason}`);
    return 1;
  }
  console.log(`install-snotra-hooks : crochet du fork posé (core.hooksPath ${HOOKS_DIR}).`);
  return 0;
}

process.exitCode = main();
