"use strict";
//
// review-target.js — one resolver for "which mission file, which head" when a
// review or a verification log is run from the main checkout or from a
// mission worktree (M-0014 Part B). Used by codex-review.js,
// codex-review-loop.js and log-verification.js so the three cannot disagree.
//
// Two roots matter:
//   project root    the main checkout (parent of the shared .git directory)
//   invoking root   the checkout the command was started from — a mission
//                   worktree's root, or the project root itself
//
// Exports:
//   findProjectRoot(cwd)                 → absolute path
//   findInvokingRoot(cwd, projectRoot)   → absolute path
//   samePath(a, b)                       → boolean
//   findMission({ id, invokingRoot, projectRoot, warn })
//        → { mission, mission_source }
//   checkDeclaredWorktree(rel, projectRoot)
//        → { ok: true, abs } | { ok: false, reason }
//   resolveReviewHead({ mission, invokingRoot, projectRoot, warn })
//        → { head, head_source, cwd, rev }
//   readHeadSha(headInfo)                → sha | null
//   resolveReviewTarget({ missionId, invokingRoot, projectRoot, warn })
//        → { mission, mission_source, head, head_source, cwd, rev,
//            head_sha, head_ref, required_flag, merged_as,
//            root_workspace_missing }
//   fixCheckoutMismatch({ fixTarget, target })
//        → null | { found, expected }
//   resolveFixCwd({ missionId, invokingRoot, projectRoot, warn })
//        → { cwd, fix_cwd_source }
//   preferInvoking(relPath, invokingRoot, projectRoot)  → absolute path
//   trackerFor(mission)                  → MissionTracker on the copy's tree
//   verificationLogPath(mission)         → absolute path
//   buildVerificationRecord({ level, outcome, summary, details, durationMs,
//                             source, extra })
//   VERIFICATION_SOURCES, entrySource(entry)  → runner | script | manual | legacy
//   appendVerificationRecord(mission, record)           → path written
//   resolveActiveMission({ invokingRoot, projectRoot, warn })
//        → { id, active_source, mission, mission_source }
//   reviewScope(missionId)               → "M-NNNN" | "adhoc"
//   LEVEL_NAMES, PLANNING_DIR
//
// B1  Mission lookup: the invoking root's planning directory first, then the
//     project root's. mission_source: "invoking-worktree" | "project-root" |
//     "none". A mission that exists only on its branch is found when the
//     command runs from that branch's worktree.
// B2  Review head, in order (head_source in brackets):
//       - no mission: the invoking checkout's HEAD [invoking-checkout]
//       - the mission's workspace.branch resolves  [workspace-branch]
//       - the declared worktree is a worktree root [declared-worktree]
//       - the project root's HEAD                  [project-root]
//     When the mission was found in a worktree and the project root has a
//     copy too, the root's workspace block decides the head, and
//     codex.required holds if either copy declares it. A merge block never
//     changes the head or the base; merged_as reports a recorded merge so the
//     runner can refuse to review it.
// B3  The declared worktree path must be relative, inside the project root,
//     without a ".." segment, matching ^[A-Za-z0-9._/-]+$, and be the ROOT of
//     a git worktree of this repository. Anything else degrades to the
//     project root with a warning. A plain directory is not a worktree.
// B5  A mission record carries `missions_root`: every write for that mission
//     (codex block, workpad, verification log) goes to the copy that was
//     found, never to another checkout's.
//
// Zero npm dependencies.
//

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const { MissionTracker } = require("./mission-tracker.js");
const parser = require("./mission-parser.js");

const PLANNING_DIR = ".planning";
const SAFE_PATH_RE = /^[A-Za-z0-9._/-]+$/;
const MISSION_STATES = ["todo", "doing", "review", "done", "canceled"];

const LEVEL_NAMES = Object.freeze({
  "L0": "Build",
  "L0.5": "Auto Code Review",
  "L1": "Static Analysis",
  "L1.5": "Documentation Drift",
  "L2": "Unit Tests",
  "L2.5": "Coverage Gate",
  "L3": "Integration Tests",
  "L4": "UI Integration",
  "L5": "Security Scan",
  "L6": "E2E / Browser",
  "L7": "Visual Regression",
  "L8": "Adversarial Review",
});

// ─── git + path helpers ─────────────────────────────────────────────────────

function git(cwd, args) {
  const res = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    ok: !res.error && res.status === 0,
    stdout: (res.stdout || "").trim(),
    stderr: (res.stderr || "").trim(),
  };
}

function real(p) {
  try {
    return fs.realpathSync.native(p);
  } catch (_) {
    return path.resolve(p);
  }
}

function samePath(a, b) {
  if (!a || !b) return false;
  let x = path.normalize(real(a));
  let y = path.normalize(real(b));
  if (process.platform === "win32") {
    x = x.toLowerCase();
    y = y.toLowerCase();
  }
  return x === y;
}

// The main checkout. From inside a worktree `git rev-parse --git-common-dir`
// points at the main repository's .git directory; its parent is the project
// root. Outside a repository: cwd.
function findProjectRoot(cwd = process.cwd()) {
  const res = git(cwd, ["rev-parse", "--git-common-dir"]);
  if (!res.ok || !res.stdout) return path.resolve(cwd);
  return path.dirname(path.resolve(cwd, res.stdout));
}

// The checkout the command was started from. Falls back to the project root.
function findInvokingRoot(cwd = process.cwd(), projectRoot = findProjectRoot(cwd)) {
  const res = git(cwd, ["rev-parse", "--show-toplevel"]);
  if (!res.ok || !res.stdout) return projectRoot;
  return path.resolve(res.stdout);
}

function commonDir(cwd) {
  const res = git(cwd, ["rev-parse", "--git-common-dir"]);
  if (!res.ok || !res.stdout) return null;
  return path.resolve(cwd, res.stdout);
}

// ─── B1: mission lookup ─────────────────────────────────────────────────────

// Legacy filename shapes: <id>.md and <id>_<slug>.md. The canonical
// <id>-<slug>.md is what MissionTracker.findMissionById returns.
function findLegacyMissionFile(missionsRoot, id) {
  for (const state of MISSION_STATES) {
    const dir = path.join(missionsRoot, state);
    if (!fs.existsSync(dir)) continue;
    let entries;
    try {
      entries = fs.readdirSync(dir);
    } catch (_) {
      continue;
    }
    const match = entries.find(
      (f) => f.endsWith(".md") && (f === `${id}.md` || f.startsWith(`${id}_`)),
    );
    if (match) return { file: path.join(dir, match), state };
  }
  return null;
}

// One planning tree. Throws on duplicate-mission corruption (the tracker's
// own error); returns null when the mission is not there.
function locateMission(missionsRoot, id) {
  if (!fs.existsSync(missionsRoot)) return null;
  const tracker = new MissionTracker({ root: missionsRoot });
  const hit = tracker.findMissionById(id);
  if (hit) {
    return {
      id,
      state: hit.state,
      path: hit.path,
      frontmatter: hit.frontmatter,
      body: hit.body,
      missions_root: missionsRoot,
      legacy: false,
    };
  }
  const legacy = findLegacyMissionFile(missionsRoot, id);
  if (!legacy) return null;
  const parsed = parser.parseFrontmatter(fs.readFileSync(legacy.file, "utf8"));
  return {
    id,
    state: legacy.state,
    path: legacy.file,
    frontmatter: parsed.frontmatter || null,
    body: parsed.body,
    missions_root: missionsRoot,
    legacy: true,
  };
}

function findMission({ id, invokingRoot, projectRoot, warn = () => {} }) {
  const none = { mission: null, mission_source: "none" };
  if (!id) return none;

  const candidates = [];
  if (invokingRoot && !samePath(invokingRoot, projectRoot)) {
    candidates.push({ root: invokingRoot, source: "invoking-worktree" });
  }
  candidates.push({ root: projectRoot, source: "project-root" });

  for (const c of candidates) {
    const missionsRoot = path.join(c.root, PLANNING_DIR, "missions");
    let mission;
    try {
      mission = locateMission(missionsRoot, id);
    } catch (err) {
      warn(`mission lookup failed for ${id} in ${missionsRoot}: ${err.message}`);
      continue;
    }
    if (mission) return { mission: { ...mission, root: c.root }, mission_source: c.source };
  }
  return none;
}

// ─── B3: the declared worktree ──────────────────────────────────────────────

function checkDeclaredWorktree(rel, projectRoot) {
  const no = (reason) => ({ ok: false, reason });
  if (typeof rel !== "string" || rel === "") return no("is not a non-empty string");
  if (
    path.isAbsolute(rel) ||
    path.win32.isAbsolute(rel) ||
    rel.startsWith("/") ||
    rel.startsWith("\\") ||
    /^[A-Za-z]:/.test(rel)
  ) {
    return no("is not a relative path");
  }
  if (!SAFE_PATH_RE.test(rel)) return no(`does not match ${SAFE_PATH_RE}`);
  if (rel.split("/").some((seg) => seg === "..")) return no("contains a \"..\" segment");

  const rootAbs = path.resolve(projectRoot);
  const abs = path.resolve(rootAbs, rel);
  if (abs === rootAbs || !(abs + path.sep).startsWith(rootAbs + path.sep)) {
    return no("does not resolve to a directory inside the project root");
  }

  let stat;
  try {
    stat = fs.statSync(abs);
  } catch (_) {
    return no("does not exist");
  }
  if (!stat.isDirectory()) return no("is not a directory");

  // A worktree ROOT: git's own top level for that directory is the directory.
  // A plain directory inside the main checkout reports the main checkout.
  const top = git(abs, ["rev-parse", "--show-toplevel"]);
  if (!top.ok || !samePath(top.stdout, abs)) {
    return no("is a plain directory, not the root of a git worktree");
  }
  // …and a worktree of THIS repository, not an unrelated repository that
  // happens to sit at that path.
  const mine = commonDir(rootAbs);
  const theirs = commonDir(abs);
  if (!mine || !theirs || !samePath(mine, theirs)) {
    return no("is the root of a different repository, not a worktree of this one");
  }
  return { ok: true, abs };
}

// ─── B2: the review head ────────────────────────────────────────────────────

// Returns { head, head_source, cwd, rev }:
//   head         what to hand `git diff <base>...<head>` — a branch name or a
//                commit SHA
//   head_source  which rule supplied it
//   cwd, rev     where and what to `git rev-parse` to read the head again
//                later (the loop's progress check, B4)
//
// Order:
//   no mission            the INVOKING checkout's HEAD   "invoking-checkout"
//   workspace.branch      when the ref resolves          "workspace-branch"
//   workspace.worktree    HEAD, when a worktree root     "declared-worktree"
//   otherwise             the project root's HEAD        "project-root"
//
// A `merge` block plays no part: it never changes which head or base is
// reviewed. A mission that records a merge is not reviewable at all — see
// mergedAs().
function resolveReviewHead({ mission, invokingRoot, projectRoot, warn = () => {} }) {
  const fm = (mission && mission.frontmatter) || {};
  const id = mission ? mission.id : null;

  // A review that names no mission is about the checkout it was started in:
  // from a mission worktree that is the worktree's HEAD, not the main
  // checkout's.
  if (!mission) {
    const where = invokingRoot || projectRoot;
    const here = git(where, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
    return {
      head: here.ok && here.stdout ? here.stdout : "HEAD",
      head_source: "invoking-checkout",
      cwd: where,
      rev: "HEAD",
    };
  }

  const workspace = fm.workspace && typeof fm.workspace === "object" ? fm.workspace : {};

  const branch = workspace.branch;
  if (typeof branch === "string" && branch !== "") {
    if (!SAFE_PATH_RE.test(branch) || branch.startsWith("-")) {
      warn(`mission ${id}: workspace.branch ${JSON.stringify(branch)} is not a plain branch name — ignored`);
    } else if (git(projectRoot, ["rev-parse", "--verify", "--quiet", `${branch}^{commit}`]).ok) {
      return { head: branch, head_source: "workspace-branch", cwd: projectRoot, rev: branch };
    }
  }

  if (mission && workspace.worktree !== undefined && workspace.worktree !== null) {
    const check = checkDeclaredWorktree(workspace.worktree, projectRoot);
    if (check.ok) {
      const sha = git(check.abs, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
      if (sha.ok && sha.stdout) {
        return { head: sha.stdout, head_source: "declared-worktree", cwd: check.abs, rev: "HEAD" };
      }
      warn(`mission ${id}: declared worktree ${JSON.stringify(workspace.worktree)} has no commit at HEAD — ` +
        `using the project root's HEAD`);
    } else {
      warn(`mission ${id}: declared worktree ${JSON.stringify(workspace.worktree)} ${check.reason} — ` +
        `using the project root's HEAD`);
    }
  }

  const sha = git(projectRoot, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  return {
    head: sha.ok && sha.stdout ? sha.stdout : "HEAD",
    head_source: "project-root",
    cwd: projectRoot,
    rev: "HEAD",
  };
}

// The branch a checkout has checked out, or null when it is detached.
function attachedBranch(cwd) {
  const res = git(cwd, ["symbolic-ref", "--short", "-q", "HEAD"]);
  return res.ok && res.stdout ? res.stdout : null;
}

// The ref a resolved head names: the branch for a workspace-branch head, else
// the branch its checkout is on, or "HEAD" when that checkout is detached.
function headRef(headInfo) {
  if (headInfo.head_source === "workspace-branch") return headInfo.head;
  return attachedBranch(headInfo.cwd) || "HEAD";
}

// The commit the head points at right now, or null.
function readHeadSha(headInfo) {
  if (!headInfo) return null;
  const res = git(headInfo.cwd, ["rev-parse", "--verify", "--quiet", `${headInfo.rev}^{commit}`]);
  return res.ok && res.stdout ? res.stdout : null;
}

// The project root's copy of a mission that was found in the invoking
// worktree, or null. A mission worktree's copy lives on the branch under
// review, so it must not be the only word on anything that gates the review.
function rootCopyOf({ found, projectRoot }) {
  if (!found || !found.mission || found.mission_source !== "invoking-worktree") return null;
  return findMission({ id: found.mission.id, invokingRoot: projectRoot, projectRoot }).mission;
}

function isRequiredFlag(flag) {
  return flag !== undefined && flag !== null && flag !== false;
}

// codex.required, most restrictive copy wins: the copy that was found, or the
// project root's when that one requires the review and the found one does not.
function strictestRequiredFlag(mission, rootCopy) {
  const own = mission && mission.frontmatter && mission.frontmatter.codex
    ? mission.frontmatter.codex.required : undefined;
  if (isRequiredFlag(own)) return own;
  const root = rootCopy && rootCopy.frontmatter && rootCopy.frontmatter.codex
    ? rootCopy.frontmatter.codex.required : undefined;
  return isRequiredFlag(root) ? root : own;
}

// True when any copy of the mission (the invoking checkout's, the project
// root's) requires the review. Fail closed, as the runner does: anything but
// an absent, null or false flag counts as required.
function requiredInAnyCopy({ id, invokingRoot, projectRoot, warn = () => {} }) {
  const found = findMission({ id, invokingRoot, projectRoot, warn });
  const copies = [found.mission, rootCopyOf({ found, projectRoot })];
  return copies.some((m) => m && m.frontmatter && m.frontmatter.codex
    && isRequiredFlag(m.frontmatter.codex.required));
}

// The mission record that decides WHAT is reviewed. When the mission was
// found in a worktree and the project root has a copy too, the root's
// `workspace` block decides: the branch's own copy cannot point the review
// elsewhere.
function missionForHead(mission, rootCopy, warn = () => {}) {
  if (!mission || !rootCopy) return mission;
  const own = mission.frontmatter || {};
  const root = rootCopy.frontmatter || {};
  const frontmatter = { ...own };

  const rootWs = root.workspace;
  if (rootWs && typeof rootWs === "object" && !Array.isArray(rootWs)) {
    if (JSON.stringify(own.workspace || null) !== JSON.stringify(rootWs)) {
      warn(`mission ${mission.id}: the invoking worktree's workspace declaration differs from the ` +
        `main checkout's — using the main checkout's`);
    }
    frontmatter.workspace = rootWs;
  }

  return { ...mission, frontmatter };
}

// The commit a mission says it was merged as, or null. Any copy saying
// merged: true counts — the one that was found, or the project root's.
// Review precedes merge: such a mission is not reviewable.
function mergedAs(mission, rootCopy) {
  for (const copy of [mission, rootCopy]) {
    const merge = copy && copy.frontmatter ? copy.frontmatter.merge : null;
    if (merge && typeof merge === "object" && !Array.isArray(merge) && merge.merged === true) {
      return typeof merge.commit === "string" && merge.commit ? merge.commit : "(no commit recorded)";
    }
  }
  return null;
}

// Where the loop's fix step runs (F6): the mission's declared worktree when
// that path is the root of a worktree of this repository — the fix belongs
// on the mission branch — else the checkout the loop was started in. Either
// way it is the checkout whose HEAD is under review, and never the main
// checkout unless that is the one.
// Returns { cwd, fix_cwd_source: "mission-worktree" | "invoking-checkout" }.
function resolveFixCwd({ missionId, invokingRoot, projectRoot, warn = () => {} }) {
  const fallback = { cwd: invokingRoot || projectRoot, fix_cwd_source: "invoking-checkout" };
  if (!missionId) return fallback;
  const found = findMission({ id: missionId, invokingRoot, projectRoot, warn });
  if (!found.mission) return fallback;
  const mission = missionForHead(found.mission, rootCopyOf({ found, projectRoot }));
  const workspace = mission.frontmatter && mission.frontmatter.workspace;
  if (!workspace || typeof workspace !== "object" || Array.isArray(workspace)) return fallback;
  if (workspace.worktree === undefined || workspace.worktree === null) return fallback;
  const check = checkDeclaredWorktree(workspace.worktree, projectRoot);
  if (!check.ok) return fallback;
  return { cwd: check.abs, fix_cwd_source: "mission-worktree" };
}

// Before the fixer runs in a mission worktree: is that worktree checked out
// on the reviewed branch? Returns null when it is (or when the question does
// not arise: the fixer is not in a mission worktree, or the head is that
// worktree's own HEAD), else { found, expected } — found is null when the
// worktree is detached.
function fixCheckoutMismatch({ fixTarget, target }) {
  if (!fixTarget || fixTarget.fix_cwd_source !== "mission-worktree") return null;
  if (!target || target.head_source !== "workspace-branch") return null;
  const found = attachedBranch(fixTarget.cwd);
  return found === target.head ? null : { found, expected: target.head };
}

function resolveReviewTarget({ missionId, invokingRoot, projectRoot, warn = () => {} }) {
  const found = findMission({ id: missionId, invokingRoot, projectRoot, warn });
  const rootCopy = rootCopyOf({ found, projectRoot });

  const headMission = missionForHead(found.mission, rootCopy, warn);
  const head = resolveReviewHead({ mission: headMission, invokingRoot, projectRoot, warn });
  const rootWs = rootCopy && rootCopy.frontmatter ? rootCopy.frontmatter.workspace : null;
  return {
    ...found,
    ...head,
    head_sha: readHeadSha(head),
    head_ref: headRef(head),
    required_flag: strictestRequiredFlag(found.mission, rootCopy),
    merged_as: mergedAs(found.mission, rootCopy),
    // The main checkout has its own copy of the mission and that copy
    // declares no workspace: the head above then rests on the branch's own
    // declaration. A required review refuses on this (T1).
    root_workspace_missing: Boolean(rootCopy) && !(rootWs && typeof rootWs === "object" && !Array.isArray(rootWs)),
  };
}

// ─── B6: working-tree files ─────────────────────────────────────────────────

// A working-tree file is read from the invoking checkout when it has one,
// else from the project root (an untracked or ignored file exists only in the
// checkout where it was written).
function preferInvoking(relPath, invokingRoot, projectRoot) {
  if (invokingRoot && !samePath(invokingRoot, projectRoot)) {
    const here = path.join(invokingRoot, relPath);
    if (fs.existsSync(here)) return here;
  }
  return path.join(projectRoot, relPath);
}

// ─── B5: writes go to the copy that was found ───────────────────────────────

function trackerFor(mission) {
  return new MissionTracker({ root: mission.missions_root });
}

function verificationLogPath(mission) {
  return path.join(mission.missions_root, mission.state, mission.id, "verification.jsonl");
}

// Who wrote a verification entry (M-0019 A3):
//   runner  verify-run.js ran the check and derived the outcome from its
//           exit code
//   script  codex-review.js recording the L8 review it ran. The label is not
//           evidence: evidence-packet.js checks the entry against the review
//           file
//   manual  log-verification.js: the caller's claim. That includes a check
//           script (check-*.sh) run outside the runner
// An entry with no source field predates the field and is read as "legacy".
const VERIFICATION_SOURCES = Object.freeze(["runner", "script", "manual"]);

// The source of an entry as read back from a log.
function entrySource(entry) {
  const s = entry && entry.source;
  return VERIFICATION_SOURCES.includes(s) ? s : "legacy";
}

// `extra` holds the runner's own fields (check, command, exit_code, ...).
// It cannot replace a base field.
function buildVerificationRecord({ level, outcome, summary, details, durationMs, source, extra } = {}) {
  const record = {
    timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    level,
    level_name: LEVEL_NAMES[level],
    outcome,
    duration_ms: Number.isFinite(durationMs) ? durationMs : null,
    details: details || {},
    summary,
  };
  if (VERIFICATION_SOURCES.includes(source)) record.source = source;
  if (extra && typeof extra === "object") {
    for (const key of Object.keys(extra)) {
      if (!Object.prototype.hasOwnProperty.call(record, key)) record[key] = extra[key];
    }
  }
  return record;
}

// Appends one JSONL record to the mission's own companion directory. Throws
// when the directory or the file cannot be written.
function appendVerificationRecord(mission, record) {
  const file = verificationLogPath(mission);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(record) + "\n");
  return file;
}

// The directory a mission's L8 reviews are kept under, inside
// .dos-apes/codex-reviews/: the mission id, or "adhoc" for a review that
// names no mission (M-0019 B). Anything that is not exactly M-NNNN is adhoc,
// so the value is always one safe path segment.
function reviewScope(missionId) {
  return typeof missionId === "string" && /^M-\d{4}$/.test(missionId) ? missionId : "adhoc";
}

function readActiveMissionId(root) {
  let text;
  try {
    text = fs.readFileSync(path.join(root, PLANNING_DIR, "active-mission"), "utf8");
  } catch (_) {
    return null;
  }
  const id = text.trim().split(/\s+/)[0] || "";
  return /^M-\d{4}$/.test(id) ? id : null;
}

// The active mission for a command started in `invokingRoot`: that checkout's
// own .planning/active-mission first, then the project root's. The mission
// file is then looked up in the same order (B1).
function resolveActiveMission({ invokingRoot, projectRoot, warn = () => {} }) {
  let id = null;
  let active_source = "none";
  if (invokingRoot && !samePath(invokingRoot, projectRoot)) {
    id = readActiveMissionId(invokingRoot);
    if (id) active_source = "invoking-worktree";
  }
  if (!id) {
    id = readActiveMissionId(projectRoot);
    if (id) active_source = "project-root";
  }
  if (!id) return { id: null, active_source, mission: null, mission_source: "none" };
  return { id, active_source, ...findMission({ id, invokingRoot, projectRoot, warn }) };
}

module.exports = {
  PLANNING_DIR,
  LEVEL_NAMES,
  findProjectRoot,
  findInvokingRoot,
  samePath,
  findMission,
  checkDeclaredWorktree,
  resolveReviewHead,
  readHeadSha,
  resolveReviewTarget,
  resolveFixCwd,
  fixCheckoutMismatch,
  rootCopyOf,
  strictestRequiredFlag,
  requiredInAnyCopy,
  isRequiredFlag,
  preferInvoking,
  trackerFor,
  verificationLogPath,
  VERIFICATION_SOURCES,
  entrySource,
  buildVerificationRecord,
  appendVerificationRecord,
  resolveActiveMission,
  reviewScope,
};
