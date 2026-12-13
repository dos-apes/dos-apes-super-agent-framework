#!/usr/bin/env node
//
// evidence-packet.js — assemble the proof-of-work bundle for a mission's review.
//
// Usage:
//   node evidence-packet.js generate <M-NNNN> [--strict]
//
// Reads:
//   .planning/missions/<state>/M-NNNN-<slug>.md          (mission file)
//   .planning/missions/<state>/M-NNNN/verification.jsonl (verification log)
//   .planning/missions/<state>/M-NNNN/screenshots/       (optional L7 artifacts)
//   .dos-apes/auto-reviews/M-NNNN-*.md                   (optional; the most recent
//   .claude/auto-reviews/M-NNNN-*.md                      across the two is used)
//
// Writes (always under .planning/missions/review/M-NNNN/evidence/, regardless
// of the mission's current state — the packet is the artifact a reviewer
// reads, so its location is anchored to "review"):
//   summary.md
//   verification.jsonl   (copy)
//   diff-stats.txt       (git diff --stat merge-base...branch)
//   diff.patch           (git diff merge-base...branch)
//                        The merge-base is taken against the integration
//                        branch: `integration_branch` in
//                        .dos-apes/project-config.json (default "main"), local
//                        branch first, then origin/<branch> (M-0014 A2)
//   auto-review.md       (copy of most recent L0.5 auto-review, if any)
//   codex-review.json    (copy of the L8 review at codex.last_review_path, if
//                        the mission records one; a missing file is reported
//                        in summary.md and on stderr, M-0019 B)
//   screenshots/         (copy of L7 artifacts, if present)
//   verification/        (copy of the runner's output files, if any)
//   verification-status.json   every log entry marked verified or unverified
//
//   attempt-<n>/         an earlier packet, kept whole (see below)
//
// Refuses to generate if any verification.required_levels lacks a pass entry.
// Idempotent: re-running wipes and rewrites the evidence/ directory, except
// its attempt-<n>/ directories.
//
// Attempts (M-0021 D). A mission sent back from review (review → doing)
// carries its packet to doing/<id>/evidence/. The next `generate` moves that
// earlier packet, whole and unchanged, to review/<id>/evidence/attempt-<n>/
// and writes the new packet beside it, so the move back to review finds no
// packet left in doing/. The first packet is attempt 1; summary.md says which
// attempt it is and links every earlier one. Earlier attempts are never
// rewritten, and they are never nested inside one another.
//
// Verified and unverified entries (M-0019 A4). Every entry in the log is
// marked, in summary.md and in verification-status.json:
//   runner   verified when its output file exists inside the mission's
//            verification/ directory, the file's sha256 matches the entry,
//            the outcome agrees with the recorded exit code, and a check
//            script that reported its own result did not report "fail"
//            while exiting 0
//   script   the L8 entry codex-review.js writes: verified only when the
//            review file at the mission's codex.last_review_path is present,
//            is a review, and agrees with the entry (see verifyL8Entry). A
//            script label on any other entry verifies nothing
//   manual   unverified (log-verification.js, which includes a check script
//            run outside the runner)
//   legacy   unverified (no source field: written before 4.3.0)
// An entry is superseded, and no longer counts, only when something later
// covers the same ground (see markEntries): for an entry that names a check,
// a later verified run of that check; for one that names none, a later
// verified check-less entry or skip-with-reason at its level, or verified
// runs of every check .dos-apes/verification.json defines at that level. A
// superseded entry stays in the log and stays marked.
//
// --strict: after writing the packet, exit 1, naming each one, if any "pass"
// entry that is not superseded is unverified, or any "skip" entry that is not
// superseded has no reason. A "skip" with a reason is allowed.
//
// Limit. This catches a "pass" that nothing ran, and an output file changed
// or removed after the run. It is not tamper-proof: someone with a shell can
// write a log entry and a matching file. L8 and a clean-clone re-run are the
// independent controls.
//
"use strict";

const { execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const { MissionTracker } = require("../lib/mission-tracker.js");
const { resolveIntegrationRef, getIntegrationBranch } = require("../lib/project-config.js");
const { entrySource, findProjectRoot } = require("../lib/review-target.js");
const reviewFindings = require("../lib/review-findings.js");
const reviewPolicy = require("../lib/review-policy.js");

const PREFIX = "evidence-packet:";

// ─── Helpers ────────────────────────────────────────────────────────────────

function fail(msg, code = 1) {
  process.stderr.write(`${PREFIX} ${msg}\n`);
  process.exit(code);
}

function info(msg) {
  process.stdout.write(`${PREFIX} ${msg}\n`);
}

function git(args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
}

function gitTry(args) {
  try {
    return { ok: true, stdout: git(args) };
  } catch (err) {
    const stderr = err.stderr ? String(err.stderr).trim() : err.message;
    return { ok: false, stderr };
  }
}

function repoRoot() {
  const r = gitTry(["rev-parse", "--show-toplevel"]);
  if (!r.ok) fail("not inside a git repository");
  return r.stdout.trim();
}

function trackerFor(root) {
  return new MissionTracker({
    root: path.join(root, ".planning", "missions"),
  });
}

// ─── Verification log ───────────────────────────────────────────────────────

function readVerificationLog(tracker, id) {
  const file = tracker.getVerificationLogPath(id);
  if (!fs.existsSync(file)) return { file, entries: [] };
  const text = fs.readFileSync(file, "utf8");
  const entries = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      entries.push(JSON.parse(trimmed));
    } catch {
      process.stderr.write(`${PREFIX} skipped malformed log line: ${trimmed.slice(0, 80)}\n`);
    }
  }
  return { file, entries };
}

// Does this row set its level's outcome? Only a verified pass or fail, or a
// skip with a reason. An unverified entry is listed and never counts.
function rowCounts(row) {
  if (row.status === "verified" && (row.outcome === "pass" || row.outcome === "fail")) return true;
  return row.outcome === "skip" && row.skipReason !== "";
}

// One representative entry per level, from the entries that count
// (rowCounts). A level can hold several named checks (L1: lint and
// typecheck), so the latest counting entry of EACH check is taken, and one
// failing check fails the level. A counting entry that names no check (a
// skip, the L8 entry) replaces everything before it at its level. A level
// whose entries are all unverified is not in the map.
function latestByLevel(entries, rows) {
  const perLevel = new Map(); // level → Map<check | "", entry>
  entries.forEach((e, i) => {
    if (!e || !e.level || !rowCounts(rows[i])) return;
    const check = typeof e.check === "string" ? e.check : "";
    if (check === "" || !perLevel.has(e.level)) perLevel.set(e.level, new Map());
    const checks = perLevel.get(e.level);
    if (check !== "") checks.delete("");
    checks.set(check, e);
  });
  const map = new Map();
  for (const [level, checks] of perLevel) {
    const list = [...checks.values()];
    if (list.length === 1) {
      map.set(level, list[0]);
      continue;
    }
    const outcome = list.some((e) => e.outcome === "fail")
      ? "fail"
      : list.some((e) => e.outcome === "pass") ? "pass" : "skip";
    map.set(level, {
      level,
      outcome,
      summary: list.map((e) => `${e.check || "(unnamed)"}: ${e.outcome}`).join("; "),
    });
  }
  return map;
}

// ─── Verified / unverified (M-0019 A4) ──────────────────────────────────────

function sha256File(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

const L8_VERDICT_OUTCOME = { accept: "pass", revise: "fail", reject: "fail" };

// The L8 entry codex-review.js writes is verified only against the review
// file the mission records at codex.last_review_path. "Agrees" means all of:
//   - the entry's details.mission_id is this mission;
//   - details.verdict equals the review's verdict;
//   - the entry's outcome is the one that verdict maps to (accept → pass,
//     revise and reject → fail);
//   - details.findings_count equals the length of the review's findings;
//   - when both carry a head_sha, they are equal.
// Only the entry for the latest review can agree: an entry for an earlier
// review is checked against a file that has since moved on, and is
// unverified.
function verifyL8Entry(entry, ctx) {
  const found = ctx && ctx.codexReview;
  if (!found || !found.recorded) {
    return { status: "unverified", reason: "the mission records no review (no codex.last_review_path)" };
  }
  if (!found.file) {
    return { status: "unverified", reason: `the review at ${found.rel} cannot be used: ${found.why}` };
  }
  let review;
  try {
    review = JSON.parse(found.text.replace(/^\uFEFF/, ""));
  } catch (_) {
    return { status: "unverified", reason: `the review at ${found.rel} is not JSON` };
  }
  const d = entry.details && typeof entry.details === "object" ? entry.details : {};
  const differs = [];
  if (d.mission_id !== ctx.missionId) differs.push("mission_id");
  if (d.verdict !== review.verdict) differs.push("verdict");
  if (entry.outcome !== (L8_VERDICT_OUTCOME[review.verdict] || "fail")) differs.push("outcome");
  if (d.findings_count !== review.findings.length) differs.push("findings_count");
  if (typeof d.head_sha === "string" && typeof review.head_sha === "string" && d.head_sha !== review.head_sha) {
    differs.push("head_sha");
  }
  if (differs.length > 0) {
    return { status: "unverified", reason: `the entry does not agree with the review at ${found.rel}: ${differs.join(", ")}` };
  }
  return { status: "verified", reason: `agrees with the review at ${found.rel}` };
}

// → { status: "verified" | "unverified", reason }
// Only two kinds of entry are ever verified: a runner entry whose output
// file is present with a matching sha256, and the L8 entry that agrees with
// its review file. A source label alone verifies nothing.
function verifyEntry(entry, missionDir, ctx) {
  const source = entrySource(entry);
  if (source === "script") {
    if (entry.level === "L8") return verifyL8Entry(entry, ctx);
    return { status: "unverified", reason: "a script label verifies nothing; only the L8 review entry is checked against a file" };
  }
  if (source === "manual") return { status: "unverified", reason: "written by hand (log-verification.js)" };
  if (source === "legacy") return { status: "unverified", reason: "no source field (written before 4.3.0)" };

  // runner
  const rel = entry.output_path;
  if (typeof rel !== "string" || rel === "" || typeof entry.output_sha256 !== "string") {
    return { status: "unverified", reason: "runner entry without output_path or output_sha256" };
  }
  const outDir = path.resolve(missionDir, "verification");
  const abs = path.resolve(missionDir, rel);
  if (path.isAbsolute(rel) || path.dirname(abs) !== outDir) {
    return { status: "unverified", reason: `output_path is not a file in the mission's verification/ directory: ${rel}` };
  }
  let actual;
  try {
    actual = sha256File(abs);
  } catch (_) {
    return { status: "unverified", reason: `output file missing: ${rel}` };
  }
  if (actual !== entry.output_sha256) {
    return { status: "unverified", reason: `output file sha256 does not match the entry: ${rel}` };
  }
  const expected = entry.exit_code === 0 ? "pass" : "fail";
  if (!Number.isInteger(entry.exit_code) || entry.outcome !== expected) {
    return { status: "unverified", reason: `outcome "${entry.outcome}" does not follow from exit_code ${JSON.stringify(entry.exit_code)}` };
  }
  // A check script hands its own result to the runner (details.reported_outcome).
  // A script that said "fail" and still exited 0 is not a verified pass.
  const reported = entry.details && typeof entry.details === "object" ? entry.details.reported_outcome : undefined;
  if (entry.outcome === "pass" && reported === "fail") {
    return { status: "unverified", reason: "the check script reported fail but exited 0" };
  }
  return { status: "verified", reason: "output file present, sha256 matches" };
}

// The check names .dos-apes/verification.json defines for each level:
// Map<level, string[]>. Empty when the file is absent or unreadable.
function configuredChecks(root) {
  const byLevel = new Map();
  const candidates = [path.join(root, ".dos-apes", "verification.json")];
  try {
    const projectRoot = findProjectRoot(root);
    if (projectRoot && path.resolve(projectRoot) !== path.resolve(root)) {
      candidates.push(path.join(projectRoot, ".dos-apes", "verification.json"));
    }
  } catch (_) {
    /* the invoking checkout's file is the only candidate */
  }
  for (const file of candidates) {
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    } catch (_) {
      continue;
    }
    const checks = parsed && typeof parsed === "object" ? parsed.checks : null;
    if (!checks || typeof checks !== "object" || Array.isArray(checks)) return byLevel;
    for (const name of Object.keys(checks)) {
      const level = checks[name] && checks[name].level;
      if (typeof level !== "string") continue;
      if (!byLevel.has(level)) byLevel.set(level, []);
      byLevel.get(level).push(name);
    }
    return byLevel;
  }
  return byLevel;
}

// One row per log entry, in log order.
//
// Superseded: an earlier entry stops counting only when something later
// that itself counts (rowCounts: a verified pass or fail, or a skip with a
// reason) covers the same ground. An unverified entry supersedes nothing.
//   - A later skip with a reason, or a later verified entry that names no
//     check (the L8 entry), at the same level supersedes every earlier entry
//     at that level.
//   - An entry that names a check is also superseded by a later verified run
//     of the same check.
//   - An entry that names no check speaks for its whole level. It is also
//     superseded by later verified runs of EVERY check
//     .dos-apes/verification.json defines at that level. One check re-run
//     does not cover a level that has two.
function markEntries(entries, missionDir, checksByLevel = new Map(), ctx = null) {
  const rows = entries.map((entry, i) => {
    const v = verifyEntry(entry, missionDir, ctx);
    return {
      index: i + 1,
      level: entry.level || null,
      check: typeof entry.check === "string" ? entry.check : null,
      outcome: entry.outcome || null,
      source: entrySource(entry),
      status: v.status,
      reason: v.reason,
      superseded: false,
      skipReason: entry.outcome === "skip" ? skipReason(entry) : "",
      summary: typeof entry.summary === "string" ? entry.summary : "",
      output_path: typeof entry.output_path === "string" ? entry.output_path : null,
      // Declared retries (M-0021 F): which attempt of how many this run was.
      ...attemptOf(entry),
    };
  });
  const ran = (r) => r.status === "verified" && (r.outcome === "pass" || r.outcome === "fail");
  for (let i = 0; i < rows.length; i++) {
    const a = rows[i];
    const later = rows.slice(i + 1).filter((b) => b.level === a.level);
    const restated = later.some((b) => b.check === null && rowCounts(b));
    if (a.check !== null) {
      a.superseded = restated || later.some((b) => b.check === a.check && ran(b));
      continue;
    }
    const defined = checksByLevel.get(a.level) || [];
    const covered = defined.length > 0 &&
      defined.every((name) => later.some((b) => b.check === name && ran(b)));
    a.superseded = restated || covered;
  }
  return rows;
}

function skipReason(entry) {
  if (typeof entry.summary === "string" && entry.summary.trim() !== "") return entry.summary.trim();
  const d = entry.details;
  if (d && typeof d === "object" && typeof d.reason === "string" && d.reason.trim() !== "") return d.reason.trim();
  return "";
}

// What --strict refuses: one line per entry, then one per failing level.
//   - a pass that is unverified and not superseded;
//   - a skip with no reason;
//   - a level whose outcome (latestByLevel) is fail: its latest verified
//     entry failed and no later verified pass or skip with a reason exists.
function strictViolations(entries, rows, levels) {
  const out = [];
  rows.forEach((row) => {
    if (row.superseded) return;
    const name = `entry ${row.index}: ${row.level || "(no level)"}${row.check ? ` ${row.check}` : ""}`;
    if (row.outcome === "pass" && row.status !== "verified") {
      out.push(`${name} — unverified pass (${row.source}): ${row.reason}${row.summary ? ` — "${row.summary}"` : ""}`);
    } else if (row.outcome === "skip" && row.skipReason === "") {
      out.push(`${name} — skip with no reason (${row.source})`);
    }
  });
  for (const [level, e] of levels) {
    if (e.outcome === "fail") {
      out.push(`level ${level} — the latest verified result is fail${e.summary ? ` ("${e.summary}")` : ""}, with no later verified pass or skip with a reason`);
    }
  }
  return out;
}

// ─── Acceptance status from workpad ─────────────────────────────────────────
//
// Local helper rather than parser.parseAcceptanceCriteria because evidence
// packets do *substring* matching: a `- [x]` line marks a criterion as met if
// the line contains the criterion text. This is the "verified by" pattern
// where the workpad line includes both the criterion and the citation.

function acceptanceStatus(body, criteria) {
  const checked = body.match(/- \[x\][^\n]*/g) || [];
  return criteria.map((c) => ({
    text: c,
    met: checked.some((line) => line.includes(c)),
  }));
}

// ─── Default branch (fallback when frontmatter lacks workspace.branch) ──────

function defaultBranch(id) {
  return `feat/${id.toLowerCase()}`;
}

// ─── Diff computation ───────────────────────────────────────────────────────

// The integration branch as a ref (local first, then origin's), or null when
// it exists in neither place. Throws on an unsafe configured name.
function pickMainRef(root) {
  const resolved = resolveIntegrationRef(root);
  return resolved ? resolved.ref : null;
}

// `excludeGlob` names this mission's evidence directory in every lane,
// repo-root-relative with forward slashes. The packet is normally committed
// on the mission branch, so without the exclusion every regeneration folds
// the previous packet (diff.patch included) into the new diff and the packet
// is never stable (M-0011 AC-1). The packet travels with the companion
// directory when the mission changes lane, so an earlier packet can sit
// under any <state>/<id>/evidence/, not only review/ (M-0011 R2). `top`
// anchors the pathspec at the repository root regardless of cwd; `glob`
// makes `*` match one path segment and `**` everything beneath.
function computeDiff(root, branch, excludeGlob) {
  const pathspec = excludeGlob ? ["--", `:(top,exclude,glob)${excludeGlob}`] : [];
  const branchExists = gitTry(["rev-parse", "--verify", "--quiet", branch]).ok;
  if (!branchExists) {
    return { error: `branch "${branch}" not found locally` };
  }
  const mainRef = pickMainRef(root);
  if (!mainRef) {
    const name = getIntegrationBranch(root);
    return { error: `neither ${name} nor origin/${name} exists locally` };
  }
  const mb = gitTry(["merge-base", branch, mainRef]);
  if (!mb.ok) {
    return { error: `git merge-base failed: ${mb.stderr}` };
  }
  const base = mb.stdout.trim();
  const stat = gitTry(["diff", "--stat", `${base}...${branch}`, ...pathspec]);
  const patch = gitTry(["diff", `${base}...${branch}`, ...pathspec]);
  return {
    base,
    branch,
    mainRef,
    stat: stat.ok ? stat.stdout : `(stat failed: ${stat.stderr})`,
    patch: patch.ok ? patch.stdout : `(patch failed: ${patch.stderr})`,
  };
}

// ─── Auto-review lookup ─────────────────────────────────────────────────────

// Where an L0.5 auto-review may have been written. .dos-apes/ is the
// runtime-neutral location; .claude/ is where Claude Code installs have
// always put it. Both are read (M-0017 D3).
const AUTO_REVIEW_DIRS = Object.freeze([
  [".dos-apes", "auto-reviews"],
  [".claude", "auto-reviews"],
]);

// The newest <id>-*.md across both directories, or null.
function findAutoReview(root, id) {
  const matches = [];
  for (const segments of AUTO_REVIEW_DIRS) {
    const dir = path.join(root, ...segments);
    let entries;
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const f of entries) {
      if (!f.startsWith(`${id}-`) || !f.endsWith(".md")) continue;
      const full = path.join(dir, f);
      try {
        matches.push({ full, mtimeMs: fs.statSync(full).mtimeMs });
      } catch {
        /* gone between readdir and stat */
      }
    }
  }
  matches.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return matches.length > 0 ? matches[0].full : null;
}

// ─── L8 review lookup (M-0019 B) ────────────────────────────────────────────

const CODEX_REVIEW_MAX_BYTES = 16 * 1024 * 1024;

// Is `file` a regular file, not a symlink, whose real path is inside the
// real path of `base`? Throws when either path cannot be resolved.
function isOwnFileOf(base, file) {
  if (!fs.lstatSync(file).isFile()) return false;
  const realBase = fs.realpathSync.native(base);
  const realFile = fs.realpathSync.native(file);
  const rel = path.relative(realBase, realFile);
  return rel !== "" && !path.isAbsolute(rel) && rel.split(path.sep)[0] !== "..";
}

// The review file the mission's codex.last_review_path names.
//   { recorded: false }                         no path in the codex block
//   { recorded: true, rel, file, text }         found: `text` is what to copy
//   { recorded: true, rel, file: null, why }    not found, or not usable
// last_review_path is relative to a checkout root. The loop writes reviews
// under the main checkout's .dos-apes/, so both the invoking checkout and
// the project root are tried.
//
// The path comes from mission frontmatter and the packet is committed, so
// the file is copied only when it is plainly a review: the path is relative
// with no ".." segment; the file is a regular file, not a symlink, whose
// real path is inside the checkout; and its content is a JSON object with a
// string `verdict` and an array `findings`, as every review record has. A
// path that names some other file of the project (.env, a key) is reported
// and not copied.
function findCodexReview(root, frontmatter) {
  const codex = frontmatter && frontmatter.codex;
  const rel = codex && typeof codex === "object" ? codex.last_review_path : undefined;
  if (typeof rel !== "string" || rel === "") return { recorded: false };
  if (path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel) || rel.split(/[\\/]/).includes("..")) {
    return { recorded: true, rel, file: null, why: "the path is not inside the project" };
  }
  const roots = [root];
  try {
    const projectRoot = findProjectRoot(root);
    if (projectRoot && path.resolve(projectRoot) !== path.resolve(root)) roots.push(projectRoot);
  } catch (_) {
    /* the invoking checkout is the only root */
  }
  let why = "the review file is missing";
  for (const base of roots) {
    const file = path.join(base, rel);
    let stat;
    try {
      stat = fs.lstatSync(file);
    } catch (_) {
      continue; // not in this checkout: try the next root
    }
    try {
      if (!isOwnFileOf(base, file)) {
        why = "the path is a symlink, is not a regular file, or resolves outside the project";
        continue;
      }
    } catch (_) {
      why = "the path could not be resolved";
      continue;
    }
    if (stat.size > CODEX_REVIEW_MAX_BYTES) {
      why = "the file is too large to be a review";
      continue;
    }
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
      const parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
      // A review has a verdict and a findings list. Some other JSON file of
      // the project (a credentials file, a config) does not, and is not
      // copied into a packet that gets committed.
      if (typeof parsed.verdict !== "string" || !Array.isArray(parsed.findings)) throw new Error("not a review");
    } catch (_) {
      why = "the file is not a review (it is not a JSON object with a verdict and a findings list)";
      continue;
    }
    return { recorded: true, rel, file, text };
  }
  return { recorded: true, rel, file: null, why };
}

// ─── Tree copy (no shell, no deps) ──────────────────────────────────────────

// ─── Evidence size: one copy per sha256, and two caps (M-0020 E) ────────────
//
// A recording used to be committed several times over. The packet copied
// every file under <state>/<id>/screenshots/ and <state>/<id>/verification/
// into review/<id>/evidence/, so a file was in git once at its original path
// and once more in the packet; two captures with the same bytes (a retry, the
// same recording saved under screenshots/ and verification/) were each
// copied again. Now:
//   - a file is copied once per sha256; a later file with the same content is
//     listed as a duplicate of the first, not copied
//   - a file over evidence.max_file_mb is not copied
//   - once evidence.max_total_mb of copies is reached, no further file is
//     copied
// A file that is not copied is listed with its name, size, sha256 and
// original path (summary.md and files-not-copied.json), so the evidence is
// still identified. The original is never touched. The caps come from
// .dos-apes/review-policy.json at the mission's merge-base (10 and 50 MB when
// there is no file); null means no cap.

const MB = 1024 * 1024;

// evidence section of a policy → { maxFileBytes, maxTotalBytes }
function evidenceCaps(evidence) {
  const bytes = (mb) => (typeof mb === "number" && Number.isFinite(mb) && mb > 0 ? Math.floor(mb * MB) : Infinity);
  const e = evidence || {};
  return { maxFileBytes: bytes(e.max_file_mb), maxTotalBytes: bytes(e.max_total_mb) };
}

// Every file under `dir`, as packet-relative names (`<prefix>/<path>`),
// sorted, each with its size, sha256 and original path.
function listEvidenceFiles(dir, prefix, root) {
  const out = [];
  const walk = (abs, rel) => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const a = path.join(abs, entry.name);
      const r = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(a, r);
      else if (entry.isFile()) {
        out.push({
          rel: r,
          abs: a,
          size: fs.statSync(a).size,
          sha256: sha256File(a),
          original: path.relative(root, a).split(path.sep).join("/"),
        });
      }
    }
  };
  if (fs.existsSync(dir)) walk(dir, prefix);
  return out.sort((x, y) => (x.rel < y.rel ? -1 : x.rel > y.rel ? 1 : 0));
}

// entries in order → { copy: [...], skipped: [{...entry, why, duplicate_of}], copiedBytes }
// why: "duplicate" | "over-max-file" | "total-reached". Once the total has
// been reached nothing further is copied, whatever its size. A duplicate
// costs nothing.
function planEvidenceCopies(entries, caps) {
  const maxFile = caps && caps.maxFileBytes !== undefined ? caps.maxFileBytes : Infinity;
  const maxTotal = caps && caps.maxTotalBytes !== undefined ? caps.maxTotalBytes : Infinity;
  const first = new Map(); // sha256 → rel of the copy
  const copy = [];
  const skipped = [];
  let copiedBytes = 0;
  let reached = false;
  for (const e of entries) {
    if (first.has(e.sha256)) {
      skipped.push({ ...e, why: "duplicate", duplicate_of: first.get(e.sha256) });
    } else if (e.size > maxFile) {
      skipped.push({ ...e, why: "over-max-file", duplicate_of: null });
    } else if (reached || copiedBytes + e.size > maxTotal) {
      reached = true;
      skipped.push({ ...e, why: "total-reached", duplicate_of: null });
    } else {
      first.set(e.sha256, e.rel);
      copy.push(e);
      copiedBytes += e.size;
    }
  }
  return { copy, skipped, copiedBytes };
}

function notCopiedLines(plan, evidence) {
  if (plan.skipped.length === 0) return ["Every evidence file was copied into this packet."];
  const why = (f) => {
    if (f.why === "duplicate") return `duplicate of \`${f.duplicate_of}\``;
    if (f.why === "over-max-file") return `over evidence.max_file_mb (${evidence.max_file_mb} MB)`;
    return `evidence.max_total_mb (${evidence.max_total_mb} MB) was reached`;
  };
  const lines = [
    "These files are evidence for this mission and were not copied here. Each is identified by its sha256 and is at its original path.",
    "",
    "| File | Size | sha256 | Original path | Why |",
    "|---|---|---|---|---|",
  ];
  for (const f of plan.skipped) {
    lines.push(`| \`${cell(f.rel)}\` | ${f.size} bytes | \`${f.sha256}\` | \`${cell(f.original)}\` | ${why(f)} |`);
  }
  lines.push("");
  lines.push("Machine-readable: [`files-not-copied.json`](./files-not-copied.json)");
  return lines;
}

// ─── Summary builder ────────────────────────────────────────────────────────

// Text for one markdown table cell. Log entries are data: a backslash, a
// pipe or a line break in one must not change the table's shape.
function cell(value) {
  return String(value === null || value === undefined ? "" : value)
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/\r\n|[\r\n\u0085\u2028\u2029]/g, " ")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

// The medium and low findings of the review at codex.last_review_path, one
// line each. They did not block the review; they are what is left to follow
// up, and an accepted review can carry them.
function followUpLines(codexReview) {
  if (!codexReview || !codexReview.recorded) {
    return ["_No L8 review is recorded for this mission, so there are no follow-ups to list._"];
  }
  if (!codexReview.file) {
    return [`_The review at \`${codexReview.rel}\` is not in this packet, so its follow-ups cannot be listed._`];
  }
  let findings = [];
  try {
    findings = JSON.parse(codexReview.text.replace(/^\uFEFF/, "")).findings;
  } catch (_) {
    /* findCodexReview already parsed it; an unreadable copy lists nothing */
  }
  const counts = reviewFindings.countBySeverity(findings);
  const advisory = reviewFindings.advisoryFindings(findings);
  if (advisory.length === 0) {
    return ["_None: the final review has no medium or low findings._"];
  }
  const out = [
    `The final review (\`${codexReview.rel}\`) carries ${counts.medium} medium, ${counts.low} low ` +
      "finding(s) that did not block it:",
    "",
  ];
  for (const f of advisory) out.push(`- ${cell(reviewFindings.findingLine(f))}`);
  return out;
}

// The ruling file a delegated_adjudication record names (M-0020 B4).
//   null                              the mission has no such record
//   { rel, file, text }               found: `text` is what to copy
//   { rel, file: null, why }          not found, or not a ruling file
// The path comes from frontmatter and the packet is committed, so the same
// care as for the review applies: relative, no "..", a regular file inside
// the checkout, and plainly an adjudication packet.
const RULING_MAX_BYTES = 2 * 1024 * 1024;
const RULING_FIRST_LINE = "# Adjudication packet:";

function findDelegatedRuling(root, frontmatter) {
  const adj = frontmatter && frontmatter.delegated_adjudication;
  if (!adj || typeof adj !== "object" || Array.isArray(adj)) return null;
  const rel = adj.ruling_path;
  if (typeof rel !== "string" || rel === "" || path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel) ||
      rel.split(/[\\/]/).includes("..")) {
    return { rel: String(rel), file: null, why: "the path is not inside the project" };
  }
  const roots = [root];
  try {
    const projectRoot = findProjectRoot(root);
    if (projectRoot && path.resolve(projectRoot) !== path.resolve(root)) roots.push(projectRoot);
  } catch (_) {
    /* the invoking checkout is the only root */
  }
  let why = "the ruling file is missing";
  for (const base of roots) {
    const file = path.join(base, rel);
    try {
      if (!isOwnFileOf(base, file)) {
        why = "the path is a symlink, is not a regular file, or resolves outside the project";
        continue;
      }
      if (fs.statSync(file).size > RULING_MAX_BYTES) {
        why = "the file is too large to be a ruling";
        continue;
      }
      const text = fs.readFileSync(file, "utf8");
      if (!text.startsWith(RULING_FIRST_LINE)) {
        why = "the file is not an adjudication packet";
        continue;
      }
      return { rel, file, text };
    } catch (_) {
      continue; // not in this checkout: try the next root
    }
  }
  return { rel, file: null, why };
}

// Who accepted the findings the review left open: a person, a delegate under
// a person's standing authority, or nobody.
function acceptedByLines(frontmatter, delegatedRuling) {
  const fm = frontmatter || {};
  const codex = fm.codex && typeof fm.codex === "object" ? fm.codex : null;
  const human = fm.human_adjudication;
  const delegated = fm.delegated_adjudication;
  const obligations = (list) =>
    (Array.isArray(list) && list.length > 0
      ? ["", "Accepted obligations:", "", ...list.map((o) => `- ${cell(o)}`)]
      : []);
  if (human && typeof human === "object") {
    return [
      `The residual findings were accepted by a person: ${cell(human.actor)}, at ${cell(human.at)} ` +
        `(${human.remaining_medium} medium, ${human.remaining_low} low). Rationale: \`${cell(human.rationale_ref)}\`.`,
      ...obligations(human.accepted_obligations),
    ];
  }
  if (delegated && typeof delegated === "object") {
    const out = [
      `The residual findings were accepted by a delegate (${cell(delegated.actor)}) under standing authority from ` +
        `${cell(delegated.authorized_by)} (authorized ${cell(delegated.authorized_on)}), at ${cell(delegated.at)} ` +
        `(${delegated.remaining_medium} medium, ${delegated.remaining_low} low; ruling ${delegated.ruling_number}). ` +
        "No person reviewed these findings.",
      "",
    ];
    if (delegatedRuling && delegatedRuling.file) {
      out.push(`Ruling: \`${delegatedRuling.rel}\`. Local copy: [\`delegated-ruling.md\`](./delegated-ruling.md)`);
    } else {
      out.push(
        `**The ruling is not in this packet.** The record names \`${delegatedRuling ? delegatedRuling.rel : ""}\`, ` +
          `but ${delegatedRuling ? delegatedRuling.why : "no path is recorded"}.`
      );
    }
    out.push(`Policy file sha256: \`${cell(delegated.policy_sha256)}\`.`);
    return [...out, ...obligations(delegated.accepted_obligations)];
  }
  if (!codex || codex.last_verdict === undefined || codex.last_verdict === "none") {
    return ["_No L8 review is recorded, so there were no residual findings to accept._"];
  }
  if (codex.last_verdict === "accepted") {
    return ["_The reviewer accepted the change. Nobody had to accept residual findings._"];
  }
  return [`_Nobody has accepted them: the review verdict is \`${cell(codex.last_verdict)}\` and no adjudication is recorded._`];
}

function renderSummary({ meta, levels, accStatus, diff, autoReviewPath, codexReview, screenshotCount, rows, strict, violations, frontmatter, delegatedRuling, copyPlan, evidencePolicy }) {
  const lines = [];
  lines.push(`# Evidence Packet: ${meta.id} — ${meta.title || "(no title)"}`);
  lines.push("");
  lines.push(`> Generated ${new Date().toISOString().replace(/\.\d{3}Z$/, "Z")} for review.`);
  lines.push("");
  lines.push(`- **Mission state at packet time:** ${meta.state || "(unknown)"}`);
  lines.push(`- **Branch:** \`${meta.branch || defaultBranch(meta.id)}\``);
  if (diff.base) {
    lines.push(`- **Diff range:** \`${diff.base.slice(0, 12)}...${meta.branch || ""}\` (against \`${diff.mainRef}\`)`);
  }
  // Which submission this is, and where the earlier packets are (M-0021 D).
  const attempt = Number.isInteger(meta.attempt) ? meta.attempt : 1;
  const earlier = Array.isArray(meta.earlierAttempts) ? meta.earlierAttempts : [];
  if (earlier.length === 0) {
    lines.push(`- **Attempt:** ${attempt}`);
  } else {
    lines.push(
      `- **Attempt:** ${attempt} — the mission was sent back from review ${earlier.length} time${earlier.length === 1 ? "" : "s"}. ` +
        `Earlier packets, kept unchanged: ${earlier.map((n) => `[attempt ${n}](./attempt-${n}/summary.md)`).join(", ")}`,
    );
  }
  lines.push("");

  // Acceptance criteria
  lines.push("## Acceptance criteria");
  lines.push("");
  if (accStatus.length === 0) {
    lines.push("_No acceptance criteria declared in mission frontmatter._");
  } else {
    for (const a of accStatus) {
      lines.push(`- [${a.met ? "x" : " "}] ${a.text}`);
    }
  }
  lines.push("");

  // Verification levels
  lines.push("## Verification levels");
  lines.push("");
  lines.push("| Level | Required | Outcome | Summary |");
  lines.push("|---|---|---|---|");
  const allLevelIds = new Set([
    ...meta.requiredLevels,
    ...meta.optionalLevels,
    ...levels.keys(),
    ...rows.map((r) => r.level).filter((l) => typeof l === "string" && /^L\d+(\.\d+)?$/.test(l)),
  ]);
  const sorted = [...allLevelIds].sort((a, b) => parseFloat(a.slice(1)) - parseFloat(b.slice(1)));
  for (const lvl of sorted) {
    const entry = levels.get(lvl);
    const required = meta.requiredLevels.includes(lvl) ? "yes" : (meta.optionalLevels.includes(lvl) ? "optional" : "no");
    const listed = rows.some((r) => r.level === lvl);
    const outcome = entry ? outcomeWithAttempt(entry) : (listed ? "(no verified run)" : "(no run)");
    const summary = entry ? (entry.summary || "") : (listed ? "only unverified entries; see the table below" : "");
    lines.push(`| ${cell(lvl)} | ${required} | ${outcome} | ${cell(summary)} |`);
  }
  lines.push("");
  if (rows.some((r) => r.attempt > 1)) {
    lines.push(
      "A check marked \"attempt k of n\" has retries declared in `.dos-apes/verification.json`. " +
        "Each attempt is a full run with its own entry and output file below; the failed attempts stay in the log. " +
        "Retries are for an environment that can fail to start (a simulator, an emulator), not for a test that sometimes fails: " +
        "read the failed attempt's output before accepting the pass."
    );
    lines.push("");
  }

  // Diff stats
  lines.push("## Diff stats");
  lines.push("");
  if (diff.error) {
    lines.push(`_Diff unavailable: ${diff.error}_`);
  } else {
    lines.push("```");
    lines.push((diff.stat || "").trimEnd() || "(no changes)");
    lines.push("```");
    lines.push("");
    lines.push("Full patch: [`diff.patch`](./diff.patch)");
  }
  lines.push("");

  // Auto-review
  lines.push("## Auto code review (L0.5)");
  lines.push("");
  if (autoReviewPath) {
    lines.push(`Source: \`${path.relative(process.cwd(), autoReviewPath).replace(/\\/g, "/")}\``);
    lines.push("");
    lines.push("Local copy: [`auto-review.md`](./auto-review.md)");
  } else {
    lines.push("_No auto-review file found in `.dos-apes/auto-reviews/` or `.claude/auto-reviews/`._");
  }
  lines.push("");

  // L8 review
  lines.push("## Adversarial review (L8)");
  lines.push("");
  if (!codexReview.recorded) {
    lines.push("_No L8 review is recorded for this mission (no `codex.last_review_path`)._");
  } else if (codexReview.file) {
    lines.push(`Source: \`${codexReview.rel}\` (\`codex.last_review_path\`)`);
    lines.push("");
    lines.push("Local copy: [`codex-review.json`](./codex-review.json)");
  } else {
    lines.push(
      `**The review is not in this packet.** \`codex.last_review_path\` names \`${codexReview.rel}\`, ` +
        `but ${codexReview.why}. This packet holds no \`codex-review.json\`.`
    );
  }
  lines.push("");

  // Follow-ups: the findings of that review that did not block (M-0020 A1).
  lines.push("## Follow-ups (non-blocking findings)");
  lines.push("");
  for (const line of followUpLines(codexReview)) lines.push(line);
  lines.push("");

  // Who accepted them (M-0020 B4).
  lines.push("## Who accepted the residual findings");
  lines.push("");
  for (const line of acceptedByLines(frontmatter, delegatedRuling)) lines.push(line);
  lines.push("");

  // Screenshots
  lines.push("## Screenshots");
  lines.push("");
  if (screenshotCount > 0) {
    lines.push(`${screenshotCount} file${screenshotCount === 1 ? "" : "s"} in [\`screenshots/\`](./screenshots/).`);
  } else {
    lines.push("_No L7 visual artifacts captured for this mission._");
  }
  lines.push("");

  // Files not copied (M-0020 E)
  lines.push("## Files not copied");
  lines.push("");
  for (const line of notCopiedLines(copyPlan || { skipped: [] }, evidencePolicy || {})) lines.push(line);
  lines.push("");

  // Verification log
  lines.push("## Verification log");
  lines.push("");
  lines.push("Full machine-readable record: [`verification.jsonl`](./verification.jsonl)");
  lines.push("");

  // Every entry, marked
  lines.push("## Verification entries");
  lines.push("");
  lines.push(
    "A runner entry is verified when its output file is present and its sha256 matches the entry. " +
      "The L8 entry is verified when it agrees with the review file the mission records. " +
      "Every other entry is unverified and never sets a level's outcome. " +
      "This is not tamper-proof: L8 and a clean-clone re-run are the independent controls."
  );
  lines.push("");
  if (rows.length === 0) {
    lines.push("_The verification log is empty._");
  } else {
    lines.push("| # | Level | Check | Outcome | Source | Status | Note |");
    lines.push("|---|---|---|---|---|---|---|");
    for (const r of rows) {
      const note = `${r.attempt ? `attempt ${r.attempt} of ${r.attempts_allowed}; ` : ""}${r.reason}${r.superseded ? "; superseded by a later verified entry" : ""}`;
      lines.push(
        `| ${r.index} | ${cell(r.level)} | ${cell(r.check)} | ${cell(r.outcome)} | ${cell(r.source)} | ${r.status} | ${cell(note)} |`
      );
    }
    lines.push("");
    lines.push("Machine-readable: [`verification-status.json`](./verification-status.json)");
  }
  lines.push("");
  if (violations.length > 0) {
    lines.push(strict ? "**Strict check: FAILED.**" : "**A strict check (`--strict`) would fail:**");
    lines.push("");
    for (const v of violations) lines.push(`- ${cell(v)}`);
  } else {
    lines.push(strict ? "**Strict check: passed.**" : "_A strict check (`--strict`) would pass._");
  }
  lines.push("");

  return lines.join("\n");
}

// ─── Declared retries (M-0021 F) ────────────────────────────────────────────

// { attempt, attempts_allowed } of a runner entry whose check declares
// retries in .dos-apes/verification.json; {} for every other entry.
function attemptOf(entry) {
  const k = entry && entry.attempt;
  const n = entry && entry.attempts_allowed;
  if (!Number.isInteger(k) || !Number.isInteger(n) || n < 2 || k < 1 || k > n) return {};
  return { attempt: k, attempts_allowed: n };
}

// The outcome as the summary shows it. A pass on a later attempt is never a
// bare "pass": the reader has to see that the first run failed.
function outcomeWithAttempt(entry) {
  const { attempt, attempts_allowed: allowed } = attemptOf(entry);
  if (!attempt) return entry.outcome;
  if (entry.outcome === "pass" && attempt > 1) return `passed on attempt ${attempt} of ${allowed}`;
  return `${entry.outcome} (attempt ${attempt} of ${allowed})`;
}

// ─── Attempts (M-0021 D) ────────────────────────────────────────────────────

const ATTEMPT_RE = /^attempt-([1-9]\d{0,3})$/;

// The numbers of the attempt-<n>/ directories directly inside `dir`, ascending.
function attemptNumbers(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return [];
  }
  return entries
    .filter((e) => e.isDirectory() && ATTEMPT_RE.test(e.name))
    .map((e) => parseInt(ATTEMPT_RE.exec(e.name)[1], 10))
    .sort((a, b) => a - b);
}

// What has to move before a new packet is written to `outDir`.
//   carried  the packet a rejection carried out of review/ (the mission's
//            companion directory in its current state), or null
// → { moves: [{ from, to }], attempt, earlier: [n, ...] } ; throws when a
// destination already exists.
function planAttempts({ outDir, carried }) {
  const kept = attemptNumbers(outDir);
  const moves = [];
  const numbers = new Set(kept);
  if (carried && fs.existsSync(carried) && path.resolve(carried) !== path.resolve(outDir)) {
    const nested = attemptNumbers(carried);
    const own = Math.max(0, ...nested, ...kept) + 1;
    for (const n of nested) moves.push({ from: path.join(carried, `attempt-${n}`), to: path.join(outDir, `attempt-${n}`), number: n });
    moves.push({ from: carried, to: path.join(outDir, `attempt-${own}`), number: own, body: true });
    for (const m of moves) {
      if (fs.existsSync(m.to)) {
        throw new Error(
          `an earlier packet cannot be kept: ${m.to} already exists, and ${m.from} would be moved there. ` +
            "Nothing was written. Two packets claim one attempt number; move one of them by hand",
        );
      }
      numbers.add(m.number);
    }
  }
  const earlier = [...numbers].sort((a, b) => a - b);
  return { moves, attempt: (earlier.length ? earlier[earlier.length - 1] : 0) + 1, earlier };
}

// Carry out the plan, then clear `outDir` of everything but its attempts.
function applyAttempts(plan, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  // What is in outDir now, attempts aside, is a packet this same submission
  // wrote earlier: it is replaced.
  for (const name of fs.readdirSync(outDir)) {
    if (ATTEMPT_RE.test(name)) continue;
    fs.rmSync(path.join(outDir, name), { recursive: true, force: true });
  }
  for (const m of plan.moves) {
    if (!m.body) {
      fs.renameSync(m.from, m.to);
      continue;
    }
    // The carried packet's own files (its nested attempts have moved out).
    fs.mkdirSync(m.to, { recursive: true });
    for (const name of fs.readdirSync(m.from)) fs.renameSync(path.join(m.from, name), path.join(m.to, name));
    fs.rmdirSync(m.from);
  }
}

// ─── Verb: generate ─────────────────────────────────────────────────────────

function cmdGenerate(id, { strict = false } = {}) {
  const root = repoRoot();
  const tracker = trackerFor(root);

  if (!tracker.isValidId(id)) {
    fail(`invalid mission ID "${id}" — must match M-NNNN`);
  }

  // An unsafe integration_branch refuses the run before anything is written.
  try {
    getIntegrationBranch(root);
  } catch (err) {
    fail(err.message);
  }

  let mission;
  try {
    mission = tracker.findMissionById(id);
  } catch (err) {
    fail(err.message);
  }
  if (!mission) {
    fail(`mission ${id} not found in any .planning/missions/<state>/`);
  }

  const fm = mission.frontmatter || {};
  const meta = {
    id: fm.id || id,
    title: fm.title || null,
    state: fm.state || mission.state,
    branch: (fm.workspace && fm.workspace.branch) || null,
    acceptance: Array.isArray(fm.acceptance) ? fm.acceptance : [],
    requiredLevels: (fm.verification && Array.isArray(fm.verification.required_levels))
      ? fm.verification.required_levels : [],
    optionalLevels: (fm.verification && Array.isArray(fm.verification.optional_levels))
      ? fm.verification.optional_levels : [],
    body: mission.body,
  };

  // Output destination — always under review/, regardless of current state.
  // Derived from the planning dir the tracker resolved, so the diff exclusion
  // below is anchored where this run actually writes.
  const outDir = path.join(tracker.root, "review", id, "evidence");
  const planningRel = path.relative(root, tracker.root).split(path.sep).join("/");

  // Compute diff against the integration branch, excluding this mission's packet in any lane.
  const branch = meta.branch || defaultBranch(id);
  const diff = computeDiff(root, branch, `${planningRel}/*/${id}/evidence/**`);

  // Acceptance status from workpad checkboxes.
  const accStatus = acceptanceStatus(meta.body, meta.acceptance);

  // Find auto-review.
  const autoReviewPath = findAutoReview(root, id);

  // Find the L8 review the mission records.
  const codexReview = findCodexReview(root, fm);
  // And the ruling file, when a delegate accepted its residual findings.
  const delegatedRuling = findDelegatedRuling(root, fm);

  // Locate per-mission directory (may live under any state).
  const perMissionDir = path.join(root, ".planning", "missions", mission.state, id);
  const screenshotsSrc = path.join(perMissionDir, "screenshots");
  const outputsSrc = path.join(perMissionDir, "verification");

  // Mark every entry before the packet directory is touched: when the
  // mission is already in review/ the packet is written inside the same
  // companion directory the output files are read from.
  const log = readVerificationLog(tracker, id);
  const rows = markEntries(log.entries, perMissionDir, configuredChecks(root), { codexReview, missionId: id });
  // A level's outcome comes from verified entries and skips only.
  const levels = latestByLevel(log.entries, rows);
  const violations = strictViolations(log.entries, rows, levels);

  // Gate: every required level must have a passing, verified entry.
  const missing = [];
  for (const lvl of meta.requiredLevels) {
    const e = levels.get(lvl);
    if (!e || e.outcome !== "pass") {
      missing.push({ level: lvl, status: e ? e.outcome : "(no verified run)" });
    }
  }
  if (missing.length > 0) {
    const list = missing.map((m) => `${m.level} (${m.status})`).join(", ");
    fail(`missing required passing verification level${missing.length > 1 ? "s" : ""}: ${list}`);
  }

  // Idempotent: wipe and recreate, keeping every earlier attempt. A packet
  // that a rejection carried back to this mission's companion directory is
  // moved in beside the new one first (M-0021 D).
  let attempts;
  try {
    attempts = planAttempts({ outDir, carried: mission.state === "review" ? null : path.join(perMissionDir, "evidence") });
  } catch (err) {
    fail(err.message);
  }
  applyAttempts(attempts, outDir);
  meta.attempt = attempts.attempt;
  meta.earlierAttempts = attempts.earlier;

  // Which evidence files are copied (M-0020 E): once per sha256, inside the
  // caps of the policy at the mission's merge-base.
  const evidencePolicy = reviewPolicy.loadPolicyFor({
    cwd: root,
    projectRoot: findProjectRoot(root),
    head: reviewPolicy.missionHead({ cwd: root, frontmatter: fm }).head,
    merged: reviewPolicy.isMerged(fm),
  }).policy.evidence;
  const copyPlan = planEvidenceCopies(
    [...listEvidenceFiles(screenshotsSrc, "screenshots", root), ...listEvidenceFiles(outputsSrc, "verification", root)],
    evidenceCaps(evidencePolicy)
  );

  // 1. summary.md
  fs.writeFileSync(
    path.join(outDir, "summary.md"),
    renderSummary({
      meta,
      levels,
      accStatus,
      diff,
      autoReviewPath,
      codexReview,
      screenshotCount: copyPlan.copy.filter((e) => e.rel.startsWith("screenshots/")).length,
      copyPlan,
      evidencePolicy,
      rows,
      strict,
      violations,
      frontmatter: fm,
      delegatedRuling,
    })
  );

  // 2. verification.jsonl (copy)
  if (fs.existsSync(log.file)) {
    fs.copyFileSync(log.file, path.join(outDir, "verification.jsonl"));
  } else {
    fs.writeFileSync(path.join(outDir, "verification.jsonl"), "");
  }

  // 3. diff-stats.txt + 4. diff.patch
  if (diff.error) {
    fs.writeFileSync(path.join(outDir, "diff-stats.txt"), `(diff unavailable: ${diff.error})\n`);
    fs.writeFileSync(path.join(outDir, "diff.patch"), "");
  } else {
    fs.writeFileSync(path.join(outDir, "diff-stats.txt"), diff.stat || "");
    fs.writeFileSync(path.join(outDir, "diff.patch"), diff.patch || "");
  }

  // 5. auto-review.md
  if (autoReviewPath) {
    fs.copyFileSync(autoReviewPath, path.join(outDir, "auto-review.md"));
  }

  // 5b. codex-review.json
  if (codexReview.file) {
    // Written from the bytes that were checked, not re-read from the path.
    fs.writeFileSync(path.join(outDir, "codex-review.json"), codexReview.text);
  }

  // 5c. delegated-ruling.md
  if (delegatedRuling && delegatedRuling.file) {
    fs.writeFileSync(path.join(outDir, "delegated-ruling.md"), delegatedRuling.text);
  }

  // 6. screenshots/
  // 7. verification/ (the runner's output files) + verification-status.json
  // Both from the copy plan: one copy per sha256, inside the caps.
  let shots = 0;
  let outputs = 0;
  for (const e of copyPlan.copy) {
    const dst = path.join(outDir, ...e.rel.split("/"));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(e.abs, dst);
    if (e.rel.startsWith("screenshots/")) shots++;
    else outputs++;
  }
  if (copyPlan.skipped.length > 0) {
    fs.writeFileSync(
      path.join(outDir, "files-not-copied.json"),
      JSON.stringify(
        {
          mission: id,
          max_file_mb: evidencePolicy.max_file_mb,
          max_total_mb: evidencePolicy.max_total_mb,
          files: copyPlan.skipped.map((f) => ({
            name: f.rel,
            size: f.size,
            sha256: f.sha256,
            original_path: f.original,
            why: f.why,
            duplicate_of: f.duplicate_of,
          })),
        },
        null,
        2
      ) + "\n"
    );
    info(`  ${copyPlan.skipped.length} evidence file${copyPlan.skipped.length === 1 ? "" : "s"} not copied (listed in summary.md and files-not-copied.json)`);
  }
  fs.writeFileSync(
    path.join(outDir, "verification-status.json"),
    JSON.stringify(
      {
        mission: id,
        strict: { requested: strict, ok: violations.length === 0, violations },
        entries: rows,
      },
      null,
      2
    ) + "\n"
  );

  info(`packet for ${id} written to ${path.relative(root, outDir).replace(/\\/g, "/")}` +
    (attempts.earlier.length ? ` (attempt ${attempts.attempt}; earlier: ${attempts.earlier.map((n) => `attempt-${n}/`).join(", ")})` : ""));
  info(`  ${log.entries.length} verification entries, ${shots} screenshot${shots === 1 ? "" : "s"}, auto-review ${autoReviewPath ? "included" : "absent"}`);
  if (codexReview.recorded) {
    if (codexReview.file) info(`  L8 review ${codexReview.rel} included as codex-review.json`);
    else process.stderr.write(`${PREFIX} L8 review not included: codex.last_review_path names ${codexReview.rel}, but ${codexReview.why}\n`);
  }
  const unverified = rows.filter((r) => r.status !== "verified").length;
  info(`  ${rows.length - unverified} verified, ${unverified} unverified, ${outputs} output file${outputs === 1 ? "" : "s"}`);

  if (strict && violations.length > 0) {
    process.stderr.write(`${PREFIX} --strict: ${violations.length} entr${violations.length === 1 ? "y" : "ies"} refused:\n`);
    for (const v of violations) process.stderr.write(`${PREFIX}   ${v}\n`);
    process.stderr.write(
      `${PREFIX} run each check with: node scripts/verify-run.js <check>  (a level that was skipped: node scripts/log-verification.js <level> skip "<reason>")\n`
    );
    process.exit(1);
  }
}

// ─── Main ───────────────────────────────────────────────────────────────────

function usage() {
  process.stderr.write(
    "Usage:\n  node evidence-packet.js generate <M-NNNN> [--strict]\n"
  );
  process.exit(2);
}

function main() {
  const [verb, ...rest] = process.argv.slice(2);
  if (!verb) usage();
  const flags = rest.filter((a) => a.startsWith("--"));
  const positional = rest.filter((a) => !a.startsWith("--"));
  switch (verb) {
    case "generate":
      if (positional.length !== 1 || flags.some((f) => f !== "--strict")) usage();
      cmdGenerate(positional[0], { strict: flags.includes("--strict") });
      break;
    default:
      usage();
  }
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    fail(err && err.message ? err.message : String(err));
  }
}

module.exports = {
  evidenceCaps, planEvidenceCopies, listEvidenceFiles,
  // The rules that decide a level's result, shared with lib/resume.js.
  markEntries, latestByLevel, rowCounts, configuredChecks, findCodexReview,
  planAttempts, attemptNumbers,
};
