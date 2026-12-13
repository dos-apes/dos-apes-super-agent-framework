"use strict";
//
// disk.js — free disk space for mission work (M-0021 A1).
//
// A mission worktree is a full checkout plus whatever the project builds in
// it; on a mobile project that is several gigabytes each. This library
// answers one question before a worktree is created: does the volume that
// holds the project have at least `min_free_gb` free?
//
// Exports:
//   checkDisk({ projectRoot, statfs, env })
//       → { result, path, free_bytes, required_bytes, min_free_gb, reason, worktrees }
//         result is "ok" | "low" | "cannot-check". `worktrees` is filled only
//         for "low": [{ path, size_bytes }] for each directory under
//         <projectRoot>/.worktrees/.
//   describe(check)          → lines of text for a person (the same text
//                              check-disk.js and mission-worktree.js print)
//   dirSize(dir)             → bytes on disk under dir (symlinks not followed)
//   formatBytes(n)           → "11.8 GB"
//   mainCheckout(cwd)        → the main checkout of the repository cwd is in
//                              (a linked worktree answers its main checkout),
//                              or null outside git
//
// Rules:
//   - Free space is what an unprivileged process may use: bavail x bsize from
//     fs.statfsSync (Node 18.15 and newer).
//   - Where that function is missing, or it throws, the result is
//     "cannot-check": a caller reports it and carries on. A check that cannot
//     run never blocks work.
//   - The threshold is min_free_gb in .dos-apes/project-config.json, default
//     5. An invalid value throws (lib/project-config.js); it is never read as
//     "no threshold".
//   - DOS_APES_DISK_FREE_BYTES replaces the measurement: a byte count, or
//     "unavailable" for a Node without the function. It exists for tests.
//
// Zero npm dependencies. Reads only; never writes or deletes.
//

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const projectConfig = require("./project-config.js");

const GB = 1024 * 1024 * 1024;
const WORKTREES_DIR = ".worktrees";

function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return "unknown";
  const units = ["bytes", "KB", "MB", "GB", "TB"];
  let value = n;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return i === 0 ? `${value} bytes` : `${value.toFixed(1)} ${units[i]}`;
}

// Bytes under `dir`. Symbolic links are counted as links, never followed, so
// a link out of the tree is not walked. Unreadable entries count as 0.
function dirSize(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch (_) {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory() && !entry.isSymbolicLink()) {
        stack.push(full);
        continue;
      }
      try {
        total += fs.lstatSync(full).size;
      } catch (_) { /* gone or unreadable */ }
    }
  }
  return total;
}

function worktreeSizes(projectRoot) {
  const base = path.join(projectRoot, WORKTREES_DIR);
  let entries;
  try {
    entries = fs.readdirSync(base, { withFileTypes: true });
  } catch (_) {
    return [];
  }
  return entries
    .filter((e) => e.isDirectory() && !e.isSymbolicLink())
    .map((e) => ({ path: `${WORKTREES_DIR}/${e.name}`, size_bytes: dirSize(path.join(base, e.name)) }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// { bytes } or { unavailable: "<why>" }.
function freeBytes(dir, { statfs, env }) {
  const override = env.DOS_APES_DISK_FREE_BYTES;
  if (override !== undefined && override !== "") {
    if (override === "unavailable") return { unavailable: "this Node has no fs.statfsSync" };
    if (/^\d+$/.test(override)) return { bytes: Number(override) };
    return { unavailable: `DOS_APES_DISK_FREE_BYTES is not a byte count: ${JSON.stringify(override)}` };
  }
  if (typeof statfs !== "function") return { unavailable: "this Node has no fs.statfsSync (it needs 18.15 or newer)" };
  try {
    const s = statfs(dir);
    const bytes = Number(s.bavail) * Number(s.bsize);
    if (!Number.isFinite(bytes) || bytes < 0) return { unavailable: "fs.statfsSync returned no usable figure" };
    return { bytes };
  } catch (err) {
    return { unavailable: `fs.statfsSync failed: ${(err && err.message) || err}` };
  }
}

function checkDisk({ projectRoot, statfs = fs.statfsSync, env = process.env } = {}) {
  if (typeof projectRoot !== "string" || projectRoot === "") {
    throw new Error("checkDisk: projectRoot is required");
  }
  const minFreeGb = projectConfig.getMinFreeGb(projectRoot); // throws on an invalid value
  const required = Math.round(minFreeGb * GB);
  const out = {
    result: "ok",
    path: projectRoot,
    free_bytes: null,
    required_bytes: required,
    min_free_gb: minFreeGb,
    reason: "",
    worktrees: [],
  };
  const free = freeBytes(projectRoot, { statfs, env });
  if (free.unavailable) {
    out.result = "cannot-check";
    out.reason = free.unavailable;
    return out;
  }
  out.free_bytes = free.bytes;
  if (free.bytes < required) {
    out.result = "low";
    out.worktrees = worktreeSizes(projectRoot);
  }
  return out;
}

function describe(check) {
  const threshold = `${check.min_free_gb} GB required (min_free_gb in ${projectConfig.PROJECT_CONFIG_REL_PATH}, default ${projectConfig.DEFAULT_MIN_FREE_GB})`;
  if (check.result === "cannot-check") {
    return [`cannot check free disk space on the volume that holds ${check.path}: ${check.reason}. ${threshold}; nothing was measured`];
  }
  const free = `${formatBytes(check.free_bytes)} free`;
  if (check.result === "ok") {
    return [`${free} on the volume that holds ${check.path}, ${threshold}`];
  }
  const lines = [`not enough free disk space on the volume that holds ${check.path}: ${free}, ${threshold}`];
  if (check.worktrees.length === 0) {
    lines.push("no mission worktrees on disk");
  } else {
    lines.push("mission worktrees on disk:");
    const width = Math.max(...check.worktrees.map((w) => w.path.length));
    for (const w of check.worktrees) lines.push(`  ${w.path.padEnd(width)}  ${formatBytes(w.size_bytes)}`);
    lines.push("the worktree of a mission that is done or canceled is removed with: node scripts/mission-worktree.js remove <id>");
  }
  return lines;
}

function mainCheckout(cwd) {
  const r = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd, encoding: "utf8", windowsHide: true,
  });
  if (r.error || r.status !== 0) return null;
  const common = String(r.stdout).trim();
  if (common && path.basename(common) === ".git") return path.dirname(common);
  const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8", windowsHide: true });
  return !top.error && top.status === 0 ? String(top.stdout).trim() : null;
}

module.exports = { GB, WORKTREES_DIR, checkDisk, describe, dirSize, worktreeSizes, formatBytes, mainCheckout };
