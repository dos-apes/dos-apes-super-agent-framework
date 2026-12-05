#!/usr/bin/env node
//
// log-verification.js — append a verification run to the active mission's log.
//
// Usage:
//   node log-verification.js <level> <outcome> <summary> [details-json]
//
//   <level>     Pyramid level ID: L0, L0.5, L1, L1.5, L2, L2.5, L3, L4, L5, L6, L7
//   <outcome>   pass | fail | skip
//   <summary>   one-line human-readable result
//   [details]   optional JSON string with level-specific freeform fields
//
// Behavior:
//   - Reads the active mission ID from .planning/active-mission (single line):
//     the checkout this script is run in first (a mission worktree has its
//     own), then the project root's (lib/review-target.js, M-0014 B).
//   - Locates the mission file under .planning/missions/<state>/M-NNNN-*.md,
//     in the same order: the invoking checkout, then the project root.
//   - Appends a JSONL record to <state>/M-NNNN/verification.jsonl beside the
//     mission file copy that was found.
//   - Graceful degradation: if the active-mission file is missing/unreadable,
//     the mission cannot be located, or the log cannot be written, this script
//     prints a warning to stderr and exits 0 — it never fails the caller.
//   - Always exits 0 except on argument-validation errors (exit 2), so a
//     calling verification script's outcome is preserved.
//
"use strict";

const fs = require("fs");
const path = require("path");

const reviewTarget = require("../lib/review-target.js");

const PREFIX = "log-verification:";

const { LEVEL_NAMES } = reviewTarget;

const OUTCOMES = new Set(["pass", "fail", "skip"]);

function warn(msg) {
  process.stderr.write(`${PREFIX} ${msg}\n`);
}

function usage() {
  process.stderr.write(
    "Usage: node log-verification.js <level> <outcome> <summary> [details-json]\n"
  );
  process.exit(2);
}

function findRepoRoot(start) {
  let dir = path.resolve(start);
  while (true) {
    if (fs.existsSync(path.join(dir, ".git"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.length < 3) usage();

  const [level, outcome, summary, detailsRaw] = argv;

  if (!Object.prototype.hasOwnProperty.call(LEVEL_NAMES, level)) {
    process.stderr.write(`${PREFIX} unknown level "${level}" (known: ${Object.keys(LEVEL_NAMES).join(", ")})\n`);
    process.exit(2);
  }
  if (!OUTCOMES.has(outcome)) {
    process.stderr.write(`${PREFIX} invalid outcome "${outcome}" (must be pass | fail | skip)\n`);
    process.exit(2);
  }
  if (typeof summary !== "string" || summary.length === 0) {
    process.stderr.write(`${PREFIX} summary must be a non-empty string\n`);
    process.exit(2);
  }

  let details = {};
  if (detailsRaw !== undefined) {
    try {
      details = JSON.parse(detailsRaw);
    } catch (err) {
      process.stderr.write(`${PREFIX} details argument is not valid JSON: ${err.message}\n`);
      process.exit(2);
    }
    if (details === null || typeof details !== "object" || Array.isArray(details)) {
      process.stderr.write(`${PREFIX} details must be a JSON object\n`);
      process.exit(2);
    }
  }

  // From here on, every failure is a graceful no-op.
  const root = findRepoRoot(process.cwd());
  if (!root) {
    warn("not inside a git repository — skipping log");
    return;
  }

  const projectRoot = reviewTarget.findProjectRoot(root);
  const active = reviewTarget.resolveActiveMission({ invokingRoot: root, projectRoot, warn });

  if (!active.id) {
    warn("no active mission — skipping log");
    return;
  }
  if (!active.mission) {
    warn(`active mission ${active.id} not found in .planning/missions/ — skipping log`);
    return;
  }

  const durationEnv = process.env.VERIFICATION_DURATION_MS;
  const durationMs = durationEnv && /^\d+$/.test(durationEnv) ? Number(durationEnv) : null;

  const record = reviewTarget.buildVerificationRecord({ level, outcome, summary, details, durationMs });

  try {
    reviewTarget.appendVerificationRecord(active.mission, record);
  } catch (err) {
    warn(`could not append to ${reviewTarget.verificationLogPath(active.mission)}: ${err.message}`);
  }
}

try {
  main();
} catch (err) {
  warn(err && err.message ? err.message : String(err));
  // graceful degradation
}
