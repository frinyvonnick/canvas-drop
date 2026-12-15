import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * Fork (snotra): the `prepare` script of the root package.json turns the fork's pre-push
 * hook on by itself. Played in scratch directories, never in this repository.
 */
const SCRIPT = fileURLToPath(new URL("./install-snotra-hooks.mjs", import.meta.url));
const PACKAGE = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

describe("install-snotra-hooks (prepare)", () => {
  let root;
  const run = () =>
    spawnSync(process.execPath, [SCRIPT], { cwd: root, encoding: "utf8", env: cleanGitEnv() });
  const hooksPath = () =>
    spawnSync("git", ["config", "--get", "core.hooksPath"], {
      cwd: root,
      encoding: "utf8",
      env: cleanGitEnv(),
    }).stdout.trim();

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "snotra-hooks-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("is the root package's prepare script", () => {
    expect(PACKAGE.scripts.prepare).toBe("node scripts/install-snotra-hooks.mjs");
  });

  it("points git at .githooks in a git checkout", () => {
    execFileSync("git", ["init", "-q"], { cwd: root, env: cleanGitEnv() });
    const result = run();
    expect(result.status).toBe(0);
    expect(hooksPath()).toBe(".githooks");
  });

  it("says so and succeeds where there is no git checkout (a Docker build)", () => {
    const result = run();
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/pas de dépôt git/);
  });

  it("fails, without hiding it, when git refuses the setting", () => {
    writeFileSync(join(root, ".git"), "not a git directory\n");
    const result = run();
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/core\.hooksPath/);
  });
});

/** Git exports GIT_DIR and friends to hooks: a scratch repository must not inherit them. */
function cleanGitEnv() {
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith("GIT_")) delete env[name];
  return env;
}
