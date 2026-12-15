#!/usr/bin/env node
/**
 * Fork (snotra): UPSTREAM.md must name every commit the fork adds on top of its upstream
 * base, and nothing else.
 *
 * The added commits are the non-merge commits of `<base>..<pushed commit>`, the base
 * being the "Commit de base" line of UPSTREAM.md, read from the pushed commit itself
 * (`git show <sha>:UPSTREAM.md`), never from the working tree. Each one must appear in
 * the list of added commits (lines "- `<hash>` <title>") and on at least one "Commit :"
 * line of the QA; every hash of those lines must be an added commit. A commit that only
 * touches UPSTREAM.md is left out: no commit can hold its own hash, so the list and the
 * QA of a patch land in such a commit after the patch.
 *
 * Refused as well: a fork commit without UPSTREAM.md, a base that is not a commit of the
 * upstream main (`origin/main`, the fork's main, which follows upstream), and zero added
 * commits. A pushed ref outside the fork (no descendant of its first commit, like the
 * upstream main) and a deletion are not checked.
 *
 * Runs from `.githooks/pre-push`, which passes the pushed refs on stdin:
 *
 *   node scripts/snotra-upstream.mjs --pre-push < refs
 *   node scripts/snotra-upstream.mjs            # checks HEAD
 */

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const UPSTREAM_FILE = "UPSTREAM.md";
/** The fork's main follows the upstream main: a base must be one of its commits. */
const UPSTREAM_REF = "refs/remotes/origin/main";
/** The first commit of the fork: a pushed commit that descends from it is the fork's. */
const FORK_ROOT = "43ddbdad2b95e3d50cd8658f29536143a9990063";
const ZERO_SHA = /^0{40}$/;
const BASE_LINE = /^(?:- )?Commit de base\s*:\s*`([0-9a-f]{40})`/m;
const LIST_LINE = /^- `([0-9a-f]{7,40})`/;
const SCENARIO_LINE = /^\s*(?:[-*>]\s*)?Commit\s*:\s*(.*?)(?:\s+—\s+Test\s*:.*)?$/;
const HASH = /`([0-9a-f]{7,40})`/g;
const NOT_ADDED = "qui n’est pas un commit ajouté (fusion, commit amont ou hash faux)";

/** @typedef {{ base: string, listed: string[], scenarioCommits: string[] }} Upstream */

/** @param {string} text @returns {Upstream} */
export function readUpstream(text) {
  const base = BASE_LINE.exec(text)?.[1];
  if (!base) {
    throw new Error(
      "UPSTREAM.md : ligne « Commit de base : `<sha de 40 caractères>` » introuvable",
    );
  }
  /** @type {string[]} */
  const listed = [];
  /** @type {string[]} */
  const scenarioCommits = [];
  for (const line of text.split(/\r?\n/)) {
    const listMatch = LIST_LINE.exec(line);
    if (listMatch) {
      listed.push(listMatch[1]);
      continue;
    }
    const scenarioMatch = SCENARIO_LINE.exec(line);
    if (scenarioMatch) {
      scenarioCommits.push(...[...scenarioMatch[1].matchAll(HASH)].map((match) => match[1]));
    }
  }
  return { base, listed, scenarioCommits };
}

/**
 * The added commits to check, from `git log --no-merges --format=%H --name-only`: every
 * commit except those whose only changed file is UPSTREAM.md.
 * @param {string} log
 */
export function addedCommits(log) {
  /** @type {string[]} */
  const commits = [];
  /** @type {string | null} */
  let sha = null;
  /** @type {string[]} */
  let files = [];
  const close = () => {
    if (sha && !(files.length === 1 && files[0] === UPSTREAM_FILE)) commits.push(sha);
  };
  for (const line of log.split(/\r?\n/).filter(Boolean)) {
    if (/^[0-9a-f]{40}$/.test(line)) {
      close();
      sha = line;
      files = [];
    } else {
      files.push(line);
    }
  }
  close();
  return commits;
}

/**
 * The faults of UPSTREAM.md against the full shas of the added commits; empty when right.
 * @param {Upstream} upstream
 * @param {string[]} added
 */
export function upstreamFaults(upstream, added) {
  /** @type {string[]} */
  const faults = [];
  const short = (/** @type {string} */ sha) => sha.slice(0, 9);
  const names = (/** @type {string[]} */ hashes, /** @type {string} */ sha) =>
    hashes.some((hash) => sha.startsWith(hash));
  const isAdded = (/** @type {string} */ hash) => added.some((sha) => sha.startsWith(hash));

  // A base moved onto a fork commit would hide every patch: a fork adds at least one.
  if (added.length === 0) {
    return ["aucun commit ajouté depuis la base : la base ne peut pas être un commit du fork"];
  }
  for (const sha of added) {
    if (!names(upstream.listed, sha)) {
      faults.push(`commit ajouté ${short(sha)} absent de la liste des commits ajoutés`);
    }
  }
  for (const hash of new Set(upstream.listed)) {
    if (!isAdded(hash)) faults.push(`la liste des commits ajoutés cite ${hash}, ${NOT_ADDED}`);
  }
  for (const sha of added) {
    if (!names(upstream.scenarioCommits, sha)) {
      faults.push(`commit ajouté ${short(sha)} absent de toute ligne « Commit : » de la QA`);
    }
  }
  for (const hash of new Set(upstream.scenarioCommits)) {
    if (!isAdded(hash)) faults.push(`la QA cite ${hash}, ${NOT_ADDED}`);
  }
  return faults;
}

/**
 * The local commit of each pushed ref, from the pre-push stdin
 * (`<local ref> <local sha> <remote ref> <remote sha>`); a deletion is left out.
 * @param {string} stdin
 */
export function pushedCommits(stdin) {
  return stdin
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/)[1])
    .filter((sha) => !!sha && /^[0-9a-f]{40}$/.test(sha) && !ZERO_SHA.test(sha));
}

/**
 * Checks each pushed commit of the fork.
 * @param {{ root: string, stdin: string, upstreamRef?: string, forkRoot?: string }} options
 * @returns {{ checked: string[], faults: string[] }}
 */
export function checkPush({ root, stdin, upstreamRef = UPSTREAM_REF, forkRoot = FORK_ROOT }) {
  const git = (/** @type {string[]} */ args) =>
    spawnSync("git", args, { cwd: root, encoding: "utf8" });
  /** @type {string[]} */
  const checked = [];
  /** @type {string[]} */
  const faults = [];
  for (const sha of pushedCommits(stdin)) {
    const ancestry = git(["merge-base", "--is-ancestor", forkRoot, sha]);
    if (ancestry.status === 1) continue;
    const where = sha.slice(0, 9);
    if (ancestry.status !== 0) {
      faults.push(`${where} : premier commit du fork ${forkRoot.slice(0, 9)} introuvable`);
      continue;
    }
    checked.push(sha);
    faults.push(...commitFaults(git, sha, upstreamRef).map((fault) => `${where} : ${fault}`));
  }
  return { checked, faults };
}

/**
 * @param {(args: string[]) => import("node:child_process").SpawnSyncReturns<string>} git
 * @param {string} sha
 * @param {string} upstreamRef
 */
function commitFaults(git, sha, upstreamRef) {
  const file = git(["show", `${sha}:${UPSTREAM_FILE}`]);
  if (file.status !== 0) return [`${UPSTREAM_FILE} absent de ce commit`];
  let upstream;
  try {
    upstream = readUpstream(file.stdout);
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
  if (git(["rev-parse", "--verify", "--quiet", `${upstreamRef}^{commit}`]).status !== 0) {
    return [`${upstreamRef} introuvable ; lancer git fetch origin`];
  }
  const inUpstream = git(["merge-base", "--is-ancestor", upstream.base, upstreamRef]);
  if (inUpstream.status !== 0) {
    return [`la base ${upstream.base.slice(0, 9)} n’est pas un commit de ${upstreamRef}`];
  }
  const log = git(["log", "--no-merges", "--format=%H", "--name-only", `${upstream.base}..${sha}`]);
  if (log.status !== 0) return [`git log a échoué : ${(log.stderr || "").trim()}`];
  return upstreamFaults(upstream, addedCommits(log.stdout));
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  try {
    const stdin = process.argv.includes("--pre-push")
      ? readFileSync(0, "utf8")
      : `HEAD ${spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim()}`;
    const { checked, faults } = checkPush({ root, stdin });
    if (faults.length > 0) {
      console.error("UPSTREAM.md ne correspond pas aux commits ajoutés :");
      for (const fault of faults) console.error(`  - ${fault}`);
      return 1;
    }
    if (checked.length > 0) {
      console.log(`UPSTREAM.md : ${checked.length} commit(s) poussé(s) du fork vérifié(s).`);
    }
    return 0;
  } catch (error) {
    console.error(`snotra-upstream : ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
