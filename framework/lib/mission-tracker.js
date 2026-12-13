"use strict";
//
// mission-tracker.js — central API for mission file operations.
// Backed by mission-parser.js (frontmatter / body) and mission-schema.js
// (validation, FSM, schema versioning).
//
// =============================================================================
// API SURFACE — canonical reference for callsites
// =============================================================================
//
//   const t = new MissionTracker({ root: '.planning/missions' });
//
//   // Identity
//   t.generateNextId()                          → 'M-NNNN'  (one more than the highest number in this
//                                                 checkout, on every local and remote-tracking branch
//                                                 and in every linked worktree, read through git)
//   t.nextIdInfo()                              → { id, complete, note }  (complete is false when only
//                                                 this checkout could be read)
//   t.findDuplicateNumbers()                    → [{ number, files }]  ([] when every number is used once)
//   t.validateNumbers()                         → { valid, missions, duplicates, id_mismatches }
//   t.isValidId(id)                             → boolean
//   t.findMissionById(id)                       → { state, path, frontmatter, body } | null
//   t.findMissionByIdInState(id, state)         → same shape, scoped to one state
//
//   // Listing
//   t.listMissionsByState(state)                → [{ id, title, frontmatter, path }]
//   t.listAllMissions()                         → { todo, doing, review, done, canceled } each an array
//
//   // State transitions
//   t.canTransition(id, targetState)            → { allowed: bool, reason: string }
//   t.moveMissionState(id, targetState)         → newPath
//   t.validateStateTransition(curr, target)     → throws on invalid (pure function on state names)
//
//   // Mutations
//   t.readMission(id)                           → { frontmatter, body, path, state }   (throws if missing)
//   t.writeMission(id, { frontmatter, body })   → newPath
//   t.updateFrontmatter(id, partial)            → newPath  (shallow merge; bumps `updated`; never `merge`)
//   t.appendWorkpadEntry(id, note)              → newPath  (timestamped append; bumps `updated`)
//
//   // Codex (L8) state block — see mission-schema.js for field semantics.
//   t.getCodexState(id)                         → object | null
//   t.setCodexState(id, partial)                → newPath  (shallow merge into block; creates if absent)
//   t.clearCodexState(id)                       → newPath  (removes the block entirely)
//   t.setHumanAdjudication(id, adj)             → newPath  (additive; never touches reviewer fields)
//
//   // Merge provenance — the only writers of the `merge` block (M-0014 C).
//   t.recordMerge(id, { commit })               → { path, merge }  (verified against git by content; throws on refusal)
//   t.recordNoMerge(id, reason)                 → { path, merge }  (closed without a merge; reason required)
//
//   // Dependencies
//   t.getDependencies(id)                       → [mission IDs]
//   t.resolveUnmetDependencies(id)              → [mission IDs not in done/]
//   t.detectCycles(id, options)                 → [[cycle path], ...]  ([] if none)
//
//   // Active mission (.planning/active-mission, sibling of root)
//   t.getActiveMission()                        → 'M-NNNN' | null
//   t.setActiveMission(id)                      → path written
//   t.clearActiveMission()                      → void
//
//   // Verification log
//   t.getVerificationLogPath(id)                → path to <state>/<id>/verification.jsonl
//
//   // Authoring
//   t.createMission(options)                    → { id, file }
//
// =============================================================================
// PRINCIPLES
// =============================================================================
//
//   - All filesystem operations are synchronous. The framework's hook scripts
//     run synchronously and the tracker must compose with them.
//   - Every write validates via mission-schema.validateFrontmatter before
//     touching disk. Invalid writes throw with a clear error.
//   - `id` is immutable once a mission exists. updateFrontmatter rejects
//     attempts to change it.
//   - `review → done` needs a valid `merge` block (and the codex gate, when
//     the mission requires L8). The block is written only by recordMerge /
//     recordNoMerge; updateFrontmatter and writeMission refuse to add, change
//     or remove it. recordMerge reads git (rev-parse, merge-base, merge-tree)
//     and the main checkout's .dos-apes/project-config.json; it writes nothing
//     but the mission file.
//   - moveMissionState uses `git mv` when inside a git repo, falls back to
//     fs.renameSync otherwise. The companion per-mission directory
//     (`<root>/<state>/<id>/`) is moved alongside the .md file when present so
//     verification logs follow the mission. The frontmatter `state` and
//     `updated` fields are bumped to match the new directory in the same call,
//     and a git-moved mission file is re-staged after that rewrite so the
//     index never pairs the new path with the old state.
//   - The library mutates the working tree but never creates commits, branches,
//     tags, or worktrees. Commit boundaries are the caller's decision.
//   - One number, one mission (M-0021 C). When two mission files under the
//     root share a number, in one state directory or in two, every lookup,
//     listing, mutation and ID allocation throws an error with code
//     "DUPLICATE_MISSION_NUMBER" that names both files. findDuplicateNumbers
//     and validateNumbers report the same thing without throwing.
//   - Zero npm dependencies. Pure Node built-ins.
//

const fs = require("fs");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

const parser = require("./mission-parser.js");
const schema = require("./mission-schema.js");
const projectConfig = require("./project-config.js");
const reviewPolicy = require("./review-policy.js");

const STATES = schema.STATES;
const MISSION_ID_REGEX = /^M-\d{4}$/;
// A mission file, in any shape the framework has written: M-NNNN-<slug>.md,
// and the legacy M-NNNN.md and M-NNNN_<slug>.md.
const MISSION_FILE_REGEX = /^M-(\d{4})(?:[-_].*)?\.md$/;
// Any entry that claims a number: a mission file or its companion directory.
const NUMBERED_ENTRY_REGEX = /^M-(\d{4})(?:[-_.].*)?$/;
const GIT_TIMEOUT_MS = 30000;

// ─── State machine ──────────────────────────────────────────────────────────
//
// Allowed transitions. Source: framework/skills/missions.md "State machine".
//   todo     → doing | canceled
//   doing    → review | canceled
//   review   → done | doing | canceled
//   done     → (terminal)
//   canceled → (terminal)

const TRANSITIONS = Object.freeze({
  todo: Object.freeze(["doing", "canceled"]),
  doing: Object.freeze(["review", "canceled"]),
  review: Object.freeze(["done", "doing", "canceled"]),
  done: Object.freeze([]),
  canceled: Object.freeze([]),
});

// ─── Internal helpers ───────────────────────────────────────────────────────

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function formatTimestamp(d) {
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mi = String(d.getUTCMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
}

function buildSlug(title) {
  return String(title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}

const SAFE_REF_REGEX = /^[A-Za-z0-9._/-]+$/;

// JSON with object keys sorted, so two blocks compare by content.
function stableJson(value) {
  if (value === undefined || value === null) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(",")}}`;
}

function findGitRoot(startDir) {
  let dir = path.resolve(startDir);
  while (true) {
    if (fs.existsSync(path.join(dir, ".git"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// ─── MissionTracker ─────────────────────────────────────────────────────────

class MissionTracker {
  constructor({ root = ".planning/missions" } = {}) {
    if (typeof root !== "string" || !root) {
      throw new Error("MissionTracker: `root` must be a non-empty string");
    }
    this.root = root;
    // Cache: undefined = not checked, null = no git repo, string = git root path.
    this._gitRootCache = undefined;
  }

  // ── Identity ───────────────────────────────────────────────────────────

  generateNextId() {
    const info = this.nextIdInfo();
    this.lastIdInfo = info;
    if (!info.complete && !this._idNoteShown) {
      this._idNoteShown = true;
      process.stderr.write(`mission-tracker: ${info.note}\n`);
    }
    return info.id;
  }

  // The next free number, and whether every place a number can be in use was
  // read (M-0021 C2). Places: this checkout's files; every local branch and
  // every remote-tracking branch (git ls-tree); the files on disk in every
  // linked worktree, committed or not. Without git, or when a git call
  // fails, only this checkout is read and `note` says so.
  nextIdInfo() {
    this._assertUniqueNumbers();
    let max = 0;
    for (const number of this._scanNumbers(NUMBERED_ENTRY_REGEX).keys()) {
      max = Math.max(max, parseInt(number.slice(2), 10));
    }
    const elsewhere = this._numbersElsewhere();
    if (elsewhere.ok) max = Math.max(max, elsewhere.max);
    return {
      id: "M-" + String(max + 1).padStart(4, "0"),
      complete: elsewhere.ok,
      note: elsewhere.ok
        ? ""
        : `${elsewhere.why}: only this checkout was read for the next mission number. A number in use on ` +
          "another branch or in another worktree may be handed out again; check with `mission-cli.js validate` after merging",
    };
  }

  // The highest mission number on any branch and in any linked worktree.
  // → { ok: true, max } | { ok: false, why }
  _numbersElsewhere() {
    // The nearest directory that exists: a fresh project has no missions root yet.
    let dir = path.resolve(this.root);
    const tail = [];
    while (!fs.existsSync(dir)) {
      const parent = path.dirname(dir);
      if (parent === dir) return { ok: false, why: "the missions root has no existing parent directory" };
      tail.unshift(path.basename(dir));
      dir = parent;
    }
    const run = (cwd, args) => {
      const r = spawnSync("git", args, {
        cwd, encoding: "utf8", windowsHide: true, timeout: GIT_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024,
      });
      if (r.error) return { ok: false, spawn: true, stdout: "" };
      return { ok: r.status === 0, spawn: false, stdout: r.stdout || "" };
    };
    const top = run(dir, ["rev-parse", "--show-toplevel"]);
    if (top.spawn) return { ok: false, why: "git could not be run" };
    if (!top.ok || !top.stdout.trim()) return { ok: false, why: "not inside a git repository" };

    // Where the missions root is inside the repository, as git says it
    // (--show-prefix). Comparing two absolute paths instead goes wrong when
    // they name one directory two ways: a Windows 8.3 short name
    // (C:\Users\RUNNER~1\...), a symlinked temp directory, a different case.
    // Every later git call runs from the top of the checkout: ls-tree reads
    // paths relative to its working directory.
    const topReal = top.stdout.trim();
    const prefix = run(dir, ["rev-parse", "--show-prefix"]);
    if (!prefix.ok) return { ok: false, why: "the missions root could not be placed inside the repository" };
    const rel = [...prefix.stdout.trim().split("/"), ...tail].filter(Boolean).join("/");
    if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
      return { ok: false, why: "the missions root is not inside the repository" };
    }

    let max = 0;
    const take = (name) => {
      const m = NUMBERED_ENTRY_REGEX.exec(name);
      if (m) max = Math.max(max, parseInt(m[1], 10));
    };

    // Every local and remote-tracking branch.
    const refs = run(topReal, ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes"]);
    if (!refs.ok) return { ok: false, why: "git for-each-ref failed" };
    for (const ref of refs.stdout.split(/\r?\n/).filter(Boolean)) {
      const tree = run(topReal, ["ls-tree", "-r", "-z", "--name-only", "--end-of-options", ref, "--", `${rel}/`]);
      if (!tree.ok) return { ok: false, why: `git ls-tree failed for ${ref}` };
      for (const file of tree.stdout.split("\0")) {
        if (!file.startsWith(`${rel}/`)) continue;
        const [state, entry] = file.slice(rel.length + 1).split("/");
        if (STATES.includes(state) && entry) take(entry);
      }
    }

    // Every linked worktree's files on disk, committed or not.
    const list = run(topReal, ["worktree", "list", "--porcelain"]);
    if (!list.ok) return { ok: false, why: "git worktree list failed" };
    for (const line of list.stdout.split(/\r?\n/)) {
      if (!line.startsWith("worktree ")) continue;
      const wt = line.slice("worktree ".length);
      for (const state of STATES) {
        let entries;
        try {
          entries = fs.readdirSync(path.join(wt, ...rel.split("/"), state));
        } catch (_) {
          continue; // that worktree has no such directory
        }
        for (const entry of entries) take(entry);
      }
    }
    return { ok: true, max };
  }

  // Map<"M-NNNN", ["<state>/<entry>", ...]> for the entries under the root
  // that match `pattern` (its first group is the four digits).
  _scanNumbers(pattern) {
    const found = new Map();
    for (const state of STATES) {
      let entries;
      try {
        entries = fs.readdirSync(path.join(this.root, state));
      } catch (_) {
        continue;
      }
      for (const entry of entries.sort()) {
        const m = pattern.exec(entry);
        if (!m) continue;
        const number = `M-${m[1]}`;
        if (!found.has(number)) found.set(number, []);
        found.get(number).push(`${state}/${entry}`);
      }
    }
    return found;
  }

  // Numbers carried by more than one mission file, in any state directories.
  // → [{ number, files }] sorted by number; files are relative to the root.
  findDuplicateNumbers() {
    const out = [];
    for (const [number, files] of this._scanNumbers(MISSION_FILE_REGEX)) {
      if (files.length > 1) out.push({ number, files: files.slice().sort() });
    }
    return out.sort((a, b) => (a.number < b.number ? -1 : 1));
  }

  _assertUniqueNumbers() {
    const duplicates = this.findDuplicateNumbers();
    if (duplicates.length === 0) return;
    const describe = (d) => {
      const names = d.files.length === 2
        ? `${d.files[0]} and ${d.files[1]}`
        : `${d.files.slice(0, -1).join(", ")} and ${d.files[d.files.length - 1]}`;
      return `mission number ${d.number} is used by ${d.files.length === 2 ? "two" : d.files.length} mission files: ${names}`;
    };
    const err = new Error(
      `${duplicates.map(describe).join("; ")} (under ${this.root}). Every mission operation is refused until each ` +
        "mission has its own number: give one of them a new number, in its filename and in its frontmatter `id`. " +
        "Check with: node scripts/mission-cli.js validate",
    );
    err.code = "DUPLICATE_MISSION_NUMBER";
    err.duplicates = duplicates;
    throw err;
  }

  // The number checks, without throwing: shared numbers, and mission files
  // whose frontmatter `id` is not the number in their filename (a copied
  // file: two missions then answer to one id).
  validateNumbers() {
    const duplicates = this.findDuplicateNumbers();
    const idMismatches = [];
    let missions = 0;
    for (const [number, files] of this._scanNumbers(MISSION_FILE_REGEX)) {
      for (const file of files) {
        missions++;
        let id;
        try {
          id = parser.parseFrontmatter(fs.readFileSync(path.join(this.root, file), "utf8")).frontmatter.id;
        } catch (_) {
          continue;
        }
        if (typeof id === "string" && id !== number) idMismatches.push({ file, id, number });
      }
    }
    idMismatches.sort((a, b) => (a.file < b.file ? -1 : 1));
    return {
      valid: duplicates.length === 0 && idMismatches.length === 0,
      missions,
      duplicates,
      id_mismatches: idMismatches,
    };
  }

  isValidId(id) {
    return typeof id === "string" && MISSION_ID_REGEX.test(id);
  }

  findMissionById(id) {
    if (!this.isValidId(id)) return null;
    this._assertUniqueNumbers();
    let hit = null;
    for (const state of STATES) {
      const found = this._locateInState(id, state);
      if (found) {
        if (hit) {
          throw new Error(
            `mission ${id} appears in both ${hit.state}/ and ${state}/ — fix by hand`,
          );
        }
        hit = found;
      }
    }
    return hit;
  }

  findMissionByIdInState(id, state) {
    if (!this.isValidId(id)) return null;
    if (!STATES.includes(state)) {
      throw new Error(
        `invalid state "${state}"; must be one of: ${STATES.join(", ")}`,
      );
    }
    this._assertUniqueNumbers();
    return this._locateInState(id, state);
  }

  _locateInState(id, state) {
    const dir = path.join(this.root, state);
    if (!fs.existsSync(dir)) return null;
    let entries;
    try {
      entries = fs.readdirSync(dir);
    } catch (_) {
      return null;
    }
    const matches = entries.filter(
      (f) => f.startsWith(`${id}-`) && f.endsWith(".md"),
    );
    if (matches.length > 1) {
      throw new Error(
        `multiple mission files for ${id} in ${state}/: ${matches.join(", ")}`,
      );
    }
    if (matches.length === 0) return null;

    const filePath = path.join(dir, matches[0]);
    const text = fs.readFileSync(filePath, "utf8");
    const { frontmatter, body } = parser.parseFrontmatter(text);
    return { state, path: filePath, frontmatter, body };
  }

  // ── Listing ────────────────────────────────────────────────────────────

  listMissionsByState(state) {
    if (!STATES.includes(state)) {
      throw new Error(
        `invalid state "${state}"; must be one of: ${STATES.join(", ")}`,
      );
    }
    this._assertUniqueNumbers();
    const dir = path.join(this.root, state);
    if (!fs.existsSync(dir)) return [];
    let entries;
    try {
      entries = fs.readdirSync(dir);
    } catch (_) {
      return [];
    }

    const out = [];
    for (const f of entries) {
      if (!/^M-\d{4}-.*\.md$/.test(f)) continue;
      const filePath = path.join(dir, f);
      let text;
      try {
        text = fs.readFileSync(filePath, "utf8");
      } catch (_) {
        continue;
      }
      let parsed;
      try {
        parsed = parser.parseFrontmatter(text);
      } catch (_) {
        continue;
      }
      out.push({
        id: parsed.frontmatter.id || f.match(/^M-\d{4}/)[0],
        title: parsed.frontmatter.title || "(no title)",
        frontmatter: parsed.frontmatter,
        path: filePath,
      });
    }
    return out;
  }

  listAllMissions() {
    const out = {};
    for (const state of STATES) {
      out[state] = this.listMissionsByState(state);
    }
    return out;
  }

  // ── State transitions ──────────────────────────────────────────────────

  validateStateTransition(currentState, targetState) {
    if (!STATES.includes(currentState)) {
      throw new Error(
        `invalid current state "${currentState}"; must be one of: ${STATES.join(", ")}`,
      );
    }
    if (!STATES.includes(targetState)) {
      throw new Error(
        `invalid target state "${targetState}"; must be one of: ${STATES.join(", ")}`,
      );
    }
    if (!TRANSITIONS[currentState].includes(targetState)) {
      const allowed = TRANSITIONS[currentState];
      const allowedStr = allowed.length ? allowed.join(", ") : "(terminal)";
      throw new Error(
        `transition ${currentState} → ${targetState} is not allowed ` +
          `(allowed from ${currentState}: ${allowedStr})`,
      );
    }
  }

  canTransition(id, targetState) {
    const m = this.findMissionById(id);
    if (!m) {
      return { allowed: false, reason: `mission ${id} not found` };
    }
    if (!STATES.includes(targetState)) {
      return {
        allowed: false,
        reason: `invalid target state "${targetState}"; must be one of: ${STATES.join(", ")}`,
      };
    }
    if (!TRANSITIONS[m.state].includes(targetState)) {
      const allowed = TRANSITIONS[m.state];
      const allowedStr = allowed.length ? allowed.join(", ") : "(terminal)";
      return {
        allowed: false,
        reason:
          `${m.state} → ${targetState} is not allowed ` +
          `(allowed from ${m.state}: ${allowedStr})`,
      };
    }

    const codexGate = this._checkCodexCompletionGate(m, targetState);
    if (codexGate) return codexGate;

    const mergeGate = this._checkMergeRecordGate(m, targetState);
    if (mergeGate) return mergeGate;

    const deliveryGate = this._checkDeliveryGate(m, targetState);
    if (deliveryGate) return deliveryGate;

    return { allowed: true, reason: "ok" };
  }

  // The `review → done` delivery gate (M-0020 C3). Runs last, and only when
  // the policy at the mission's merge-base asks for it (delivery.
  // require_pushed or delivery.require_ci_green): a project with no policy
  // file is not asked anything. The check is live (lib/delivery.js): git,
  // the remote, and GitHub through gh. "No remote" passes and says so;
  // "cannot verify" refuses and says how to proceed.
  _checkDeliveryGate(mission, targetState) {
    if (targetState !== "done") return null;
    const id = mission.frontmatter && mission.frontmatter.id;
    const gitRoot = this._gitRoot();
    if (!gitRoot) return null;
    const projectRoot = this._projectRoot(gitRoot);
    const { head } = reviewPolicy.missionHead({ cwd: gitRoot, frontmatter: mission.frontmatter });
    const loaded = reviewPolicy.loadPolicyFor({
      cwd: gitRoot, projectRoot, head, merged: reviewPolicy.isMerged(mission.frontmatter),
    });
    if (loaded.source === "default") return null; // no policy file: nothing is asked
    const policy = loaded.policy.delivery;
    if (!policy.require_pushed && !policy.require_ci_green) return null;

    // Required lazily: the delivery check needs scripts/codex-providers.js,
    // and a tracker that never reaches this gate should not.
    const delivery = require("./delivery.js");
    let check;
    try {
      check = delivery.checkDelivery({ cwd: gitRoot, projectRoot, frontmatter: mission.frontmatter });
    } catch (err) {
      return {
        allowed: false,
        reason: `mission ${id}: the delivery check could not run (${err.message}) — review → done needs it`,
      };
    }
    const decision = delivery.gateDecision(check, policy);
    if (!decision.ok) {
      return {
        allowed: false,
        reason:
          `mission ${id}: ${decision.reason}. review → done needs the work delivered ` +
          `(${reviewPolicy.POLICY_REL_PATH}). See it for yourself: node scripts/check-delivery.js ${id}`,
      };
    }
    return check.result === "delivered" ? null : { allowed: true, reason: `ok — ${decision.reason}` };
  }

  // The `review → done` merge-record gate (M-0014 C4).
  //
  // A mission closes only once it says how it left review: merged into the
  // integration branch as a named commit (recordMerge, verified against git),
  // or closed without a merge, with a reason (recordNoMerge). Returns a
  // refusal object, or null when the gate does not apply or is satisfied.
  // Runs after the codex gate; both must pass.
  _checkMergeRecordGate(mission, targetState) {
    if (targetState !== "done") return null;
    const id = mission.frontmatter && mission.frontmatter.id;
    const merge = mission.frontmatter && mission.frontmatter.merge;
    const commands =
      `  node scripts/mission-cli.js record-merge ${id} [--commit <sha>]\n` +
      `      (merged into the integration branch; the commit defaults to its tip)\n` +
      `  node scripts/mission-cli.js record-merge ${id} --none --reason "<text>"\n` +
      `      (closed without a merge)`;

    if (merge === undefined || merge === null) {
      return {
        allowed: false,
        reason:
          `mission ${id} has no merge record — review → done needs one. ` +
          `Record how the mission left review, then move it:\n${commands}`,
      };
    }
    const errors = [];
    schema.validateMergeBlock(merge, errors);
    if (errors.length > 0) {
      return {
        allowed: false,
        reason:
          `mission ${id}: the merge block is invalid (${errors.join("; ")}) — ` +
          `review → done needs a valid one. Record it again:\n${commands}`,
      };
    }
    return null;
  }

  // The `review → done` completion gate for missions that require L8 (M-0007).
  //
  // Returns a refusal object, or null when the gate does not apply or is
  // satisfied. Consulted by both canTransition() and moveMission() so the CLI
  // and any programmatic caller behave identically — previously this rule lived
  // only in `missions.md` and nothing enforced it, so `codex.required: true`
  // carried no completion guarantee at all.
  //
  // Three ways past, and exactly three:
  //   1. the mission does not require L8;
  //   2. the reviewer returned `accepted`;
  //   3. a human recorded an adjudication accepting disclosed residual risk.
  //
  // (3) exists because without it the only exits were falsification: rewrite the
  // reviewer's verdict, re-roll the review until the wording improves, or bypass
  // the transition. Adjudication records the human's disposition ALONGSIDE the
  // reviewer's conclusion and never overwrites it.
  _checkCodexCompletionGate(mission, targetState) {
    if (targetState !== "done") return null;

    // The located record is { state, path, frontmatter, body } — it has no
    // `id`, so the refusal must name the mission from its frontmatter
    // (M-0011 AC-2; was printing "undefined:").
    const id = mission.frontmatter && mission.frontmatter.id;

    const codex = mission.frontmatter && mission.frontmatter.codex;
    if (!codex) return null;

    // Fail closed on a malformed governance field (M-0009 / M-0011 AC-6).
    // Only an absent field or a boolean may decide whether the gate applies;
    // a string such as "true  # reason", a number or null must never be read
    // as "not required".
    if (
      Object.prototype.hasOwnProperty.call(codex, "required") &&
      typeof codex.required !== "boolean"
    ) {
      return {
        allowed: false,
        reason:
          `${id}: codex.required must be a boolean, got ${JSON.stringify(codex.required)} — ` +
          `refusing → done until the field is corrected (a malformed governance field fails closed).`,
      };
    }

    if (codex.required !== true) return null;
    if (codex.last_verdict === "accepted") return null;

    const adj = mission.frontmatter.human_adjudication;
    if (adj && typeof adj === "object" && !Array.isArray(adj)) {
      const validation = schema.validateFrontmatter(mission.frontmatter);
      if (validation.valid) return null;
      return {
        allowed: false,
        reason:
          `${id}: human_adjudication is present but invalid — ` +
          validation.errors.join("; "),
      };
    }

    const delegated = mission.frontmatter.delegated_adjudication;
    if (delegated !== undefined && delegated !== null) {
      return this._checkDelegatedAdjudication(mission, id);
    }

    const verdict = codex.last_verdict || "none";
    return {
      allowed: false,
      reason:
        `${id}: codex.required is true and the reviewer verdict is "${verdict}", not "accepted". ` +
        `Either obtain an accepted review, or record a human adjudication ` +
        `(human_adjudication) accepting the disclosed residual findings. ` +
        `Do not rewrite last_verdict — the reviewer's conclusion is a separate fact from the human's disposition.`,
    };
  }

  // A delegate's recorded accept (M-0020 B4) opens the gate only while every
  // condition it was written under still holds, each checked again here:
  //   - the record validates against the live codex block;
  //   - the policy at the merge-base is in delegate mode and names who
  //     authorized it, and is the policy file the ruling was made under;
  //   - the ruling file exists;
  //   - the escalation check, recomputed now, does not require a person.
  // Returns null when satisfied, else a refusal.
  _checkDelegatedAdjudication(mission, id) {
    const refuse = (why) => ({
      allowed: false,
      reason:
        `${id}: delegated_adjudication does not open the gate — ${why}. This needs the owner: ` +
        `obtain an accepted review, or have a person record their decision with ` +
        `\`node scripts/mission-cli.js adjudicate ${id} ...\`.`,
    });
    const validation = schema.validateFrontmatter(mission.frontmatter);
    if (!validation.valid) {
      return {
        allowed: false,
        reason: `${id}: delegated_adjudication is present but invalid — ${validation.errors.join("; ")}`,
      };
    }
    const adj = mission.frontmatter.delegated_adjudication;
    const gitRoot = this._gitRoot();
    if (!gitRoot) return refuse("the mission is not inside a git repository, so the policy cannot be read");
    const projectRoot = this._projectRoot(gitRoot);

    let verdict;
    try {
      verdict = reviewPolicy.evaluateMission({ cwd: gitRoot, projectRoot, frontmatter: mission.frontmatter });
    } catch (err) {
      return refuse(`the review policy could not be evaluated (${err.message})`);
    }
    const adjudication = verdict.policy.adjudication;
    if (adjudication.mode !== "delegate") {
      return refuse(
        `the policy that judges this mission (${reviewPolicy.POLICY_REL_PATH} at the merge-base) has ` +
          `adjudication.mode "${adjudication.mode}", not "delegate"`,
      );
    }
    if (adjudication.delegate.authorized_by.trim() === "") {
      return refuse("the policy names nobody in adjudication.delegate.authorized_by");
    }
    if (adj.policy_sha256 !== verdict.policy_sha256) {
      return refuse("the ruling was made under a different policy file than the one at the merge-base now");
    }
    const rulingFound = [gitRoot, projectRoot].some((root) => {
      try {
        return fs.statSync(path.join(root, adj.ruling_path)).isFile();
      } catch (_) {
        return false;
      }
    });
    if (!rulingFound) return refuse(`the ruling file ${adj.ruling_path} does not exist`);
    if (verdict.must_escalate) {
      return refuse(`the escalation check requires a person: ${verdict.reasons.join("; ")}`);
    }
    return null;
  }

  // Record a delegate's accept. Called only by scripts/adjudicate-delegate.js;
  // mission-cli.js has no verb for it and refuses the field on `update`.
  // The schema decides whether the record fits the live review: a verdict
  // other than partial-success, or counts that do not match the reviewer's,
  // is refused by the write.
  setDelegatedAdjudication(id, record) {
    if (record == null || typeof record !== "object" || Array.isArray(record)) {
      throw new Error("setDelegatedAdjudication: the record must be a plain object");
    }
    const m = this.readMission(id);
    const codex = m.frontmatter.codex;
    if (!codex || typeof codex !== "object" || Array.isArray(codex)) {
      throw new Error(`setDelegatedAdjudication: ${id} has no codex block — there is no reviewer verdict to adjudicate`);
    }
    if (codex.last_verdict !== schema.ADJUDICABLE_VERDICT) {
      throw new Error(
        `setDelegatedAdjudication: ${id} has verdict "${codex.last_verdict}"; a delegate accepts ` +
          `"${schema.ADJUDICABLE_VERDICT}" only`,
      );
    }
    return this.updateFrontmatter(id, { delegated_adjudication: { ...record } });
  }

  // Record a human adjudication of a non-`accepted` reviewer verdict (M-0007).
  //
  // Deliberately a separate method from setCodexState, and deliberately narrow:
  // it writes ONLY the adjudication block and refuses to touch any
  // reviewer-reported field. A caller that wants to change `last_verdict` has to
  // say so somewhere else, in code that is obviously doing that.
  //
  // This is a human authority record. The Framework treats it the way a governed
  // approval is treated — not as a field to set because a gate is inconvenient.
  setHumanAdjudication(id, adjudication) {
    if (
      adjudication == null ||
      typeof adjudication !== "object" ||
      Array.isArray(adjudication)
    ) {
      throw new Error(
        "setHumanAdjudication: adjudication must be a plain object",
      );
    }

    const m = this.readMission(id);
    const codex =
      m.frontmatter.codex &&
      typeof m.frontmatter.codex === "object" &&
      !Array.isArray(m.frontmatter.codex)
        ? m.frontmatter.codex
        : null;

    if (!codex) {
      throw new Error(
        `setHumanAdjudication: ${id} has no codex block — there is no reviewer verdict to adjudicate`,
      );
    }
    if (codex.last_verdict === undefined || codex.last_verdict === "none") {
      throw new Error(
        `setHumanAdjudication: ${id} has no reviewer verdict yet — run the review before adjudicating it`,
      );
    }
    if (codex.last_verdict === "accepted") {
      throw new Error(
        `setHumanAdjudication: ${id} already has an accepted review; adjudication would be meaningless`,
      );
    }
    if (codex.last_verdict !== schema.ADJUDICABLE_VERDICT) {
      throw new Error(
        `setHumanAdjudication: ${id} has verdict "${codex.last_verdict}"; only ` +
          `"${schema.ADJUDICABLE_VERDICT}" is adjudicable. Every other non-accepted terminal means ` +
          `the review is unfinished — exhausted hit the budget with critical/high open, no-progress ` +
          `stalled, skipped never ran, findings-reported resolved nothing — and unfinished is not ` +
          `the same as finished-with-acceptable-residue.`,
      );
    }
    // Adjudication presupposes a review that reached a terminal state and left
    // locatable findings. Both fields are written by the loop on terminal.
    if (typeof codex.last_run_at !== "string" || codex.last_run_at === "") {
      throw new Error(
        `setHumanAdjudication: ${id} has no codex.last_run_at — adjudication presupposes a review that ran`,
      );
    }
    if (
      typeof codex.last_review_path !== "string" ||
      codex.last_review_path === ""
    ) {
      throw new Error(
        `setHumanAdjudication: ${id} has no codex.last_review_path — the findings being accepted must be locatable`,
      );
    }

    // Guard against the caller quietly laundering a verdict through this path.
    for (const reserved of [
      "last_verdict",
      "unresolved_findings",
      "last_review_path",
      "last_run_at",
      "required",
      "max_rounds",
    ]) {
      if (Object.prototype.hasOwnProperty.call(adjudication, reserved)) {
        throw new Error(
          `setHumanAdjudication: refusing to write reviewer-reported field "${reserved}" — ` +
            `adjudication is additive and must not overwrite what the reviewer said`,
        );
      }
    }

    const record = { ...adjudication };
    if (record.adjudicated_verdict === undefined)
      record.adjudicated_verdict = codex.last_verdict;
    if (record.adjudicated_verdict !== codex.last_verdict) {
      throw new Error(
        `setHumanAdjudication: adjudicated_verdict "${record.adjudicated_verdict}" does not match ` +
          `the recorded reviewer verdict "${codex.last_verdict}"`,
      );
    }
    // The total is DERIVED from the reviewer's own count, never taken from the
    // caller. A caller-supplied total that disagrees is a contradiction, not a
    // preference, so it is refused rather than silently overwritten.
    if (Number.isInteger(codex.unresolved_findings)) {
      if (
        record.remaining_findings !== undefined &&
        record.remaining_findings !== codex.unresolved_findings
      ) {
        throw new Error(
          `setHumanAdjudication: remaining_findings ${record.remaining_findings} contradicts ` +
            `codex.unresolved_findings ${codex.unresolved_findings} — the reviewer's count governs`,
        );
      }
      record.remaining_findings = codex.unresolved_findings;
    }

    // The severity distribution must be supplied by the human: the reviewer
    // records a total, not a breakdown, so this is the part only a person
    // reading the findings can fill in. Schema then checks it balances.
    for (const key of ["remaining_low", "remaining_medium"]) {
      if (!Number.isInteger(record[key]) || record[key] < 0) {
        throw new Error(
          `setHumanAdjudication: ${key} must be a non-negative integer — M-0007 requires the ` +
            `severity distribution of the remaining findings, not just a total`,
        );
      }
    }

    return this.updateFrontmatter(id, { human_adjudication: record });
  }

  // Any tracked content at or under p (file or directory)? Untracked
  // sources make `git mv` refuse ("not under version control" for files,
  // "source directory is empty" for directories of untracked files — the
  // M-0003 closeout failure); those move via plain rename instead.
  _isTrackedPath(gitRoot, p) {
    try {
      const out = execFileSync("git", ["-C", gitRoot, "ls-files", "--", p], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      return out.trim().length > 0;
    } catch (_) {
      return false;
    }
  }

  // M-0004 AC-3. Ordering + rollback guarantees ("atomic-in-effect"):
  //   1. FSM check, post-move frontmatter validation, destination and
  //      collision pre-checks all run BEFORE any filesystem effect — a
  //      failure there moves nothing (the M-0004 Task 0 fixture: git mv
  //      used to precede validation, stranding a moved file with a stale
  //      `state:` field).
  //   2. Moves execute per-path (git mv for tracked, rename for untracked;
  //      a pre-existing destination dir is tolerated by entry-merge), each
  //      completed step recorded.
  //   3. Any failure during moves or the final frontmatter write rolls the
  //      completed steps back in reverse. If the rollback itself fails,
  //      the error reports the exact partial state path-by-path.
  moveMissionState(id, targetState) {
    const check = this.canTransition(id, targetState);
    if (!check.allowed) {
      throw new Error(`moveMissionState: ${check.reason}`);
    }
    const m = this.findMissionById(id);
    const fileBase = path.basename(m.path);
    const destFile = path.join(this.root, targetState, fileBase);
    const destDir = path.join(this.root, targetState);

    // Pre-validate the post-move frontmatter: zero filesystem effects on
    // failure (same message shape _writeFile would produce at write time).
    const newFm = { ...m.frontmatter, state: targetState, updated: todayIso() };
    const validation = schema.validateFrontmatter(newFm);
    if (!validation.valid) {
      throw new Error(
        `mission-tracker: refusing to write invalid frontmatter to ${destFile}:\n  - ` +
          validation.errors.join("\n  - ") +
          `\n  (nothing moved — validation runs before any filesystem effect)`,
      );
    }
    if (fs.existsSync(destFile)) {
      throw new Error(
        `moveMissionState: destination already exists: ${destFile} — nothing moved`,
      );
    }

    const companionSrc = path.join(this.root, m.state, id);
    const companionDst = path.join(this.root, targetState, id);
    const hasCompanion = fs.existsSync(companionSrc);
    const gitRoot = this._gitRoot();

    // Plan the companion strategy up front. A pre-existing destination dir
    // (the evidence generator pre-creates review/<id>/) is tolerated by
    // merging entries into it; entry collisions abort before any move.
    let mergeEntries = null; // null = whole-dir move; array = per-entry merge
    if (hasCompanion && fs.existsSync(companionDst)) {
      mergeEntries = fs.readdirSync(companionSrc);
      for (const e of mergeEntries) {
        if (fs.existsSync(path.join(companionDst, e))) {
          throw new Error(
            `moveMissionState: companion entry collides with pre-existing destination: ` +
              `${path.join(companionDst, e)} — nothing moved`,
          );
        }
      }
    }

    fs.mkdirSync(destDir, { recursive: true });

    const done = []; // completed steps, for reverse rollback
    const moveOne = (src, dst) => {
      if (gitRoot && this._isTrackedPath(gitRoot, src)) {
        execFileSync("git", ["-C", gitRoot, "mv", src, dst], {
          stdio: ["ignore", "pipe", "pipe"],
        });
        done.push({ src, dst, how: "git-mv" });
      } else {
        fs.renameSync(src, dst);
        done.push({ src, dst, how: "rename" });
      }
    };
    const rollback = () => {
      const problems = [];
      for (const step of done.reverse()) {
        try {
          if (step.how === "rmdir") {
            fs.mkdirSync(step.src, { recursive: true });
          } else if (step.how === "git-mv") {
            execFileSync("git", ["-C", gitRoot, "mv", step.dst, step.src], {
              stdio: ["ignore", "pipe", "pipe"],
            });
          } else {
            fs.renameSync(step.dst, step.src);
          }
        } catch (e) {
          problems.push(
            `${step.dst || step.src}: not restored (${e.message.split("\n")[0]})`,
          );
        }
      }
      return problems;
    };

    try {
      moveOne(m.path, destFile);
      if (hasCompanion) {
        if (mergeEntries === null) {
          moveOne(companionSrc, companionDst);
        } else {
          for (const e of mergeEntries) {
            moveOne(path.join(companionSrc, e), path.join(companionDst, e));
          }
          fs.rmdirSync(companionSrc); // empty after the merge
          done.push({ src: companionSrc, dst: null, how: "rmdir" });
        }
      }
      this._writeFile(destFile, { frontmatter: newFm, body: m.body });
    } catch (err) {
      const msg =
        err && err.stderr
          ? String(err.stderr).trim()
          : (err && err.message) || String(err);
      const problems = rollback();
      if (problems.length) {
        throw new Error(
          `moveMissionState: failed (${msg}) AND rollback was incomplete — partial state, fix by hand:\n  ` +
            problems.join("\n  "),
        );
      }
      throw new Error(
        `moveMissionState: failed — all completed steps rolled back. Cause: ${msg}`,
      );
    }

    // M-0011 AC-7: `git mv` staged the rename with the OLD content; the
    // `state:` rewrite above is a working-tree edit. Stage it so the index
    // path and index content agree — otherwise a commit ships the new path
    // carrying the old state (CLAUDE.md hazard #9). Only a file that was
    // tracked (moved by git mv) is staged; an untracked mission stays
    // untracked. Runs after the move completed, so a failure here reports
    // the exact remedy instead of rolling back a finished move.
    if (gitRoot && done.length && done[0].how === "git-mv") {
      try {
        execFileSync("git", ["-C", gitRoot, "add", "--", destFile], {
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (err) {
        const msg =
          err && err.stderr
            ? String(err.stderr).trim()
            : (err && err.message) || String(err);
        throw new Error(
          `moveMissionState: moved ${id} to ${targetState} but could not stage the ` +
            `rewritten file (${msg}) — the index still holds the old state; run: git add -- ${destFile}`,
        );
      }
    }
    return destFile;
  }

  // ── Mutations ──────────────────────────────────────────────────────────

  readMission(id) {
    const m = this.findMissionById(id);
    if (!m) throw new Error(`readMission: mission ${id} not found`);
    // Migrate in memory only. The disk file stays untouched until the caller
    // performs an actual mutation (updateFrontmatter / writeMission /
    // appendWorkpadEntry), which is when the migrated form gets persisted.
    // This preserves the no-surprise-mutation principle from M-0002 while
    // ensuring every consumer of readMission sees a current-version object.
    const migrated = schema.migrateFrontmatter(m.frontmatter);
    return { ...m, frontmatter: migrated };
  }

  writeMission(id, { frontmatter, body }) {
    const m = this.findMissionById(id);
    if (!m) throw new Error(`writeMission: mission ${id} not found`);
    if (frontmatter == null || typeof frontmatter !== "object") {
      throw new Error("writeMission: frontmatter must be an object");
    }
    if (typeof body !== "string") {
      throw new Error("writeMission: body must be a string");
    }
    if (frontmatter.id !== m.frontmatter.id) {
      throw new Error(
        `writeMission: refusing to change id (mission IDs are immutable; was "${m.frontmatter.id}", got "${frontmatter.id}")`,
      );
    }
    // The merge block has two writers only (M-0014 C5). A whole-record write
    // may carry it through unchanged; it may not add, change or drop it.
    if (stableJson(frontmatter.merge) !== stableJson(m.frontmatter.merge)) {
      throw new Error(
        "writeMission: the merge block cannot be added, changed or removed here — " +
          "use record-merge (MissionTracker.recordMerge / recordNoMerge)",
      );
    }
    this._writeFile(m.path, { frontmatter, body });
    return m.path;
  }

  updateFrontmatter(id, partial) {
    if (
      partial == null ||
      typeof partial !== "object" ||
      Array.isArray(partial)
    ) {
      throw new Error("updateFrontmatter: partial must be a plain object");
    }
    if (Object.prototype.hasOwnProperty.call(partial, "id")) {
      throw new Error(
        "updateFrontmatter: cannot change `id` (mission IDs are immutable)",
      );
    }
    if (Object.prototype.hasOwnProperty.call(partial, "merge")) {
      throw new Error(
        "updateFrontmatter: cannot write `merge` — the merge block is written only by " +
          "record-merge (MissionTracker.recordMerge / recordNoMerge)",
      );
    }
    const m = this.readMission(id);
    const merged = { ...m.frontmatter, ...partial };
    if (merged.updated === undefined || merged.updated === null) {
      merged.updated = todayIso();
    } else if (partial.updated === undefined) {
      // Caller didn't override; bump to today.
      merged.updated = todayIso();
    }
    this._writeFile(m.path, { frontmatter: merged, body: m.body });
    return m.path;
  }

  appendWorkpadEntry(id, note) {
    if (typeof note !== "string") {
      throw new Error("appendWorkpadEntry: note must be a string");
    }
    const m = this.readMission(id);
    const stamp = formatTimestamp(new Date());
    const trimmedNote = note.replace(/^\n+|\n+$/g, "");
    const entry = `\n### ${stamp}\n${trimmedNote}\n`;

    let newBody;
    if (parser.extractBodySection(m.body, "Workpad") === null) {
      // No section yet — append one to the end of the body.
      newBody = m.body.replace(/\s*$/, "") + "\n\n## Workpad\n" + entry;
    } else {
      newBody = parser.appendBodySection(m.body, "Workpad", entry);
    }

    const newFm = { ...m.frontmatter, updated: todayIso() };
    this._writeFile(m.path, { frontmatter: newFm, body: newBody });
    return m.path;
  }

  // ── Codex (L8) state block ────────────────────────────────────────────
  //
  // The block is optional and is added the first time L8 runs against a
  // mission (or up-front for missions that opt in via `required: true`).
  // All three helpers route through the existing validation gate so an
  // invalid update can never reach disk.

  getCodexState(id) {
    const m = this.readMission(id);
    const codex = m.frontmatter.codex;
    if (codex === undefined || codex === null) return null;
    return { ...codex };
  }

  setCodexState(id, partialUpdate) {
    if (
      partialUpdate == null ||
      typeof partialUpdate !== "object" ||
      Array.isArray(partialUpdate)
    ) {
      throw new Error("setCodexState: partialUpdate must be a plain object");
    }
    const m = this.readMission(id);
    const existing =
      m.frontmatter.codex &&
      typeof m.frontmatter.codex === "object" &&
      !Array.isArray(m.frontmatter.codex)
        ? m.frontmatter.codex
        : {};
    const merged = { ...existing, ...partialUpdate };
    // A delegate's accept is a machine record of one review. When the review
    // is run again and the verdict or the count moves, the record no longer
    // describes anything and is dropped with the write (M-0020 B4). A
    // person's human_adjudication is never dropped: a stale one fails the
    // write, as it always has, so a person sees it.
    const delegated = m.frontmatter.delegated_adjudication;
    if (delegated !== undefined && delegated !== null) {
      const stale = [];
      schema.validateDelegatedAdjudication(delegated, merged, stale);
      if (stale.length > 0) {
        const frontmatter = { ...m.frontmatter, codex: merged, updated: todayIso() };
        delete frontmatter.delegated_adjudication;
        this._writeFile(m.path, { frontmatter, body: m.body });
        return m.path;
      }
    }
    // Routes through updateFrontmatter so validation runs and `updated` bumps.
    return this.updateFrontmatter(id, { codex: merged });
  }

  clearCodexState(id) {
    const m = this.readMission(id);
    if (m.frontmatter.codex === undefined) return m.path;
    const newFm = { ...m.frontmatter, updated: todayIso() };
    delete newFm.codex;
    this._writeFile(m.path, { frontmatter: newFm, body: m.body });
    return m.path;
  }

  // ── Dependencies ───────────────────────────────────────────────────────

  getDependencies(id) {
    const m = this.findMissionById(id);
    if (!m) return [];
    const deps = m.frontmatter.depends_on;
    return Array.isArray(deps) ? deps.slice() : [];
  }

  resolveUnmetDependencies(id) {
    const deps = this.getDependencies(id);
    if (deps.length === 0) return [];
    const done = new Set(this.listMissionsByState("done").map((m) => m.id));
    return deps.filter((d) => !done.has(d));
  }

  // Depth-first cycle detection starting from `id`. Returns an array of cycle
  // paths; each path is an array of mission IDs where the first and last
  // entry are the same node (the loop closure point). Returns [] when no
  // cycle is reachable.
  detectCycles(id, _options = {}) {
    const cycles = [];
    const visited = new Set();
    const stack = [];
    const stackSet = new Set();

    const dfs = (current) => {
      if (stackSet.has(current)) {
        const cycleStart = stack.indexOf(current);
        cycles.push([...stack.slice(cycleStart), current]);
        return;
      }
      if (visited.has(current)) return;
      visited.add(current);
      stack.push(current);
      stackSet.add(current);

      const deps = this.getDependencies(current);
      for (const dep of deps) dfs(dep);

      stack.pop();
      stackSet.delete(current);
    };

    dfs(id);
    return cycles;
  }

  // ── Active mission ─────────────────────────────────────────────────────

  getActiveMission() {
    const p = this._activeMissionPath();
    if (!fs.existsSync(p)) return null;
    let text;
    try {
      text = fs.readFileSync(p, "utf8");
    } catch (_) {
      return null;
    }
    const id = text.trim().split(/\s+/)[0] || "";
    return this.isValidId(id) ? id : null;
  }

  setActiveMission(id) {
    if (!this.isValidId(id)) {
      throw new Error(`setActiveMission: invalid mission ID "${id}"`);
    }
    const p = this._activeMissionPath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, id + "\n");
    return p;
  }

  clearActiveMission() {
    const p = this._activeMissionPath();
    try {
      fs.unlinkSync(p);
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
    }
  }

  // ── Verification log ───────────────────────────────────────────────────

  getVerificationLogPath(id) {
    const m = this.findMissionById(id);
    if (!m) throw new Error(`getVerificationLogPath: mission ${id} not found`);
    return path.join(this.root, m.state, id, "verification.jsonl");
  }

  // ── Authoring ──────────────────────────────────────────────────────────

  // Create a new mission file with valid frontmatter and the four canonical
  // body sections. Writes to <root>/todo/M-NNNN-<slug>.md. Slug is derived
  // from `title`. Returns { id, file }. Does NOT stage the file or commit.
  //
  // options:
  //   title      (required) one-line imperative summary
  //   priority   (optional) integer 1–5; omitted from frontmatter when absent
  //   phase      (optional) phase ID string from ROADMAP.md
  //   dependsOn  (optional) array of mission IDs (validated)
  //   labels     (optional) array of free-form strings
  createMission(options) {
    const opts = options || {};
    const title = typeof opts.title === "string" ? opts.title.trim() : "";
    if (!title) throw new Error("createMission: title is required");

    if (opts.priority !== undefined) {
      if (
        !Number.isInteger(opts.priority) ||
        opts.priority < 1 ||
        opts.priority > 5
      ) {
        throw new Error("createMission: priority must be an integer 1–5");
      }
    }
    if (opts.dependsOn !== undefined) {
      if (!Array.isArray(opts.dependsOn)) {
        throw new Error("createMission: dependsOn must be an array");
      }
      for (const dep of opts.dependsOn) {
        if (!this.isValidId(dep)) {
          throw new Error(`createMission: invalid dependency id "${dep}"`);
        }
      }
    }
    if (opts.labels !== undefined && !Array.isArray(opts.labels)) {
      throw new Error("createMission: labels must be an array");
    }

    const id = this.generateNextId();
    const slug = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60);
    const filename = `${id}-${slug}.md`;
    const file = path.join(this.root, "todo", filename);

    if (fs.existsSync(file)) {
      throw new Error(`createMission: file already exists at ${file}`);
    }

    const today = todayIso();
    const branch = `feat/${id.toLowerCase()}${slug ? "-" + slug : ""}`;
    const worktree = `.worktrees/${id}`;

    const frontmatter = {
      id,
      schema_version: schema.CURRENT_SCHEMA_VERSION,
      title,
      state: "todo",
      created: today,
      updated: today,
    };
    if (opts.priority !== undefined) frontmatter.priority = opts.priority;
    if (opts.phase) frontmatter.phase = String(opts.phase);
    if (Array.isArray(opts.dependsOn) && opts.dependsOn.length > 0) {
      frontmatter.depends_on = opts.dependsOn.slice();
    }
    if (Array.isArray(opts.labels) && opts.labels.length > 0) {
      frontmatter.labels = opts.labels.map((l) => String(l));
    }
    frontmatter.workspace = { branch, worktree };

    const body = [
      "## Context",
      "",
      "[Describe the problem this mission solves and the surrounding context.]",
      "",
      "## Implementation notes",
      "",
      "[Tech choices, libraries, patterns to follow.]",
      "",
      "## Out of scope",
      "",
      "[Explicit non-goals.]",
      "",
      "## Workpad",
      "",
      "<!-- Append timestamped entries; do not delete prior entries. -->",
      "",
    ].join("\n");

    fs.mkdirSync(path.dirname(file), { recursive: true });
    this._writeFile(file, { frontmatter, body });
    return { id, file };
  }

  // ── Merge provenance (M-0014 C2, C3) ───────────────────────────────────
  //
  // recordMerge(id, { commit }) records that the mission's branch was merged
  // into the integration branch as `commit` — after proving it from content.
  //
  // Two inputs are deliberately not parameters: the mission branch comes only
  // from the mission's workspace.branch, and the integration branch only from
  // project config (.dos-apes/project-config.json in the main checkout). The
  // caller chooses nothing but the candidate commit, which defaults to the
  // integration branch's tip.
  //
  // Refused unless ALL hold:
  //   1. the declared branch resolves;
  //   2. the candidate is contained in the integration branch, and its tree
  //      differs from its first parent's;
  //   3. the branch carries a tree change from its fork point;
  //   4. replaying the branch tip onto the candidate's first parent
  //      (git merge-tree --write-tree) changes that parent's tree and
  //      reproduces the candidate's tree exactly;
  //   5. no other mission already records that commit.
  // If the replay cannot be run, the merge is refused.
  //
  // Whether the branch tip is reachable from the integration branch is never
  // asked: under squash merges it never is, and after a fast-forward it is
  // while proving nothing about the candidate. Patch equivalence is not asked
  // either. The proof is the tree.
  recordMerge(id, options = {}) {
    try {
      return this._recordMergeVerified(id, options);
    } catch (err) {
      // The usual reason right after merging on the host: the local
      // integration branch has not been pulled yet (F8).
      const hint = this._staleIntegrationHint();
      if (hint && err && typeof err.message === "string" && !err.message.includes(hint)) {
        err.message += hint;
      }
      throw err;
    }
  }

  // " — origin/<branch> is ahead …: pull first" when the local integration
  // branch exists and is strictly behind origin's; else "". Never throws.
  _staleIntegrationHint() {
    try {
      const gitRoot = this._gitRoot();
      if (!gitRoot) return "";
      const branch = projectConfig.getIntegrationBranch(this._projectRoot(gitRoot));
      const read = (ref) => {
        const r = this._git(gitRoot, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
        return r.ok ? r.stdout.trim() : "";
      };
      const local = read(`refs/heads/${branch}`);
      const remote = read(`refs/remotes/origin/${branch}`);
      if (!local || !remote || local === remote) return "";
      if (!this._git(gitRoot, ["merge-base", "--is-ancestor", local, remote]).ok) return "";
      return ` — origin/${branch} is ahead of the local ${branch}: pull it first ` +
        `(git pull on ${branch}, or git fetch origin ${branch}:${branch} from another branch), then run record-merge again`;
    } catch (_) {
      return "";
    }
  }

  _recordMergeVerified(id, options = {}) {
    if (options === null || typeof options !== "object" || Array.isArray(options)) {
      throw new Error("recordMerge: options must be an object");
    }
    for (const key of Object.keys(options)) {
      if (key !== "commit") {
        throw new Error(
          `recordMerge: unsupported option "${key}" — the mission branch comes only from the ` +
            "mission's workspace.branch and the integration branch only from project config; " +
            "the only option is commit",
        );
      }
    }

    const m = this.readMission(id);
    const fm = m.frontmatter;

    const workspace = fm.workspace && typeof fm.workspace === "object" ? fm.workspace : {};
    const branch = workspace.branch;
    if (typeof branch !== "string" || branch === "") {
      throw new Error(`recordMerge: mission ${id} declares no workspace.branch — nothing to verify a merge against`);
    }
    if (!SAFE_REF_REGEX.test(branch) || branch.startsWith("-")) {
      throw new Error(`recordMerge: mission ${id}: workspace.branch ${JSON.stringify(branch)} is not a plain branch name`);
    }

    const gitRoot = this._gitRoot();
    if (!gitRoot) {
      throw new Error("recordMerge: not inside a git repository — a merge cannot be verified");
    }
    const projectRoot = this._projectRoot(gitRoot);

    // Throws on an unsafe integration_branch value.
    const integration = projectConfig.resolveIntegrationRef(projectRoot, { cwd: gitRoot });
    const integrationBranch = projectConfig.getIntegrationBranch(projectRoot);
    if (!integration) {
      throw new Error(
        `recordMerge: integration branch "${integrationBranch}" does not resolve (neither a local branch nor origin/${integrationBranch})`,
      );
    }
    const where = `integration branch "${integrationBranch}"`;

    const rev = (spec) => {
      const r = this._git(gitRoot, ["rev-parse", "--verify", "--quiet", "--end-of-options", spec]);
      const out = r.ok ? r.stdout.trim() : "";
      return /^[0-9a-f]{40,64}$/.test(out) ? out : null;
    };

    // 1. The declared branch resolves.
    const branchTip = rev(`refs/heads/${branch}^{commit}`) || rev(`refs/remotes/origin/${branch}^{commit}`);
    if (!branchTip) {
      throw new Error(
        `recordMerge: mission ${id}: declared branch "${branch}" does not resolve — ` +
          "record the merge before deleting the branch (or re-fetch it)",
      );
    }

    // The candidate.
    const integrationTip = rev(`${integration.ref}^{commit}`);
    if (!integrationTip) {
      throw new Error(`recordMerge: ${where} does not resolve to a commit`);
    }
    let candidate = integrationTip;
    let candidateLabel = `${integrationTip.slice(0, 12)} (the tip of ${where})`;
    if (options.commit !== undefined) {
      if (typeof options.commit !== "string" || !/^[0-9a-f]{7,64}$/.test(options.commit)) {
        throw new Error(
          `recordMerge: commit must be a hex commit id (7–64 lowercase hex digits), got ${JSON.stringify(options.commit)}`,
        );
      }
      candidate = rev(`${options.commit}^{commit}`);
      if (!candidate) {
        throw new Error(`recordMerge: ${options.commit} does not resolve to a commit in this repository`);
      }
      candidateLabel = candidate.slice(0, 12);
    }

    // 2. The candidate is contained in the integration branch.
    const contained = this._git(gitRoot, ["merge-base", "--is-ancestor", candidate, integrationTip]);
    if (contained.status === 1) {
      throw new Error(`recordMerge: commit ${candidateLabel} is not contained in ${where}`);
    }
    if (!contained.ok) {
      throw new Error(`recordMerge: could not check that ${candidateLabel} is contained in ${where}: ${contained.stderr.trim()}`);
    }

    const parent = rev(`${candidate}^1^{commit}`);
    if (!parent) {
      throw new Error(
        `recordMerge: commit ${candidateLabel} on ${where} has no parent to replay the branch onto — it cannot be a merge of "${branch}"`,
      );
    }

    // A candidate with its first parent's tree brings nothing in: it cannot
    // be the merge of anything, and it would match a replay that changes
    // nothing (an empty commit made after the real merge).
    const parentTree = rev(`${parent}^{tree}`);
    const candidateOwnTree = rev(`${candidate}^{tree}`);
    if (!parentTree || !candidateOwnTree) {
      throw new Error("recordMerge: could not read the trees to compare — refusing");
    }
    if (candidateOwnTree === parentTree) {
      throw new Error(
        `recordMerge: commit ${candidateLabel} on ${where} has the same tree as its first parent — ` +
          `it brings nothing in, so it is not the merge of "${branch}". Name the merge commit with --commit <sha>`,
      );
    }

    // 3. The branch carries a tree change from its fork point (the point
    //    where it left the history the candidate was built on).
    const fork = this._git(gitRoot, ["merge-base", branchTip, parent]);
    const forkSha = fork.ok ? fork.stdout.trim().split(/\s+/)[0] : "";
    if (!/^[0-9a-f]{40,64}$/.test(forkSha)) {
      throw new Error(
        `recordMerge: branch "${branch}" shares no history with ${candidateLabel} on ${where} — no fork point`,
      );
    }
    const tipTree = rev(`${branchTip}^{tree}`);
    const forkTree = rev(`${forkSha}^{tree}`);
    const candidateTree = rev(`${candidate}^{tree}`);
    if (!tipTree || !forkTree || !candidateTree) {
      throw new Error("recordMerge: could not read the trees to compare — refusing");
    }
    if (tipTree === forkTree) {
      throw new Error(
        `recordMerge: branch "${branch}" carries no tree change from its fork point (${forkSha.slice(0, 12)}) ` +
          `relative to ${candidateLabel} on ${where} — there is nothing a merge could have brought in. ` +
          `If the mission closed without a merge: record-merge ${id} --none --reason "<text>"`,
      );
    }

    // 4. Replaying the branch tip onto the candidate's first parent must
    //    reproduce the candidate's tree exactly.
    const replay = this._git(gitRoot, ["merge-tree", "--write-tree", parent, branchTip]);
    const replayTree = (replay.stdout || "").split(/\r?\n/)[0].trim();
    if (replay.status === 1 && /^[0-9a-f]{40,64}$/.test(replayTree)) {
      throw new Error(
        `recordMerge: replaying "${branch}" onto the parent of ${candidateLabel} conflicts — ` +
          `it does not reproduce that commit on ${where}`,
      );
    }
    if (!replay.ok || !/^[0-9a-f]{40,64}$/.test(replayTree)) {
      throw new Error(
        "recordMerge: the replay (git merge-tree --write-tree) could not be run — refusing to record a merge " +
          `that was not verified${replay.stderr ? `: ${replay.stderr.trim().split(/\r?\n/)[0]}` : ""} (needs git 2.38 or newer)`,
      );
    }
    if (replayTree === parentTree) {
      throw new Error(
        `recordMerge: replaying "${branch}" onto the parent of ${candidateLabel} changes nothing — ` +
          `that parent on ${where} already holds the whole branch, so the merge is an earlier commit. ` +
          "Name it with --commit <sha>",
      );
    }
    if (replayTree !== candidateTree) {
      throw new Error(
        `recordMerge: replaying "${branch}" (${branchTip.slice(0, 12)}) onto the parent of ${candidateLabel} ` +
          `does not reproduce that commit's tree on ${where} — it is not a merge of this branch as it stands. ` +
          "Name the merge commit with --commit <sha>, or, if the branch changed after the merge or was merged only in part, " +
          `close with: record-merge ${id} --none --reason "<text>"`,
      );
    }

    // 5. No other mission already records that commit.
    const all = this.listAllMissions();
    for (const state of STATES) {
      for (const other of all[state] || []) {
        const ofm = other.frontmatter || {};
        if (ofm.id === fm.id) continue;
        if (ofm.merge && typeof ofm.merge === "object" && ofm.merge.commit === candidate) {
          throw new Error(
            `recordMerge: mission ${ofm.id} already records commit ${candidate.slice(0, 12)} as its merge — one commit, one mission`,
          );
        }
      }
    }

    const merge = {
      merged: true,
      commit: candidate,
      branch_tip: branchTip,
      integration_branch: integrationBranch,
      merged_at: new Date().toISOString(),
    };
    this._writeMergeBlock(m, merge);
    return { path: m.path, merge };
  }

  // recordNoMerge(id, reason) records that the mission left review without a
  // merge (C3). The reason is required; nothing is asked of git.
  recordNoMerge(id, reason) {
    if (typeof reason !== "string" || reason.trim() === "") {
      throw new Error("recordNoMerge: a non-empty reason is required");
    }
    const m = this.readMission(id);
    const merge = { merged: false, reason: reason.trim() };
    this._writeMergeBlock(m, merge);
    return { path: m.path, merge };
  }

  _writeMergeBlock(m, merge) {
    const frontmatter = { ...m.frontmatter, merge, updated: todayIso() };
    this._writeFile(m.path, { frontmatter, body: m.body });
  }

  // Runs git, never throws: { ok, status, stdout, stderr }.
  _git(cwd, args) {
    const r = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
    return {
      ok: !r.error && r.status === 0,
      status: r.error ? null : r.status,
      stdout: r.stdout || "",
      stderr: r.stderr || (r.error ? String(r.error.message) : ""),
    };
  }

  // The main checkout — where project config lives — for a tracker that may
  // be rooted in a linked worktree.
  _projectRoot(gitRoot) {
    const r = this._git(gitRoot, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    const common = r.ok ? r.stdout.trim() : "";
    if (common && path.basename(common) === ".git") return path.dirname(common);
    return gitRoot;
  }

  // ── Internal write path ────────────────────────────────────────────────

  _writeFile(filePath, { frontmatter, body }) {
    const validation = schema.validateFrontmatter(frontmatter);
    if (!validation.valid) {
      throw new Error(
        `mission-tracker: refusing to write invalid frontmatter to ${filePath}:\n  - ` +
          validation.errors.join("\n  - "),
      );
    }
    const fmText = parser.serializeFrontmatter(frontmatter);
    const text = `---\n${fmText}\n---\n\n${body || ""}`;
    fs.writeFileSync(filePath, text);
  }

  _activeMissionPath() {
    return path.join(path.dirname(this.root), "active-mission");
  }

  _gitRoot() {
    if (this._gitRootCache !== undefined) return this._gitRootCache;
    this._gitRootCache = findGitRoot(this.root) || null;
    return this._gitRootCache;
  }
}

module.exports = {
  MissionTracker,
  // Re-export for tests and callers that want the constants directly.
  STATES,
  TRANSITIONS,
};
