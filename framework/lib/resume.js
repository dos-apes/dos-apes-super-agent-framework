"use strict";
//
// resume.js — where an interrupted mission stands (M-0021 B1).
//
// `mission-cli.js resume-brief <id>` prints what this library returns. It is
// deterministic and read-only: it reads the mission file, git, the
// verification log, the remote (git ls-remote) and GitHub (through gh, for
// the delivery check). It writes nothing, stages nothing and never fetches.
//
// Exports:
//   resumeBrief({ id, cwd, env })
//       → { found: false }
//       | { found: true, resumable: false, state }
//       | { found: true, resumable: true, brief }
//   renderBrief(brief)   → lines of text for a person
//
// The brief:
//   id, title, state
//   mission       { file, source }  source is "mission-worktree" (the copy in
//                 the mission's own worktree: the live one once a build has
//                 started), "invoking-worktree" or "project-root"
//   worktree      { path, exists, is_worktree, reason }
//   branch        { name, exists, head, checked_out, upstream, ahead, behind,
//                   unpushed, commits_on_branch, integration }
//   uncommitted   tracked files with staged or unstaged changes
//   untracked     files git does not track (ignored files are not listed)
//   workpad       { total, last: [{ at, text }] }  the last 5 entries
//   verification  { required_levels, levels: [{ level, required, outcome,
//                   summary, at }], lacking, predates_uncommitted }
//   codex         the mission's codex block, or null
//   l8_enabled    whether the project runs the L8 review
//   packet        { exists, path }  the evidence packet summary
//   delivery      { result, reasons, pull_request, ci }
//   disk          { result, free_bytes, required_bytes, min_free_gb }
//   next_step     { step, title, reason, actions }
//
// A level's result is the one the evidence packet would show: only a
// verified runner entry, the verified L8 entry, or a skip with a reason
// counts (scripts/evidence-packet.js). `lacking` is every required level
// whose result is not a verified pass.
//
// `predates_uncommitted` names each level whose counted result is older than
// an uncommitted or untracked file outside .planning/ (or any such file was
// deleted, which leaves no time to compare). Those results describe a tree
// that has since changed: the check is run again, not trusted.
//
// next_step.step is an apes-build mission-mode step:
//   "3"     create the worktree (the mission is in doing, no worktree on disk)
//   "4"     execute: implement, then run the checks
//   "4.5"   the L8 review loop
//   "5"     generate evidence and submit, or (in review) deliver the work
//   "none"  in review and delivered: nothing is left for the builder
//   "stop"  the facts do not fit a rule: report and wait for the owner
//
// Zero npm dependencies.
//

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const reviewTarget = require("./review-target.js");
const projectConfig = require("./project-config.js");
const disk = require("./disk.js");
const { MissionTracker } = require("./mission-tracker.js");

const WORKPAD_TAIL = 5;
const LIST_CAP = 200;
const RESUMABLE_STATES = ["doing", "review"];

function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  return { ok: !r.error && r.status === 0, stdout: r.stdout || "", stderr: r.stderr || "" };
}

const slash = (p) => p.split(path.sep).join("/");

function locate(root, id) {
  try {
    const tracker = new MissionTracker({ root: path.join(root, reviewTarget.PLANNING_DIR, "missions") });
    const m = tracker.findMissionById(id);
    return m ? { ...m, root, tracker } : null;
  } catch (_) {
    return null;
  }
}

function declaredWorktree(frontmatter, id) {
  const ws = frontmatter && typeof frontmatter.workspace === "object" && frontmatter.workspace ? frontmatter.workspace : {};
  return typeof ws.worktree === "string" && ws.worktree ? ws.worktree : `.worktrees/${id}`;
}

// ─── Parts of the brief ─────────────────────────────────────────────────────

function branchFacts({ gitCwd, branch, projectRoot, checkout }) {
  const out = {
    name: branch || null, exists: false, head: null, checked_out: null,
    upstream: null, ahead: null, behind: null, unpushed: null,
    commits_on_branch: null, integration: null,
  };
  if (checkout) {
    const cur = git(checkout, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
    out.checked_out = cur.ok ? cur.stdout.trim() : "(detached)";
  }
  if (!branch || !/^[A-Za-z0-9._/-]+$/.test(branch) || branch.startsWith("-")) return out;
  const head = git(gitCwd, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`]);
  if (!head.ok) return out;
  out.exists = true;
  out.head = head.stdout.trim();

  const up = git(gitCwd, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", `${branch}@{upstream}`]);
  if (up.ok && up.stdout.trim()) {
    out.upstream = up.stdout.trim();
    const counts = git(gitCwd, ["rev-list", "--left-right", "--count", `refs/heads/${branch}...${out.upstream}`]);
    const m = counts.ok ? /^(\d+)\s+(\d+)/.exec(counts.stdout.trim()) : null;
    if (m) {
      out.ahead = parseInt(m[1], 10);
      out.behind = parseInt(m[2], 10);
    }
  }
  const remotes = git(gitCwd, ["remote"]);
  if (remotes.ok && remotes.stdout.trim() !== "") {
    const n = git(gitCwd, ["rev-list", "--count", `refs/heads/${branch}`, "--not", "--remotes"]);
    if (n.ok) out.unpushed = parseInt(n.stdout.trim(), 10);
  }
  try {
    const integration = projectConfig.resolveIntegrationRef(projectRoot, { cwd: gitCwd });
    if (integration) {
      out.integration = integration.ref;
      const n = git(gitCwd, ["rev-list", "--count", `${integration.ref}..refs/heads/${branch}`]);
      if (n.ok) out.commits_on_branch = parseInt(n.stdout.trim(), 10);
    }
  } catch (_) { /* an unsafe integration_branch: reported by every other command */ }
  return out;
}

function treeFacts(checkout) {
  const out = { uncommitted: [], untracked: [], readable: false };
  if (!checkout) return out;
  const status = git(checkout, ["status", "--porcelain", "--untracked-files=all", "-z"]);
  if (!status.ok) return out;
  out.readable = true;
  const parts = status.stdout.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i];
    if (rec.length < 4) continue;
    const code = rec.slice(0, 2);
    const file = rec.slice(3);
    if (code === "??") out.untracked.push(file);
    else out.uncommitted.push(file);
    if (code[0] === "R" || code[0] === "C") i++; // the next field is the old name
  }
  out.uncommitted.sort();
  out.untracked.sort();
  return out;
}

function workpadFacts(body) {
  const lines = String(body || "").split(/\r?\n/);
  let start = lines.findIndex((l) => /^## Workpad\s*$/.test(l));
  if (start === -1) return { total: 0, last: [] };
  const entries = [];
  let current = null;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^## /.test(lines[i])) break;
    const m = /^### (\d{4}-\d{2}-\d{2} \d{2}:\d{2})\s*$/.exec(lines[i]);
    if (m) {
      current = { at: m[1], text: [] };
      entries.push(current);
    } else if (current) {
      current.text.push(lines[i]);
    }
  }
  const done = entries.map((e) => ({ at: e.at, text: e.text.join("\n").trim() }));
  return { total: done.length, last: done.slice(-WORKPAD_TAIL) };
}

// The newest change among the files that can outdate a verification result:
// uncommitted and untracked files outside .planning/. → { any, at } where
// at is a ms timestamp, or Infinity when a changed file is gone.
function newestChange(checkout, tree) {
  const files = [...tree.uncommitted, ...tree.untracked]
    .filter((f) => f !== ".planning" && !f.startsWith(`${reviewTarget.PLANNING_DIR}/`));
  let at = 0;
  for (const f of files) {
    try {
      at = Math.max(at, fs.statSync(path.join(checkout, f)).mtimeMs);
    } catch (_) {
      at = Infinity;
    }
  }
  return { any: files.length > 0, at };
}

function verificationFacts({ mission, checkout, tree }) {
  // Required lazily: the packet generator is a script, and only this part of
  // the brief needs its rules.
  const packet = require("../scripts/evidence-packet.js");
  const fm = mission.frontmatter || {};
  const required = fm.verification && Array.isArray(fm.verification.required_levels)
    ? fm.verification.required_levels.slice() : [];
  const missionDir = path.join(mission.root, reviewTarget.PLANNING_DIR, "missions", mission.state, fm.id);
  const logFile = path.join(missionDir, "verification.jsonl");
  const entries = [];
  try {
    for (const line of fs.readFileSync(logFile, "utf8").split(/\r?\n/)) {
      if (!line.trim()) continue;
      try { entries.push(JSON.parse(line)); } catch (_) { /* a malformed line never counts */ }
    }
  } catch (_) { /* no log yet */ }

  const codexReview = packet.findCodexReview(mission.root, fm);
  const rows = packet.markEntries(entries, missionDir, packet.configuredChecks(mission.root), { codexReview, missionId: fm.id });
  const byLevel = packet.latestByLevel(entries, rows);

  // The oldest result that still counts at each level: one stale check makes
  // the level stale.
  const oldest = new Map();
  entries.forEach((e, i) => {
    if (!e || !e.level || rows[i].superseded || !packet.rowCounts(rows[i])) return;
    const t = Date.parse(e.timestamp);
    if (Number.isNaN(t)) return;
    if (!oldest.has(e.level) || t < oldest.get(e.level)) oldest.set(e.level, t);
  });

  const ids = [...new Set([...required, ...byLevel.keys()])]
    .sort((a, b) => parseFloat(String(a).slice(1)) - parseFloat(String(b).slice(1)));
  const levels = ids.map((level) => {
    const e = byLevel.get(level);
    return {
      level,
      required: required.includes(level),
      outcome: e ? e.outcome : "none",
      summary: e && typeof e.summary === "string" ? e.summary : "",
      at: oldest.has(level) ? new Date(oldest.get(level)).toISOString() : null,
    };
  });
  const lacking = required.filter((level) => {
    const e = byLevel.get(level);
    return !e || e.outcome !== "pass";
  });

  const change = checkout ? newestChange(checkout, tree) : { any: false, at: 0 };
  const predates = !change.any ? [] : levels
    .filter((l) => l.outcome === "pass" && (!oldest.has(l.level) || oldest.get(l.level) < change.at))
    .map((l) => l.level);

  return { required_levels: required, levels, lacking, predates_uncommitted: predates, entries: entries.length };
}

function l8Enabled(checkout, projectRoot) {
  const rel = path.join(".dos-apes", "codex-review-config.json");
  const file = checkout && fs.existsSync(path.join(checkout, rel)) ? path.join(checkout, rel) : path.join(projectRoot, rel);
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
    return !!parsed && typeof parsed === "object" && parsed.enabled === true;
  } catch (_) {
    return false;
  }
}

function deliveryFacts({ cwd, projectRoot, frontmatter, env }) {
  try {
    const delivery = require("./delivery.js");
    const check = delivery.checkDelivery({ cwd, projectRoot, frontmatter, env });
    return {
      result: check.result,
      reasons: check.reasons || [],
      pull_request: check.pull_request || null,
      ci: check.ci ? check.ci.state || null : null,
    };
  } catch (err) {
    return { result: "error", reasons: [String((err && err.message) || err)], pull_request: null, ci: null };
  }
}

function diskFacts(projectRoot, env) {
  try {
    const check = disk.checkDisk({ projectRoot, env });
    return {
      result: check.result, free_bytes: check.free_bytes, required_bytes: check.required_bytes,
      min_free_gb: check.min_free_gb, reason: check.reason,
    };
  } catch (err) {
    return { result: "error", free_bytes: null, required_bytes: null, min_free_gb: null, reason: String((err && err.message) || err) };
  }
}

// ─── next_step ──────────────────────────────────────────────────────────────

const KEEP = "Do not discard, stash away or reset the uncommitted work: read it, then continue from it.";

function nextStep(b) {
  const id = b.id;
  const step = (n, title, reason, actions) => ({ step: n, title, reason, actions });
  const stop = (reason) => step("stop", "Stop and report", reason,
    ["Report the brief to the owner and wait. Change nothing."]);
  const dirty = b.uncommitted.length + b.untracked.length;
  const code = [...b.uncommitted, ...b.untracked].filter((f) => !f.startsWith(".planning/"));

  if (b.worktree.exists && !b.worktree.is_worktree) {
    return stop(`${b.worktree.path} exists but ${b.worktree.reason}; it must not be re-created or removed without the owner`);
  }
  if (b.worktree.is_worktree && b.branch.name && b.branch.checked_out !== b.branch.name) {
    return stop(`the worktree is on ${b.branch.checked_out}, not on the mission branch ${b.branch.name}`);
  }
  if (!b.branch.exists && b.worktree.is_worktree) {
    return stop(`the mission branch ${b.branch.name} does not resolve`);
  }

  if (b.state === "review") {
    if (code.length > 0) {
      return stop(
        `the mission is in review but its checkout has ${code.length} uncommitted or untracked file(s) outside .planning/. ` +
          "The packet does not describe them, and whether they belong to the mission is the owner's call",
      );
    }
    const d = b.delivery;
    if (d.result === "delivered" || d.result === "no-remote") {
      return step("none", "Awaiting review", d.result === "delivered"
        ? "the mission is in review and delivered: pushed, a pull request, CI green"
        : "the mission is in review and the repository has no remote, so delivery does not apply",
      [
        "Nothing is left for the builder. Report the brief.",
        `Closeout is the owner's, after the merge: node scripts/mission-cli.js record-merge ${id}, then node scripts/mission-cli.js move ${id} done`,
      ]);
    }
    const needsOwner = d.result === "cannot-verify" || d.result === "error";
    return step("5", "Deliver the work (Step 5, after the move to review)",
      `the mission is in review and delivery is ${d.result}${needsOwner ? ": this needs the owner" : ""}` +
        (d.reasons.length ? ` (${d.reasons.join("; ")})` : ""),
      needsOwner
        ? [`Run node scripts/check-delivery.js ${id} once more; if it still cannot verify, stop and say "needs the owner".`]
        : [
          "From the mission worktree: git push -u origin HEAD, then open a pull request if there is none.",
          `node scripts/check-delivery.js ${id} --wait 900`,
        ]);
  }

  // state: doing
  if (!b.worktree.exists) {
    const low = b.disk.result === "low";
    return step("3", "Create the worktree",
      `the mission is in doing and ${b.worktree.path} is not on disk` +
        (b.branch.exists ? `; the branch ${b.branch.name} exists with ${b.branch.commits_on_branch === null ? "its" : b.branch.commits_on_branch} commit(s) and is reused` : "") +
        (low ? ". There is not enough free disk space: resolve that first" : ""),
      [
        ...(low ? ["node scripts/check-disk.js  (not enough space: report it and stop; do not delete anything to make room)"] : ["node scripts/check-disk.js"]),
        `node scripts/mission-worktree.js create ${id}`,
        `node scripts/mission-cli.js set-active ${id}`,
      ]);
  }

  const rerun = b.verification.predates_uncommitted;
  const lacking = b.verification.lacking;
  // Uncommitted mission records under .planning/ (the verification log, the
  // runner's output files, workpad entries) are the normal state of a build
  // and do not hold the mission at Step 4; uncommitted work does.
  if (code.length > 0 || lacking.length > 0 || rerun.length > 0) {
    const why = [];
    if (code.length > 0) why.push(`${code.length} uncommitted or untracked file(s) of work in progress`);
    if (lacking.length > 0) why.push(`required level(s) without a verified pass: ${lacking.join(", ")}`);
    if (rerun.length > 0) why.push(`result(s) that predate the uncommitted changes: ${rerun.join(", ")}`);
    const actions = [`node scripts/mission-cli.js set-active ${id}`, "Enter the existing worktree; do not create it again."];
    if (dirty > 0) actions.push(KEEP);
    if (rerun.length > 0) {
      actions.push(`Run again, through node scripts/verify-run.js <check>, every check at: ${rerun.join(", ")}. Their results are older than the uncommitted changes.`);
    }
    if (lacking.length > 0) {
      actions.push(`Finish the work, then run the checks for: ${lacking.join(", ")} (node scripts/verify-run.js --list).`);
    }
    return step("4", "Mark active and execute", `the worktree exists and the mission has ${why.join("; ")}`, actions);
  }

  const verdict = b.codex && typeof b.codex.last_verdict === "string" ? b.codex.last_verdict : "none";
  if (b.l8_enabled && verdict === "none") {
    return step("4.5", "Adversarial review (L8) loop",
      "every required level has a verified pass, no work is uncommitted, L8 is enabled and no verdict is recorded",
      [`node scripts/mission-cli.js set-active ${id}`, `node scripts/codex-review-loop.js --mission ${id}`]);
  }
  return step("5", "Generate evidence and submit for review",
    "every required level has a verified pass and no work is uncommitted" +
      (verdict !== "none" ? `; the L8 verdict is ${verdict}` : "; L8 is not enabled"),
    [
      `node scripts/mission-cli.js set-active ${id}`,
      `node scripts/evidence-packet.js generate ${id} --strict`,
      `node scripts/mission-cli.js move ${id} review, commit, then deliver (push, pull request, node scripts/check-delivery.js ${id} --wait 900)`,
    ]);
}

// ─── The brief ──────────────────────────────────────────────────────────────

function resumeBrief({ id, cwd = process.cwd(), env = process.env } = {}) {
  const projectRoot = reviewTarget.findProjectRoot(cwd);
  const invokingRoot = reviewTarget.findInvokingRoot(cwd, projectRoot);

  // Any copy tells us where the worktree is declared; the worktree's copy,
  // when there is one, is the live record.
  const invokingCopy = reviewTarget.samePath(invokingRoot, projectRoot) ? null : locate(invokingRoot, id);
  const rootCopy = locate(projectRoot, id);
  const first = invokingCopy || rootCopy;
  const rel = declaredWorktree(first ? first.frontmatter : null, id);
  const declared = reviewTarget.checkDeclaredWorktree(rel, projectRoot);
  const worktreeAbs = declared.ok ? declared.abs : null;
  const worktreeCopy = worktreeAbs ? locate(worktreeAbs, id) : null;

  let mission = null;
  let source = "none";
  if (worktreeCopy) {
    mission = worktreeCopy;
    source = "mission-worktree";
  } else if (invokingCopy) {
    mission = invokingCopy;
    source = "invoking-worktree";
  } else if (rootCopy) {
    mission = rootCopy;
    source = "project-root";
  }
  if (!mission) return { found: false };
  if (!RESUMABLE_STATES.includes(mission.state)) return { found: true, resumable: false, state: mission.state };

  const fm = mission.frontmatter || {};
  const branchName = fm.workspace && typeof fm.workspace.branch === "string" ? fm.workspace.branch : null;

  // The checkout that holds the work: the mission worktree, else a checkout
  // that is on the mission branch.
  let checkout = worktreeAbs;
  if (!checkout && branchName) {
    for (const root of [invokingRoot, projectRoot]) {
      const cur = git(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
      if (cur.ok && cur.stdout.trim() === branchName) {
        checkout = root;
        break;
      }
    }
  }

  const exists = fs.existsSync(path.resolve(projectRoot, rel));
  const tree = treeFacts(checkout);
  const brief = {
    id,
    title: typeof fm.title === "string" ? fm.title : "",
    state: mission.state,
    mission: { file: slash(path.relative(projectRoot, mission.path)), source },
    worktree: {
      path: rel,
      exists,
      is_worktree: declared.ok,
      reason: declared.ok ? "" : (exists ? declared.reason : "does not exist"),
    },
    branch: branchFacts({ gitCwd: checkout || projectRoot, branch: branchName, projectRoot, checkout }),
    uncommitted: tree.uncommitted.slice(0, LIST_CAP),
    untracked: tree.untracked.slice(0, LIST_CAP),
    uncommitted_total: tree.uncommitted.length,
    untracked_total: tree.untracked.length,
    workpad: workpadFacts(mission.body),
    verification: verificationFacts({ mission, checkout, tree }),
    codex: fm.codex && typeof fm.codex === "object" ? { ...fm.codex } : null,
    l8_enabled: l8Enabled(checkout, projectRoot),
    packet: (() => {
      const p = path.join(mission.root, reviewTarget.PLANNING_DIR, "missions", "review", id, "evidence", "summary.md");
      return { exists: fs.existsSync(p), path: slash(path.relative(projectRoot, p)) };
    })(),
    delivery: deliveryFacts({ cwd: checkout || mission.root, projectRoot, frontmatter: fm, env }),
    disk: diskFacts(projectRoot, env),
  };
  brief.next_step = nextStep(brief);
  return { found: true, resumable: true, brief };
}

function renderBrief(b) {
  const lines = [];
  const list = (label, items, total) => {
    if (total === 0) {
      lines.push(`${label}: none`);
      return;
    }
    lines.push(`${label}: ${total}`);
    for (const f of items.slice(0, 20)) lines.push(`    ${f}`);
    if (total > 20) lines.push(`    ... and ${total - 20} more (all are in the JSON)`);
  };
  lines.push(`Resume brief for ${b.id}${b.title ? ` — ${b.title}` : ""}`);
  lines.push(`  State: ${b.state}   Mission file: ${b.mission.file} (${b.mission.source})`);
  lines.push(`  Worktree: ${b.worktree.path} — ${b.worktree.is_worktree ? "exists" : (b.worktree.exists ? `exists, but ${b.worktree.reason}` : "NOT on disk")}`);
  const br = b.branch;
  if (!br.exists) {
    lines.push(`  Branch: ${br.name || "(none declared)"} — does not resolve`);
  } else {
    const track = br.upstream
      ? `upstream ${br.upstream}, ${br.ahead} ahead, ${br.behind} behind`
      : `no upstream${br.unpushed === null ? "" : `, ${br.unpushed} commit(s) on no remote`}`;
    lines.push(`  Branch: ${br.name} at ${br.head.slice(0, 12)} — ${track}` +
      (br.commits_on_branch === null ? "" : `; ${br.commits_on_branch} commit(s) since ${br.integration}`));
    if (br.checked_out && br.checked_out !== br.name) lines.push(`  The checkout is on ${br.checked_out}, not on the mission branch.`);
  }
  list("  Uncommitted files", b.uncommitted, b.uncommitted_total);
  list("  Untracked files", b.untracked, b.untracked_total);
  lines.push(`  Workpad: ${b.workpad.total} entr${b.workpad.total === 1 ? "y" : "ies"}${b.workpad.last.length ? "; the last:" : ""}`);
  for (const e of b.workpad.last) lines.push(`    ${e.at}  ${e.text.split("\n")[0].slice(0, 160)}`);
  const v = b.verification;
  lines.push(`  Verification (${v.entries} log entr${v.entries === 1 ? "y" : "ies"}):`);
  if (v.levels.length === 0) lines.push("    no required level and no counted result");
  for (const l of v.levels) {
    lines.push(`    ${l.level}  ${l.required ? "required" : "optional"}  ${l.outcome === "none" ? "no verified result" : l.outcome}${l.at ? `  (${l.at})` : ""}`);
  }
  lines.push(`    Required levels without a verified pass: ${v.lacking.length ? v.lacking.join(", ") : "none"}`);
  if (v.predates_uncommitted.length) {
    lines.push(`    Results older than the uncommitted changes (run again): ${v.predates_uncommitted.join(", ")}`);
  }
  const c = b.codex;
  lines.push(`  L8 review: ${b.l8_enabled ? "enabled" : "not enabled"}; ` +
    (c ? `verdict ${c.last_verdict || "none"}${c.required === true ? ", required" : ""}${Number.isInteger(c.unresolved_findings) ? `, ${c.unresolved_findings} unresolved` : ""}` : "no codex block"));
  lines.push(`  Evidence packet: ${b.packet.exists ? b.packet.path : "none yet"}`);
  lines.push(`  Delivery: ${b.delivery.result}${b.delivery.reasons.length ? ` — ${b.delivery.reasons.join("; ")}` : ""}`);
  const d = b.disk;
  lines.push(`  Disk: ${d.result}` + (d.free_bytes === null ? (d.reason ? ` — ${d.reason}` : "") : ` — ${disk.formatBytes(d.free_bytes)} free, ${d.min_free_gb} GB required`));
  lines.push("");
  lines.push(`Next step: ${b.next_step.step === "none" || b.next_step.step === "stop" ? "" : `Step ${b.next_step.step} — `}${b.next_step.title}`);
  lines.push(`  Why: ${b.next_step.reason}`);
  for (const a of b.next_step.actions) lines.push(`  - ${a}`);
  return lines;
}

module.exports = { resumeBrief, renderBrief, RESUMABLE_STATES };
