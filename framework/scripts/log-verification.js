#!/usr/bin/env node
//
// log-verification.js — append a hand-written verification entry to the
// active mission's log.
//
// What this is for (M-0019 A3). A check that has a command is run with
//   node scripts/verify-run.js <check>
// which writes the entry itself, from the command's exit code. This script
// is for what the runner cannot record: a level that was SKIPPED, with the
// reason.
//   node scripts/log-verification.js L6 skip "No UI in this mission"
// An entry written here carries source "manual". A manual "pass" is the
// caller's claim: the evidence packet marks it unverified and
// `evidence-packet.js generate --strict` refuses it.
//
// Usage:
//   node log-verification.js <level> <outcome> <summary> [details-json]
//
//   <level>     Pyramid level ID: L0, L0.5, L1, L1.5, L2, L2.5, L3, L4, L5, L6, L7
//   <outcome>   pass | fail | skip
//   <summary>   one-line human-readable result (for a skip: the reason)
//   [details]   optional JSON string with level-specific freeform fields
//
// Entry sources:
//   manual   the default: this script called directly.
//   script   the check scripts (check-coverage.sh, check-secrets.sh,
//            check-doc-drift.sh) report their own result through this file
//            and set DOS_APES_VERIFICATION_SOURCE=script. Any other value of
//            that variable is read as manual.
//   When verify-run.js is running the calling script it sets
//   DOS_APES_VERIFY_HANDOFF to a file path. The record is then written to
//   that file and NOT to the mission log: the runner writes the one entry,
//   with the script's summary and details in it.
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

  const durationEnv = process.env.VERIFICATION_DURATION_MS;
  const durationMs = durationEnv && /^\d+$/.test(durationEnv) ? Number(durationEnv) : null;

  const source = process.env.DOS_APES_VERIFICATION_SOURCE === "script" ? "script" : "manual";
  const record = reviewTarget.buildVerificationRecord({ level, outcome, summary, details, durationMs, source });

  // From here on, every failure is a graceful no-op.

  // Under verify-run.js: hand the record to the runner, which writes the one
  // entry for this run.
  const handoff = process.env.DOS_APES_VERIFY_HANDOFF;
  if (handoff) {
    try {
      fs.appendFileSync(handoff, JSON.stringify(record) + "\n");
    } catch (err) {
      warn(`could not hand the record to the runner (${handoff}): ${err.message}`);
    }
    return;
  }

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

  try {
    reviewTarget.appendVerificationRecord(active.mission, record);
  } catch (err) {
    warn(`could not append to ${reviewTarget.verificationLogPath(active.mission)}: ${err.message}`);
    return;
  }

  if (source === "manual" && outcome === "pass") {
    warn(
      `${level} recorded as a manual "pass": the evidence packet marks it unverified and --strict refuses it. ` +
        "Run the check with: node scripts/verify-run.js <check>"
    );
  }
}

try {
  main();
} catch (err) {
  warn(err && err.message ? err.message : String(err));
  // graceful degradation
}
