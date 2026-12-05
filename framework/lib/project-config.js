"use strict";
//
// project-config.js — project-level settings shared by the mission scripts
// (M-0014 Part A). Today that is one setting: the integration branch, the
// branch mission branches are cut from and merged back into.
//
//   .dos-apes/project-config.json
//   { "integration_branch": "main" }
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

// The base a review diffs against, and who supplied it (M-0014 A3):
//   1. the --base flag;
//   2. integration_branch, when a project config sets it — `roots` are
//      searched in order and the first one that sets the key wins;
//   3. the reviewer config's diff_base;
//   4. the default integration branch.
function resolveReviewBase({ flag, roots = [], diffBase } = {}) {
  if (flag) return { base: flag, base_source: "flag" };
  for (const root of roots) {
    if (!root) continue;
    const found = readIntegrationBranch(root);
    if (found.configured) {
      return { base: found.branch, base_source: "integration_branch" };
    }
  }
  if (diffBase) return { base: diffBase, base_source: "diff_base" };
  return { base: DEFAULT_INTEGRATION_BRANCH, base_source: "default" };
}

module.exports = {
  PROJECT_CONFIG_REL_PATH,
  DEFAULT_INTEGRATION_BRANCH,
  INTEGRATION_BRANCH_RE,
  readIntegrationBranch,
  getIntegrationBranch,
  resolveIntegrationRef,
  resolveReviewBase,
};
