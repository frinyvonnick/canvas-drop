import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addedCommits,
  checkPush,
  pushedCommits,
  readUpstream,
  upstreamFaults,
} from "./snotra-upstream.mjs";

const SHA = (digit) => digit.repeat(40);
const ZERO = SHA("0");

const upstreamText = (base, listed, scenario) =>
  [
    "# UPSTREAM",
    `- Commit de base : \`${base}\``,
    "## 2. Les commits ajoutés",
    ...listed.map((hash) => `- \`${hash}\` un titre`),
    "## 3. QA",
    ...scenario.map((hash) => `Commit : \`${hash}\` — Test : aucun`),
  ].join("\n");

describe("readUpstream", () => {
  it("reads the base, the list and every hash of the Commit lines", () => {
    const upstream = readUpstream(
      `${upstreamText(SHA("a"), ["bbbbbbb"], [])}\nCommit : \`ccccccc\`, \`ddddddd\` — Test : [x](x)`,
    );
    expect(upstream).toEqual({
      base: SHA("a"),
      listed: ["bbbbbbb"],
      scenarioCommits: ["ccccccc", "ddddddd"],
    });
  });

  it("refuses a file without a base line, in one sentence", () => {
    expect(() => readUpstream("")).toThrow(/Commit de base/);
  });
});

describe("addedCommits", () => {
  it("leaves out a commit that only touches UPSTREAM.md", () => {
    const log = [SHA("a"), "UPSTREAM.md", SHA("b"), "UPSTREAM.md", "SNOTRA.md", SHA("c"), "a.ts"];
    expect(addedCommits(log.join("\n"))).toEqual([SHA("b"), SHA("c")]);
  });
});

describe("upstreamFaults", () => {
  it("is empty when every added commit is listed and answered by a scenario", () => {
    const upstream = readUpstream(upstreamText(SHA("0"), ["bbbbbbb"], ["bbbbbbb"]));
    expect(upstreamFaults(upstream, [SHA("b")])).toEqual([]);
  });

  it("names an added commit missing from the list and from the QA", () => {
    const upstream = readUpstream(upstreamText(SHA("0"), [], []));
    expect(upstreamFaults(upstream, [SHA("b")])).toEqual([
      "commit ajouté bbbbbbbbb absent de la liste des commits ajoutés",
      "commit ajouté bbbbbbbbb absent de toute ligne « Commit : » de la QA",
    ]);
  });

  it("names a hash of the list or the QA that is not an added commit", () => {
    const upstream = readUpstream(
      upstreamText(SHA("0"), ["bbbbbbb", "eeeeeee"], ["bbbbbbb", "fffffff"]),
    );
    expect(upstreamFaults(upstream, [SHA("b")])).toEqual([
      expect.stringContaining("la liste des commits ajoutés cite eeeeeee"),
      expect.stringContaining("la QA cite fffffff"),
    ]);
  });

  it("refuses zero added commits", () => {
    const upstream = readUpstream(upstreamText(SHA("0"), [], []));
    expect(upstreamFaults(upstream, [])).toEqual([
      "aucun commit ajouté depuis la base : la base ne peut pas être un commit du fork",
    ]);
  });
});

describe("pushedCommits", () => {
  it("keeps the local commit of each pushed ref and ignores deletions", () => {
    const stdin = [
      `refs/heads/snotra ${SHA("a")} refs/heads/snotra ${SHA("b")}`,
      `(delete) ${ZERO} refs/heads/old ${SHA("c")}`,
      "",
    ].join("\n");
    expect(pushedCommits(stdin)).toEqual([SHA("a")]);
  });
});

/** A real repository: an upstream history, a fork on top, a remote-tracking main. */
describe("checkPush — real git", () => {
  let root;
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", env: cleanGitEnv() }).trim();
  const commit = (file, text, message) => {
    writeFileSync(join(root, file), text);
    git("add", file);
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  let base;
  let firstFork;
  const check = (stdin) =>
    checkPush({ root, stdin, upstreamRef: "refs/remotes/origin/main", forkRoot: firstFork });

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "snotra-upstream-"));
    git("init", "-q", "-b", "main");
    git("config", "user.email", "test@example.invalid");
    git("config", "user.name", "test");
    git("config", "core.autocrlf", "false");
    base = commit("app.ts", "upstream\n", "upstream");
    git("update-ref", "refs/remotes/origin/main", base);
    git("checkout", "-q", "-b", "snotra");
    firstFork = commit("fork.ts", "fork\n", "fork patch");
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const pushOf = (sha) => `refs/heads/snotra ${sha} refs/heads/snotra ${ZERO}\n`;

  it("accepts a pushed commit whose UPSTREAM.md matches its added commits", () => {
    const head = commit(
      "UPSTREAM.md",
      upstreamText(base, [firstFork.slice(0, 9)], [firstFork.slice(0, 9)]),
      "docs",
    );
    expect(check(pushOf(head))).toEqual({ checked: [head], faults: [] });
  });

  it("refuses a fork commit without UPSTREAM.md, in one sentence", () => {
    expect(check(pushOf(firstFork)).faults).toEqual([
      `${firstFork.slice(0, 9)} : UPSTREAM.md absent de ce commit`,
    ]);
  });

  it("refuses an empty UPSTREAM.md with a sentence, not a stack", () => {
    const head = commit("UPSTREAM.md", "", "empty");
    const { faults } = check(pushOf(head));
    expect(faults).toHaveLength(1);
    expect(faults[0]).toMatch(/Commit de base/);
    expect(faults[0]).not.toMatch(/at .*\.mjs/);
  });

  it("refuses a base that is not a commit of the upstream main (a fork commit)", () => {
    const code = commit("other.ts", "x\n", "unlisted patch");
    const head = commit("UPSTREAM.md", upstreamText(code, [], []), "moved base");
    const { faults } = check(pushOf(head));
    expect(faults).toContainEqual(
      `${head.slice(0, 9)} : la base ${code.slice(0, 9)} n’est pas un commit de refs/remotes/origin/main`,
    );
  });

  it("refuses when the upstream ref is missing, and says to fetch it", () => {
    const head = commit("UPSTREAM.md", upstreamText(base, [firstFork], [firstFork]), "docs");
    git("update-ref", "-d", "refs/remotes/origin/main");
    expect(check(pushOf(head)).faults).toEqual([
      `${head.slice(0, 9)} : refs/remotes/origin/main introuvable ; lancer git fetch origin`,
    ]);
  });

  it("names an added commit the file forgets", () => {
    commit(
      "UPSTREAM.md",
      upstreamText(base, [firstFork.slice(0, 9)], [firstFork.slice(0, 9)]),
      "docs",
    );
    const code = commit("other.ts", "x\n", "unlisted patch");
    expect(check(pushOf(code)).faults).toEqual([
      `${code.slice(0, 9)} : commit ajouté ${code.slice(0, 9)} absent de la liste des commits ajoutés`,
      `${code.slice(0, 9)} : commit ajouté ${code.slice(0, 9)} absent de toute ligne « Commit : » de la QA`,
    ]);
  });

  it("reads the pushed commit, not the working tree", () => {
    const head = commit(
      "UPSTREAM.md",
      upstreamText(base, [firstFork.slice(0, 9)], [firstFork.slice(0, 9)]),
      "docs",
    );
    writeFileSync(join(root, "UPSTREAM.md"), "");
    expect(check(pushOf(head)).faults).toEqual([]);
  });

  it("ignores a deletion and a ref outside the fork (the upstream main)", () => {
    writeFileSync(join(root, "UPSTREAM.md"), "");
    const stdin = [
      `(delete) ${ZERO} refs/heads/old ${firstFork}`,
      `refs/heads/main ${base} refs/heads/main ${ZERO}`,
    ].join("\n");
    expect(check(stdin)).toEqual({ checked: [], faults: [] });
  });
});

/** Git exports GIT_DIR and friends to hooks: a scratch repository must not inherit them. */
function cleanGitEnv() {
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith("GIT_")) delete env[name];
  return env;
}
