"use strict";
//
// project-config.js — project-level settings shared by the mission scripts
// (M-0014 Part A): the integration branch (the branch mission branches are
// cut from and merged back into), the free disk space a mission start needs,
// and the project's own cleanup commands for mission closeout (M-0021 A).
//
//   .dos-apes/project-config.json
//   { "integration_branch": "main", "min_free_gb": 5,
//     "cleanup_commands": ["npx expo prebuild --clean"] }
//
// Exports:
//   PROJECT_CONFIG_REL_PATH        ".dos-apes/project-config.json"
//   DEFAULT_INTEGRATION_BRANCH     "main"
//   INTEGRATION_BRANCH_RE          the pattern a configured value must match
//   readIntegrationBranch(root)    → { branch, configured }
//   getIntegrationBranch(root)     → branch name
//   resolveIntegrationRef(root, { cwd })
//                                  → { branch, ref, source } | null
//   resolveReviewBase({ flag, roots, diffBase })
//                                  → { base, base_source }
//   DEFAULT_MIN_FREE_GB            5
//   getMinFreeGb(root)             → number of GB (default 5). A key that is
//                                  present must be a finite number >= 0;
//                                  anything else throws INVALID_MIN_FREE_GB.
//   cleanupCommandsOf(config)      the same, for a parsed config object
//   getCleanupCommands(root)       → [string] (default []). A key that is
//                                  present must be an array of non-empty
//                                  strings; anything else throws
//                                  INVALID_CLEANUP_COMMANDS.
//
// Rules:
//   - The file or the key being absent, or the file being unreadable or not a
//     JSON object, means the default: "main".
//   - A key that IS present must be a string matching INTEGRATION_BRANCH_RE
//     and must not start with "-". Anything else throws an error with
//     code "INVALID_INTEGRATION_BRANCH"; the caller refuses to continue. The
//     value becomes a git argument, so it is never passed on unchecked.
//   - A ref is resolved local-first: refs/heads/<branch>, then
//     refs/remotes/origin/<branch>.
//
// Zero npm dependencies. Reads only; never writes.
//

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const PROJECT_CONFIG_REL_PATH = ".dos-apes/project-config.json";
const DEFAULT_INTEGRATION_BRANCH = "main";
const INTEGRATION_BRANCH_RE = /^[A-Za-z0-9._/-]+$/;

function invalid(value, file) {
  const err = new Error(
    `integration_branch in ${file} must be a string matching ${INTEGRATION_BRANCH_RE} ` +
      `that does not start with "-" — got ${JSON.stringify(value)}`,
  );
  err.code = "INVALID_INTEGRATION_BRANCH";
  return err;
}

// { branch, configured }. `configured` is true only when the key is present
// in the file; the default is reported with configured:false so a caller can
// tell "the project said main" from "nothing was said".
function readIntegrationBranch(root) {
  const fallback = { branch: DEFAULT_INTEGRATION_BRANCH, configured: false };
  const file = path.join(root, ".dos-apes", "project-config.json");
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
  } catch (_) {
    return fallback; // absent or unreadable
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return fallback;
  }
  if (!Object.prototype.hasOwnProperty.call(parsed, "integration_branch")) {
    return fallback;
  }
  const value = parsed.integration_branch;
  if (
    typeof value !== "string" ||
    !INTEGRATION_BRANCH_RE.test(value) ||
    value.startsWith("-")
  ) {
    throw invalid(value, file);
  }
  return { branch: value, configured: true };
}

function getIntegrationBranch(root) {
  return readIntegrationBranch(root).branch;
}

function refExists(cwd, ref) {
  const res = spawnSync("git", ["show-ref", "--verify", "--quiet", ref], {
    cwd,
    stdio: "ignore",
  });
  return res.status === 0;
}

// The ref to use for the integration branch: the local branch when it
// exists, else origin's. null when neither exists. `cwd` is where git runs
// (defaults to root); the config is always read from `root`.
function resolveIntegrationRef(root, { cwd } = {}) {
  const branch = getIntegrationBranch(root);
  const where = cwd || root;
  if (refExists(where, `refs/heads/${branch}`)) {
    return { branch, ref: branch, source: "local" };
  }
  if (refExists(where, `refs/remotes/origin/${branch}`)) {
    return { branch, ref: `origin/${branch}`, source: "origin" };
  }
  return null;
}

function unresolved(branch, advice) {
  const err = new Error(
    `integration branch "${branch}" (${PROJECT_CONFIG_REL_PATH}) does not resolve: neither ` +
      `refs/heads/${branch} nor origin/${branch} (refs/remotes/origin/${branch}) exists — ${advice}`,
  );
  err.code = "INTEGRATION_BRANCH_UNRESOLVED";
  return err;
}

function commitOf(cwd, rev) {
  const res = spawnSync("git", ["rev-parse", "--verify", "--quiet", "--end-of-options", `${rev}^{commit}`], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
  });
  return res.status === 0 ? String(res.stdout).trim() : null;
}

// The base of a REQUIRED review: the integration branch and nothing else —
// integration_branch from `root`'s project config, else "main", resolved
// local-then-origin. The reviewer config's diff_base has no say. A --base
// flag is accepted only when it names the same commit as that ref.
// Throws INTEGRATION_BRANCH_UNRESOLVED or REQUIRED_BASE_MISMATCH.
function resolveRequiredReviewBase({ flag, root, cwd } = {}) {
  const where = cwd || root;
  const { branch, configured } = readIntegrationBranch(root);
  const ref = resolveIntegrationRef(root, { cwd: where });
  if (!ref) throw unresolved(branch, "create or fetch the branch; a required review is diffed against it only");
  if (flag) {
    const want = commitOf(where, ref.ref);
    const got = commitOf(where, flag);
    if (!got || got !== want) {
      const err = new Error(
        `--base ${flag} (${got ? got.slice(0, 12) : "does not resolve"}) is not the integration branch ` +
          `${ref.ref} (${want ? want.slice(0, 12) : "unresolved"}) — a required review is diffed against the ` +
          `integration branch only. Drop --base, or pass ${ref.ref}`,
      );
      err.code = "REQUIRED_BASE_MISMATCH";
      throw err;
    }
  }
  return { base: ref.ref, base_source: configured ? "integration_branch" : "default" };
}

// The base a review diffs against, and who supplied it (M-0014 A3):
//   1. the --base flag, as given;
//   2. integration_branch, when a project config sets it — `roots` are
//      searched in order and the first one that sets the key wins. The branch
//      is resolved like every other use of it: the local branch, then
//      origin/<branch>. Neither existing throws
//      INTEGRATION_BRANCH_UNRESOLVED; the review is refused, it does not
//      fall through to diff_base;
//   3. the reviewer config's diff_base;
//   4. the default integration branch.
// `cwd` is where git runs for (2); it defaults to the root that set the key.
function resolveReviewBase({ flag, roots = [], diffBase, cwd } = {}) {
  if (flag) return { base: flag, base_source: "flag" };
  for (const root of roots) {
    if (!root) continue;
    const found = readIntegrationBranch(root);
    if (found.configured) {
      const ref = resolveIntegrationRef(root, { cwd: cwd || root });
      if (!ref) throw unresolved(found.branch, "create or fetch the branch, or pass --base");
      return { base: ref.ref, base_source: "integration_branch" };
    }
  }
  if (diffBase) return { base: diffBase, base_source: "diff_base" };
  return { base: DEFAULT_INTEGRATION_BRANCH, base_source: "default" };
}

// The parsed config object, or {} when the file is absent, unreadable or not
// a JSON object.
function readProjectConfig(root) {
  const file = path.join(root, ".dos-apes", "project-config.json");
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch (_) {
    return {};
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  return parsed;
}

const DEFAULT_MIN_FREE_GB = 5;

function getMinFreeGb(root) {
  const config = readProjectConfig(root);
  if (!Object.prototype.hasOwnProperty.call(config, "min_free_gb")) return DEFAULT_MIN_FREE_GB;
  const value = config.min_free_gb;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    const err = new Error(
      `min_free_gb in ${PROJECT_CONFIG_REL_PATH} must be a number of gigabytes, 0 or more — got ${JSON.stringify(value)}`,
    );
    err.code = "INVALID_MIN_FREE_GB";
    throw err;
  }
  return value;
}

function getCleanupCommands(root) {
  return cleanupCommandsOf(readProjectConfig(root));
}

// The cleanup_commands of an already parsed config object. Same rules.
function cleanupCommandsOf(config) {
  if (config === null || typeof config !== "object" || Array.isArray(config)) return [];
  if (!Object.prototype.hasOwnProperty.call(config, "cleanup_commands")) return [];
  const value = config.cleanup_commands;
  const ok = Array.isArray(value) && value.every((c) => typeof c === "string" && c.trim() !== "");
  if (!ok) {
    const err = new Error(
      `cleanup_commands in ${PROJECT_CONFIG_REL_PATH} must be an array of non-empty strings — got ${JSON.stringify(value)}`,
    );
    err.code = "INVALID_CLEANUP_COMMANDS";
    throw err;
  }
  return value.slice();
}

module.exports = {
  PROJECT_CONFIG_REL_PATH,
  DEFAULT_MIN_FREE_GB,
  readProjectConfig,
  getMinFreeGb,
  getCleanupCommands,
  cleanupCommandsOf,
  DEFAULT_INTEGRATION_BRANCH,
  INTEGRATION_BRANCH_RE,
  readIntegrationBranch,
  getIntegrationBranch,
  resolveIntegrationRef,
  resolveReviewBase,
  resolveRequiredReviewBase,
};
