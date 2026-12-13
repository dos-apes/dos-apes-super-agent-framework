"use strict";
//
// closeout.js — what happens after a mission moves to done (M-0021 A3, A4).
//
// Called by `mission-cli.js move <id> done`, after the move has succeeded.
// Two steps, in this order:
//
//   1. The mission's worktree. It is removed only when ALL of these hold:
//        - the mission records a merge (merge.merged true, with a branch_tip);
//        - the directory is a linked worktree of this repository;
//        - it has no uncommitted and no untracked change (ignored files such
//          as a build cache do not count);
//        - its HEAD is exactly the recorded branch_tip, the commit the merge
//          was verified from.
//      Otherwise it is left alone and the result says why and gives the
//      command that removes it. Removal is `git worktree remove` without
//      --force, so git checks once more. The branch is never deleted.
//   2. The project's cleanup_commands (.dos-apes/project-config.json), run
//      from the project root, in order, whether or not the worktree was
//      removed. Their output goes to `log`. A failing command is recorded
//      and the next one still runs.
//
// Nothing here throws for a failed step: the mission is already done, and a
// closeout problem is a thing to report, not a reason to undo the move.
// The framework ships no cleanup command and deletes nothing outside the
// project by itself.
//
// Exports:
//   closeout({ projectRoot, id, frontmatter, cwd, log })
//       → { worktree: { action, path, reason, command, size_bytes },
//           cleanup: [{ command, ok, exit, error }], cleanup_error }
//     action is "removed" | "kept" | "absent".
//   worktreeStep(...)  cleanupStep(...)   the two steps on their own
//
// Zero npm dependencies.
//

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const projectConfig = require("./project-config.js");

const WORKTREE_REL_RE = /^[A-Za-z0-9._/-]+$/;
const CLEANUP_TIMEOUT_MS = 15 * 60 * 1000;

function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
  return {
    ok: !r.error && r.status === 0,
    stdout: r.stdout || "",
    stderr: (r.stderr || (r.error ? String(r.error.message) : "")).trim(),
  };
}

const same = (a, b) => {
  const norm = (p) => {
    let real = p;
    try { real = fs.realpathSync(p); } catch (_) { /* compare as given */ }
    real = path.resolve(real);
    return process.platform === "win32" ? real.toLowerCase() : real;
  };
  return norm(a) === norm(b);
};

function isInside(child, parent) {
  const rel = path.relative(fs.realpathSync(parent), fs.realpathSync(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function worktreeStep({ projectRoot, id, frontmatter, cwd = process.cwd() }) {
  const workspace = frontmatter && typeof frontmatter.workspace === "object" && frontmatter.workspace
    ? frontmatter.workspace : {};
  const rel = typeof workspace.worktree === "string" && workspace.worktree ? workspace.worktree : `.worktrees/${id}`;
  const command = `node scripts/mission-worktree.js remove ${id}`;
  const kept = (reason) => ({ action: "kept", path: rel, reason, command });

  if (path.isAbsolute(rel) || !WORKTREE_REL_RE.test(rel) || rel.split("/").includes("..")) {
    return kept(`the mission's workspace.worktree (${JSON.stringify(rel)}) is not a plain relative path`);
  }
  const abs = path.resolve(projectRoot, rel);
  if (!fs.existsSync(abs)) return { action: "absent", path: rel, reason: "no worktree on disk", command: null };
  if (same(abs, projectRoot) || !isInside(abs, projectRoot)) {
    return kept("the path is not a directory inside the project");
  }

  const merge = frontmatter && frontmatter.merge;
  if (!merge || typeof merge !== "object" || merge.merged !== true ||
      typeof merge.branch_tip !== "string" || !/^[0-9a-f]{40,64}$/.test(merge.branch_tip)) {
    return kept("the mission has no merge record that names a branch tip, so nothing shows its work is on the integration branch");
  }

  // A linked worktree of this repository, as git lists it.
  const list = git(projectRoot, ["worktree", "list", "--porcelain"]);
  if (!list.ok) return kept(`git worktree list failed: ${list.stderr}`);
  const registered = list.stdout.split(/\r?\n/)
    .filter((l) => l.startsWith("worktree "))
    .map((l) => l.slice("worktree ".length))
    .some((p) => same(p, abs));
  if (!registered) return kept("the directory is not a worktree of this repository");

  let inside = false;
  try { inside = isInside(cwd, abs); } catch (_) { inside = false; }
  if (inside) return kept("this command is running inside it");

  const status = git(abs, ["status", "--porcelain"]);
  if (!status.ok) return kept(`its status could not be read: ${status.stderr}`);
  const changed = status.stdout.split(/\r?\n/).filter(Boolean);
  if (changed.length > 0) {
    return kept(`it has uncommitted or untracked changes (${changed.length} path${changed.length === 1 ? "" : "s"})`);
  }

  const head = git(abs, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  const headSha = head.ok ? head.stdout.trim() : "";
  if (headSha !== merge.branch_tip) {
    return kept(
      `its HEAD (${headSha ? headSha.slice(0, 12) : "unreadable"}) is not the recorded branch tip ` +
        `(${merge.branch_tip.slice(0, 12)}), so it may hold work the merge does not`,
    );
  }

  const removed = git(projectRoot, ["worktree", "remove", abs]);
  if (!removed.ok) return kept(`git worktree remove refused: ${removed.stderr.split(/\r?\n/)[0]}`);
  return { action: "removed", path: rel, reason: "merge recorded, clean, HEAD is the recorded branch tip", command: null };
}

function cleanupStep({ projectRoot, log = () => {} }) {
  let commands;
  try {
    commands = projectConfig.getCleanupCommands(projectRoot);
  } catch (err) {
    log(`closeout: ${err.message} — no cleanup command was run`);
    return { cleanup: [], cleanup_error: err.message };
  }
  const results = [];
  for (const command of commands) {
    log(`closeout: running cleanup command: ${command}`);
    const r = spawnSync(command, {
      cwd: projectRoot, shell: true, encoding: "utf8", windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"], timeout: CLEANUP_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024,
    });
    const output = `${r.stdout || ""}${r.stderr || ""}`.replace(/\s+$/, "");
    if (output) log(output);
    const ok = !r.error && r.status === 0;
    const entry = { command, ok, exit: r.error ? null : r.status };
    if (r.error) entry.error = String(r.error.message);
    if (!ok) {
      log(`closeout: cleanup command failed (${r.error ? entry.error : `exit ${r.status}`}): ${command} — continuing`);
    }
    results.push(entry);
  }
  return { cleanup: results };
}

function closeout({ projectRoot, id, frontmatter, cwd = process.cwd(), log = () => {} }) {
  let worktree;
  try {
    worktree = worktreeStep({ projectRoot, id, frontmatter, cwd });
  } catch (err) {
    worktree = {
      action: "kept", path: `.worktrees/${id}`,
      reason: `the worktree check failed: ${(err && err.message) || err}`,
      command: `node scripts/mission-worktree.js remove ${id}`,
    };
  }
  if (worktree.action === "removed") {
    log(`closeout: removed worktree ${worktree.path} (${worktree.reason})`);
  } else if (worktree.action === "kept") {
    log(`closeout: worktree ${worktree.path} was left in place: ${worktree.reason}.`);
    log(`closeout: when it is no longer needed, remove it with: ${worktree.command}`);
  }
  const cleaned = cleanupStep({ projectRoot, log });
  return { worktree, ...cleaned };
}

module.exports = { closeout, worktreeStep, cleanupStep };
