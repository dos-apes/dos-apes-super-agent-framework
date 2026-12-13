"use strict";
//
// review-target.test.js — M-0014 Part B: one resolver (lib/review-target.js)
// for "which mission file, which head", used by codex-review.js,
// codex-review-loop.js and log-verification.js.
//
//   B1  mission lookup: invoking worktree's planning dir, then project root
//   B2  review head: workspace.branch → declared worktree root → project
//       root HEAD; a recorded merge → the integration branch
//   B3  the declared worktree path is validated; a plain directory is not a
//       worktree; anything else degrades to the project root with a warning
//   B4  the loop's fixer-progress check reads the head B2 returns
//   B5  codex state and verification log go to the mission copy B1 found
//   B6  working-tree settings and contract come from the invoking worktree
//   B7  every review record carries mission_source and head_source
//
// Fixtures are real git repositories with real `git worktree` checkouts in a
// temp directory. Reviewer and fixer are fakes on PATH; no real CLI is called.
//
// Run:  node framework/scripts/review-target.test.js
//

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const h = require("./fixtures/codex-review/harness.js");

const LIB = path.join(__dirname, "..", "lib", "review-target.js");
const LIB_DIR = path.join(__dirname, "..", "lib");
const LOOP_SCRIPT = path.join(__dirname, "codex-review-loop.js");
const LOG_SCRIPT = path.join(__dirname, "log-verification.js");
const FAKE_CLAUDE = path.join(__dirname, "fixtures", "codex-review", "fake-claude.js");

const ID = "M-0050";
const BRANCH = "feat/m-0050-wt";
const WT_REL = `.worktrees/${ID}`;

let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    process.stdout.write(`  ✓ ${name}\n`);
  } catch (err) {
    failed++;
    failures.push({ name, err });
    process.stdout.write(`  ✗ ${name}\n`);
  }
}

function group(name, fn) {
  process.stdout.write(`\n${name}\n`);
  fn();
}

const lib = () => require(LIB);

// ─── Fixture ────────────────────────────────────────────────────────────────

function missionText({ id = ID, state = "doing", branch = BRANCH, worktree = WT_REL, marker, extra = [] }) {
  return [
    "---",
    `id: ${id}`,
    "schema_version: 2",
    "title: review target fixture",
    `state: ${state}`,
    "created: 2026-12-05",
    "updated: 2026-12-05",
    "workspace:",
    `  branch: ${branch}`,
    `  worktree: ${worktree}`,
    ...extra,
    "---",
    "",
    "## Context",
    "",
    marker,
    "",
    "## Workpad",
    "",
  ].join("\n");
}

function writeDosApes(dir, { config = {}, prompt, cacheModel } = {}) {
  const d = path.join(dir, ".dos-apes");
  fs.mkdirSync(d, { recursive: true });
  const cfg = { enabled: true, timeout_seconds: 60, ...config };
  fs.writeFileSync(path.join(d, "codex-review-config.json"), JSON.stringify(cfg, null, 2));
  fs.writeFileSync(path.join(d, "codex-review-prompt.md"), prompt);
  fs.writeFileSync(path.join(d, "codex-review-schema.json"), h.DEFAULT_SCHEMA);
  if (cacheModel) {
    fs.writeFileSync(path.join(d, "codex-capabilities.json"), JSON.stringify({
      provider: "codex", model: cacheModel, supports_output_schema: true,
      verified_at: new Date().toISOString(),
    }));
  }
}

// Project:
//   main:    initial.txt (+ the mission file, marker ROOT_COPY_MARK, when
//            missionAt is "both")
//   BRANCH:  + feature.txt (BRANCH_CHANGE_MARK) (+ the mission file, marker
//            WT_COPY_MARK, when missionAt is "both" or "worktree")
//   root checkout stays on main; .worktrees/M-0050 is a worktree on BRANCH
//   .dos-apes/ is ignored: each checkout has its own untracked copy
//
// options:
//   missionAt       "both" (default) | "worktree" | "root" | "none"
//   state           mission state directory (default "doing")
//   declaredBranch  workspace.branch written to the mission (default BRANCH)
//   declaredWorktree workspace.worktree written to the mission
//   worktree        true (default) | false | "detached"
//   extra           extra frontmatter lines for every mission copy
//   rootConfig      reviewer config overrides for the root checkout
//   wtDosApes       { config, prompt } for the worktree's own .dos-apes/, or
//                   null (default) for none
//   model           model the capability cache is valid for
function makeWt(options = {}) {
  const root = h.mkdtemp("review-target-test-");
  const at = options.missionAt || "both";
  const state = options.state || "doing";
  const missionRel = path.join(".planning", "missions", state, `${ID}-fixture.md`);
  const text = (marker) => missionText({
    state,
    branch: options.declaredBranch || BRANCH,
    worktree: options.declaredWorktree || WT_REL,
    marker,
    extra: options.extra || [],
  });
  const writeMission = (dir, marker) => {
    fs.mkdirSync(path.dirname(path.join(dir, missionRel)), { recursive: true });
    fs.writeFileSync(path.join(dir, missionRel), text(marker));
  };

  h.git(root, "init", "-q", "--initial-branch=main");
  h.git(root, "config", "user.email", "test@test.local");
  h.git(root, "config", "user.name", "test");
  h.git(root, "config", "core.autocrlf", "false");
  fs.writeFileSync(path.join(root, ".gitignore"),
    ".worktrees/\n.dos-apes/\nscripts/\nlib/\nreview-out.json\n.planning/active-mission\n");
  fs.writeFileSync(path.join(root, "initial.txt"), "initial\n");
  if (at === "both") writeMission(root, "ROOT_COPY_MARK");
  // options.trackAtBase: names under .dos-apes/ committed on main (the
  // directory is otherwise ignored), prompt marked BASE_PROMPT_MARK.
  if (options.trackAtBase && options.trackAtBase.length) {
    writeDosApes(root, { prompt: "BASE_PROMPT_MARK\n{{MISSION_CONTEXT}}\n{{DIFF}}\n" });
    for (const name of options.trackAtBase) {
      h.git(root, "add", "-f", "--", path.join(".dos-apes", name));
    }
  }
  h.git(root, "add", "-A");
  h.git(root, "commit", "-q", "-m", "initial");
  const baseSha = h.git(root, "rev-parse", "HEAD");

  h.git(root, "checkout", "-q", "-b", BRANCH);
  fs.writeFileSync(path.join(root, "feature.txt"), "BRANCH_CHANGE_MARK\n");
  if (at === "both" || at === "worktree") writeMission(root, "WT_COPY_MARK");
  h.git(root, "add", "-A");
  h.git(root, "commit", "-q", "-m", "mission work");
  const branchSha = h.git(root, "rev-parse", "HEAD");
  h.git(root, "checkout", "-q", "main");

  const wt = path.join(root, ".worktrees", ID);
  if (options.worktree === "detached") {
    h.git(root, "worktree", "add", "-q", "--detach", wt, branchSha);
  } else if (options.worktree !== false) {
    h.git(root, "worktree", "add", "-q", wt, BRANCH);
  }

  if (at === "root") writeMission(root, "ROOT_COPY_MARK"); // untracked, root only

  const model = options.model || "gpt-6.1-sol";
  writeDosApes(root, {
    config: options.rootConfig || {},
    prompt: "ROOT_PROMPT_MARK\n{{MISSION_CONTEXT}}\n{{DIFF}}\n",
    cacheModel: model,
  });
  if (options.wtDosApes) writeDosApes(wt, options.wtDosApes);

  return {
    root, wt, baseSha, branchSha,
    rootMission: path.join(root, missionRel),
    wtMission: path.join(wt, missionRel),
    rootLog: path.join(root, ".planning", "missions", state, ID, "verification.jsonl"),
    wtLog: path.join(wt, ".planning", "missions", state, ID, "verification.jsonl"),
  };
}

function review(proj, cwd, opts = {}) {
  const fake = h.installFakeReviewer("codex");
  const args = opts.noMission ? [] : ["--mission", ID];
  const res = h.runReview(proj, { fakes: [fake], cwd, ...opts, args: [...args, ...(opts.args || [])] });
  res.sent = h.readLog(fake.log).map((e) => e.stdin).join("\n");
  res.calls = h.readLog(fake.log);
  return res;
}

function readJsonl(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

function commitOn(dir, file, text, message) {
  fs.writeFileSync(path.join(dir, file), text);
  h.git(dir, "add", "--", file);
  h.git(dir, "commit", "-q", "-m", message);
  return h.git(dir, "rev-parse", "HEAD");
}

// Stage the shipped scripts and lib at <root>/scripts and <root>/lib — the
// installed layout the loop resolves codex-review.js from.
function stageFramework(root) {
  const scripts = path.join(root, "scripts");
  const libDir = path.join(root, "lib");
  fs.mkdirSync(scripts, { recursive: true });
  fs.mkdirSync(libDir, { recursive: true });
  for (const f of fs.readdirSync(__dirname)) {
    if (f.endsWith(".js") && !f.endsWith(".test.js")) {
      fs.copyFileSync(path.join(__dirname, f), path.join(scripts, f));
    }
  }
  for (const f of fs.readdirSync(LIB_DIR)) {
    if (f.endsWith(".js") && !f.endsWith(".test.js")) {
      fs.copyFileSync(path.join(LIB_DIR, f), path.join(libDir, f));
    }
  }
}

// A fake `claude` on PATH. Returns { dir, log, env } — env must be merged into
// the loop's environment (it carries the preload on Windows).
let fakeClaudeDir = null;
function installFakeClaude() {
  if (!fakeClaudeDir) {
    fakeClaudeDir = h.mkdtemp("fake-claude-");
    if (h.IS_WINDOWS) {
      fs.copyFileSync(process.execPath, path.join(fakeClaudeDir, "claude.exe"));
    } else {
      const shim = path.join(fakeClaudeDir, "claude");
      fs.writeFileSync(shim, `#!/bin/sh\nexec "${process.execPath}" "${FAKE_CLAUDE}" "$@"\n`);
      fs.chmodSync(shim, 0o755);
    }
  }
  const log = path.join(h.mkdtemp("fake-claude-log-"), "claude.jsonl");
  const env = { FAKE_CLAUDE_LOG: log };
  if (h.IS_WINDOWS) env.NODE_OPTIONS = `--require "${FAKE_CLAUDE.replace(/\\/g, "/")}"`;
  return { dir: fakeClaudeDir, log, env };
}

function runLoop(proj, cwd, { args = [], env = {}, pathDirs = [], mission = true } = {}) {
  const fake = h.installFakeReviewer("codex");
  const PATH = [fake.dir, ...pathDirs, h.pathWithoutRealReviewers()].join(path.delimiter);
  const res = spawnSync(process.execPath, [LOOP_SCRIPT, ...(mission ? ["--mission", ID] : []), "--base", "main", ...args], {
    cwd,
    env: { ...process.env, FAKE_REVIEWER_LOG: fake.log, ...env, PATH },
    encoding: "utf8",
    timeout: 240000,
  });
  res.json = null;
  try { res.json = JSON.parse((res.stdout || "").trim().split(/\r?\n/).pop()); } catch (_) { /* none */ }
  res.calls = h.readLog(fake.log);
  return res;
}

const HIGH_FINDING = JSON.stringify({
  verdict: "revise",
  confidence: 0.8,
  summary: "one high finding",
  findings: [{
    severity: "high",
    category: "correctness",
    file: "feature.txt",
    line_range: { start: 1, end: 1 },
    explanation: "example finding",
    suggested_fix: null,
  }],
});

const REVIEW_SCRIPT_PATH = path.join(__dirname, "codex-review.js");

const MERGE_BLOCK = (commit, tip) => [
  "merge:",
  "  merged: true",
  `  commit: ${commit}`,
  `  branch_tip: ${tip}`,
  "  integration_branch: main",
  "  merged_at: 2026-12-05T10:00:00Z",
];

// ─── B1 ─────────────────────────────────────────────────────────────────────

group("B1 — mission lookup: invoking worktree first, then the project root", () => {
  test("a mission that exists only on its branch is found from that worktree", () => {
    const proj = makeWt({ missionAt: "worktree" });
    const res = review(proj, proj.wt);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.mission_source, "invoking-worktree");
    assert.ok(res.sent.includes("WT_COPY_MARK"), "the worktree's mission text was not sent");
  });

  test("the same mission is not found from the main checkout (exit 2)", () => {
    const proj = makeWt({ missionAt: "worktree" });
    const res = review(proj, proj.root);
    assert.strictEqual(res.status, 2, h.describe(res));
  });

  test("mission in both checkouts: the worktree's copy is used from the worktree", () => {
    const proj = makeWt({ missionAt: "both" });
    const res = review(proj, proj.wt);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.mission_source, "invoking-worktree");
    // The mission context precedes the diff in the prompt; the diff itself
    // legitimately shows the root's text as a removed line.
    const context = res.sent.split("diff --git")[0];
    assert.ok(context.includes("WT_COPY_MARK"));
    assert.ok(!context.includes("ROOT_COPY_MARK"), "the main checkout's mission copy was sent");
  });

  test("mission in both checkouts: the root's copy is used from the main checkout", () => {
    const proj = makeWt({ missionAt: "both" });
    const res = review(proj, proj.root);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.mission_source, "project-root");
    assert.ok(res.sent.includes("ROOT_COPY_MARK"));
  });

  test("mission only in the main checkout: found from the worktree via the project root", () => {
    const proj = makeWt({ missionAt: "root" });
    const res = review(proj, proj.wt);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.mission_source, "project-root");
    assert.ok(res.sent.includes("ROOT_COPY_MARK"));
  });

  test("findMission: legacy <id>.md and <id>_<slug>.md names are found in either tree", () => {
    const { findMission } = lib();
    const proj = makeWt({ missionAt: "none" });
    for (const [dir, name, source] of [
      [proj.wt, `${ID}.md`, "invoking-worktree"],
      [proj.root, `${ID}_legacy.md`, "project-root"],
    ]) {
      const file = path.join(dir, ".planning", "missions", "doing", name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, missionText({ marker: "LEGACY" }));
      const found = findMission({ id: ID, invokingRoot: proj.wt, projectRoot: proj.root });
      assert.strictEqual(found.mission_source, source);
      assert.strictEqual(found.mission.legacy, true);
      assert.strictEqual(found.mission.state, "doing");
      fs.unlinkSync(file);
    }
  });

  test("findMission: unknown mission → null, source \"none\"", () => {
    const { findMission } = lib();
    const proj = makeWt({ missionAt: "both" });
    assert.deepStrictEqual(
      findMission({ id: "M-0999", invokingRoot: proj.wt, projectRoot: proj.root }),
      { mission: null, mission_source: "none" });
  });

  test("findMission: a duplicate in the worktree's tree warns and falls through to the root", () => {
    const { findMission } = lib();
    const proj = makeWt({ missionAt: "both" });
    const dup = path.join(proj.wt, ".planning", "missions", "review", `${ID}-fixture.md`);
    fs.mkdirSync(path.dirname(dup), { recursive: true });
    fs.writeFileSync(dup, missionText({ state: "review", marker: "DUP" }));
    const warnings = [];
    const found = findMission({ id: ID, invokingRoot: proj.wt, projectRoot: proj.root, warn: (m) => warnings.push(m) });
    assert.strictEqual(found.mission_source, "project-root");
    assert.strictEqual(warnings.length, 1);
    // M-0021 C: one number in two files is refused before the per-id lookup.
    assert.ok(/is used by two mission files/.test(warnings[0]), warnings[0]);
  });
});

// ─── B2 ─────────────────────────────────────────────────────────────────────

group("B2 — review head", () => {
  test("workspace.branch resolves: it is the head, from either checkout", () => {
    const proj = makeWt({ missionAt: "both" });
    for (const cwd of [proj.root, proj.wt]) {
      const res = review(proj, cwd);
      assert.strictEqual(res.status, 0, h.describe(res));
      assert.strictEqual(res.record.head_source, "workspace-branch");
      assert.ok(res.sent.includes("BRANCH_CHANGE_MARK"));
    }
  });

  test("resolveReviewHead reports the branch name and where to re-read it", () => {
    const { resolveReviewTarget, readHeadSha } = lib();
    const proj = makeWt({ missionAt: "both" });
    const target = resolveReviewTarget({ missionId: ID, invokingRoot: proj.root, projectRoot: proj.root });
    assert.strictEqual(target.head, BRANCH);
    assert.strictEqual(target.head_source, "workspace-branch");
    assert.strictEqual(readHeadSha(target), proj.branchSha);
  });

  test("branch does not resolve, declared worktree is a worktree root: its HEAD is the head", () => {
    const proj = makeWt({ missionAt: "root", declaredBranch: "feat/never-created", worktree: "detached" });
    h.git(proj.root, "branch", "-q", "-D", BRANCH);
    const res = review(proj, proj.root);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.head_source, "declared-worktree");
    assert.ok(res.sent.includes("BRANCH_CHANGE_MARK"), "the worktree's commit was not the reviewed head");
  });

  test("neither resolves: the project root's HEAD is the head", () => {
    const proj = makeWt({ missionAt: "root", declaredBranch: "feat/never-created", worktree: false });
    h.git(proj.root, "checkout", "-q", "-b", "rootwork");
    commitOn(proj.root, "root-change.txt", "ROOT_HEAD_MARK\n", "root work");
    const res = review(proj, proj.root);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.head_source, "project-root");
    assert.ok(res.sent.includes("ROOT_HEAD_MARK"));
    assert.ok(!res.sent.includes("BRANCH_CHANGE_MARK"));
  });

  test("no --mission, from the main checkout: its HEAD, head_source \"invoking-checkout\"", () => {
    const proj = makeWt({ missionAt: "none" });
    h.git(proj.root, "checkout", "-q", "-b", "rootwork");
    commitOn(proj.root, "root-change.txt", "ROOT_HEAD_MARK\n", "root work");
    const res = review(proj, proj.root, { noMission: true });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.head_source, "invoking-checkout");
    assert.strictEqual(res.record.mission_source, "none");
    assert.ok(res.sent.includes("ROOT_HEAD_MARK"));
  });

  // F4: the main checkout sits on main (an empty diff); the worktree's HEAD
  // is what a review started there is about.
  test("no --mission, from a worktree: the WORKTREE's HEAD is reviewed", () => {
    const proj = makeWt({ missionAt: "none" });
    const res = review(proj, proj.wt, { noMission: true });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.notStrictEqual(res.json.skipped, true, h.describe(res));
    assert.strictEqual(res.record.head_source, "invoking-checkout");
    assert.strictEqual(res.record.mission_source, "none");
    assert.ok(res.sent.includes("BRANCH_CHANGE_MARK"));
  });

  test("no --mission, from a worktree subdirectory: still that worktree's HEAD", () => {
    const proj = makeWt({ missionAt: "none" });
    const sub = path.join(proj.wt, "sub");
    fs.mkdirSync(sub);
    const res = review(proj, sub, { noMission: true });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.head_source, "invoking-checkout");
    assert.ok(res.sent.includes("BRANCH_CHANGE_MARK"));
  });

  // S1: a recorded merge is not reviewable — review precedes merge — and a
  // merge block never changes which head or base is reviewed.
  function mergedProject({ at = "root" } = {}) {
    const proj = makeWt({ missionAt: at === "root" ? "none" : "both" });
    const squash = commitOn(proj.root, "feature.txt", "BRANCH_CHANGE_MARK\n", "squash of the mission");
    const file = at === "root" ? proj.rootMission : proj.wtMission;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, missionText({ marker: "MERGED_COPY", extra: MERGE_BLOCK(squash, proj.branchSha) }));
    return { ...proj, squash };
  }

  function assertAlreadyMerged(res, sha) {
    assert.strictEqual(res.status, 2, h.describe(res));
    assert.ok(res.stderr.includes(`already merged as ${sha}; review precedes merge`), res.stderr);
    assert.deepStrictEqual(res.calls, [], "the reviewer was called for a merged mission");
    assert.strictEqual(res.record, null, "a review record was written for a merged mission");
  }

  test("S1: a mission whose merge block says merged: true is not reviewable (exit 2)", () => {
    const proj = mergedProject();
    assertAlreadyMerged(review(proj, proj.root), proj.squash);
    assertAlreadyMerged(review(proj, proj.root, { base: proj.baseSha }), proj.squash);
  });

  test("S1: the same when only the worktree's copy records the merge, from either checkout", () => {
    const proj = mergedProject({ at: "worktree" });
    assertAlreadyMerged(review(proj, proj.wt), proj.squash);
  });

  test("S1: the same when only the main checkout's copy records it and the review starts in the worktree", () => {
    const proj = makeWt({ missionAt: "both" });
    const squash = commitOn(proj.root, "feature.txt", "BRANCH_CHANGE_MARK\n", "squash of the mission");
    fs.writeFileSync(proj.rootMission,
      missionText({ marker: "ROOT_COPY_MARK", extra: MERGE_BLOCK(squash, proj.branchSha) }));
    assertAlreadyMerged(review(proj, proj.wt), squash);
  });

  test("S1: merged: false does not block a review", () => {
    const proj = makeWt({ missionAt: "both", extra: ["merge:", "  merged: false", "  reason: superseded"] });
    const res = review(proj, proj.root);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.head_source, "workspace-branch");
  });

  test("S1: a merge block never changes the head or the base the resolver returns", () => {
    const { resolveReviewTarget } = lib();
    const proj = mergedProject();
    const target = resolveReviewTarget({ missionId: ID, invokingRoot: proj.root, projectRoot: proj.root });
    assert.strictEqual(target.head, BRANCH);
    assert.strictEqual(target.head_source, "workspace-branch");
    assert.ok(!("base_override" in target), "the resolver still overrides the base");
    assert.strictEqual(target.merged_as, proj.squash);
    const src = fs.readFileSync(path.join(LIB_DIR, "review-target.js"), "utf8")
      + fs.readFileSync(REVIEW_SCRIPT_PATH, "utf8");
    for (const gone of ["merge-commit", "merge-parent", "base_override"]) {
      assert.ok(!src.includes(gone), `${gone} is still in the runner or the resolver`);
    }
  });

  test("merged: false does not move the head off the mission branch", () => {
    const { resolveReviewTarget } = lib();
    const proj = makeWt({ missionAt: "none" });
    fs.mkdirSync(path.dirname(proj.rootMission), { recursive: true });
    fs.writeFileSync(proj.rootMission, missionText({
      marker: "x", extra: ["merge:", "  merged: false", "  reason: abandoned"],
    }));
    const target = resolveReviewTarget({ missionId: ID, invokingRoot: proj.root, projectRoot: proj.root });
    assert.strictEqual(target.head_source, "workspace-branch");
  });
});

// ─── B3 ─────────────────────────────────────────────────────────────────────

group("B3 — the declared worktree path", () => {
  test("checkDeclaredWorktree accepts a real worktree root", () => {
    const { checkDeclaredWorktree, samePath } = lib();
    const proj = makeWt({ missionAt: "none" });
    const check = checkDeclaredWorktree(WT_REL, proj.root);
    assert.strictEqual(check.ok, true, JSON.stringify(check));
    assert.ok(samePath(check.abs, proj.wt));
  });

  test("checkDeclaredWorktree refuses malformed paths", () => {
    const { checkDeclaredWorktree } = lib();
    const proj = makeWt({ missionAt: "none" });
    const outside = h.mkdtemp("review-target-outside-");
    for (const bad of [
      outside,                       // absolute
      "/etc",                        // absolute, POSIX
      "C:/Windows",                  // absolute, drive letter
      "C:relative",                  // drive-relative
      "\\\\server\\share",           // UNC
      "../elsewhere",                // escapes the root
      `.worktrees/../.worktrees/${ID}`, // ".." segment that still lands inside
      ".worktrees/M 0050",           // space
      ".worktrees/M-0050;x",         // shell metacharacter
      ".worktrees\\M-0050",          // backslash
      ".",                           // the project root itself
      "",
      null,
      42,
    ]) {
      const check = checkDeclaredWorktree(bad, proj.root);
      assert.strictEqual(check.ok, false, `accepted ${JSON.stringify(bad)}`);
      assert.ok(typeof check.reason === "string" && check.reason.length > 0);
    }
  });

  test("checkDeclaredWorktree: a plain directory is not a worktree", () => {
    const { checkDeclaredWorktree } = lib();
    const proj = makeWt({ missionAt: "none", worktree: false });
    fs.mkdirSync(proj.wt, { recursive: true });
    fs.writeFileSync(path.join(proj.wt, "file.txt"), "just a directory\n");
    const check = checkDeclaredWorktree(WT_REL, proj.root);
    assert.strictEqual(check.ok, false);
    assert.ok(/plain directory/.test(check.reason), check.reason);
  });

  test("checkDeclaredWorktree: a subdirectory of a worktree is not its root", () => {
    const { checkDeclaredWorktree } = lib();
    const proj = makeWt({ missionAt: "none" });
    fs.mkdirSync(path.join(proj.wt, "sub"));
    assert.strictEqual(checkDeclaredWorktree(`${WT_REL}/sub`, proj.root).ok, false);
  });

  test("checkDeclaredWorktree: another repository at that path is not a worktree of this one", () => {
    const { checkDeclaredWorktree } = lib();
    const proj = makeWt({ missionAt: "none", worktree: false });
    fs.mkdirSync(proj.wt, { recursive: true });
    h.git(proj.wt, "init", "-q", "--initial-branch=main");
    const check = checkDeclaredWorktree(WT_REL, proj.root);
    assert.strictEqual(check.ok, false);
    assert.ok(/different repository/.test(check.reason), check.reason);
  });

  test("checkDeclaredWorktree: a path that does not exist", () => {
    const { checkDeclaredWorktree } = lib();
    const proj = makeWt({ missionAt: "none", worktree: false });
    assert.strictEqual(checkDeclaredWorktree(WT_REL, proj.root).ok, false);
  });

  test("review: a plain directory at the declared path degrades to the project root, with a warning", () => {
    const proj = makeWt({ missionAt: "root", declaredBranch: "feat/never-created", worktree: false });
    fs.mkdirSync(proj.wt, { recursive: true });
    h.git(proj.root, "checkout", "-q", "-b", "rootwork");
    commitOn(proj.root, "root-change.txt", "ROOT_HEAD_MARK\n", "root work");
    const res = review(proj, proj.root);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.head_source, "project-root");
    assert.ok(/declared worktree .*plain directory.*project root/.test(res.stderr), res.stderr);
  });

  test("review: an escaping declared path degrades to the project root, with a warning", () => {
    const proj = makeWt({
      missionAt: "root", declaredBranch: "feat/never-created", declaredWorktree: "../outside", worktree: false,
    });
    h.git(proj.root, "checkout", "-q", "-b", "rootwork");
    commitOn(proj.root, "root-change.txt", "ROOT_HEAD_MARK\n", "root work");
    const res = review(proj, proj.root);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.head_source, "project-root");
    assert.ok(/declared worktree .*"\.\.\/outside"/.test(res.stderr), res.stderr);
  });
});

// ─── B4 ─────────────────────────────────────────────────────────────────────

group("B4 — the loop's fixer-progress check reads the resolved head", () => {
  function loopProject() {
    const proj = makeWt({ missionAt: "both" });
    stageFramework(proj.root);
    return proj;
  }

  test("a fix committed on the mission branch counts as progress (main checkout HEAD never moves)", () => {
    const proj = loopProject();
    const claude = installFakeClaude();
    const rootHead = h.git(proj.root, "rev-parse", "HEAD");
    const res = runLoop(proj, proj.root, {
      args: ["--max-iterations", "3"],
      pathDirs: [claude.dir],
      env: {
        ...claude.env,
        FAKE_CLAUDE_COMMIT_IN: proj.wt,
        FAKE_REVIEWER_MODE: "revise-once",
        FAKE_REVIEWER_RESPONSE: HIGH_FINDING,
        FAKE_REVIEWER_STATE: path.join(h.mkdtemp("revise-once-"), "seen"),
      },
    });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(h.readLog(claude.log).length, 1, "the fake fixer was not run exactly once");
    assert.strictEqual(h.git(proj.root, "rev-parse", "HEAD"), rootHead, "the main checkout HEAD moved");
    assert.notStrictEqual(h.git(proj.root, "rev-parse", BRANCH), proj.branchSha, "the fixer did not commit");
    assert.strictEqual(res.json.state, "accepted", h.describe(res));
    assert.strictEqual(res.json.iteration, 2);
  });

  test("a fixer that commits nothing is still no-progress", () => {
    const proj = loopProject();
    const claude = installFakeClaude();
    const res = runLoop(proj, proj.root, {
      args: ["--max-iterations", "3"],
      pathDirs: [claude.dir],
      env: { ...claude.env, FAKE_REVIEWER_RESPONSE: HIGH_FINDING },
    });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(h.readLog(claude.log).length, 1);
    assert.strictEqual(res.json.state, "no-progress", h.describe(res));
  });

  test("a commit on the main checkout's branch does not count for a mission on another branch", () => {
    const proj = loopProject();
    const claude = installFakeClaude();
    const res = runLoop(proj, proj.root, {
      args: ["--max-iterations", "3"],
      pathDirs: [claude.dir],
      env: { ...claude.env, FAKE_CLAUDE_COMMIT_IN: proj.root, FAKE_REVIEWER_RESPONSE: HIGH_FINDING },
    });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.state, "no-progress", h.describe(res));
  });

  // F6: the fix step runs where the mission's work is.
  test("F6: the fixer runs in the mission's worktree; its commit lands on the mission branch", () => {
    const proj = loopProject();
    const claude = installFakeClaude();
    const rootHead = h.git(proj.root, "rev-parse", "HEAD");
    const res = runLoop(proj, proj.root, {
      args: ["--max-iterations", "3"],
      pathDirs: [claude.dir],
      env: {
        ...claude.env,
        FAKE_CLAUDE_COMMIT_IN: "@cwd",
        FAKE_REVIEWER_MODE: "revise-once",
        FAKE_REVIEWER_RESPONSE: HIGH_FINDING,
        FAKE_REVIEWER_STATE: path.join(h.mkdtemp("revise-once-"), "seen"),
      },
    });
    assert.strictEqual(res.status, 0, h.describe(res));
    const runs = h.readLog(claude.log);
    assert.strictEqual(runs.length, 1);
    assert.ok(lib().samePath(runs[0].cwd, proj.wt), `fixer cwd was ${runs[0].cwd}`);
    assert.strictEqual(h.git(proj.root, "rev-parse", "HEAD"), rootHead, "the fix landed on the main checkout's branch");
    assert.notStrictEqual(h.git(proj.root, "rev-parse", BRANCH), proj.branchSha, "the fix did not land on the mission branch");
    assert.strictEqual(res.json.state, "accepted", h.describe(res));
    assert.strictEqual(res.json.fix_cwd_source, "mission-worktree");
  });

  // T2: the mission's worktree must be on the reviewed branch.
  function wrongBranchLoop(prepare) {
    const proj = loopProject();
    prepare(proj);
    const claude = installFakeClaude();
    const before = h.git(proj.wt, "rev-parse", "HEAD");
    const res = runLoop(proj, proj.root, {
      args: ["--max-iterations", "3"],
      pathDirs: [claude.dir],
      env: { ...claude.env, FAKE_CLAUDE_COMMIT_IN: "@cwd", FAKE_REVIEWER_RESPONSE: HIGH_FINDING },
    });
    assert.deepStrictEqual(h.readLog(claude.log), [], "the fixer was run");
    assert.strictEqual(h.git(proj.wt, "rev-parse", "HEAD"), before, "the worktree was changed");
    assert.strictEqual(res.json.state, "no-progress", h.describe(res));
    assert.strictEqual(res.json.iteration, 1);
    return res;
  }

  test("T2: the mission worktree is on another branch — the fixer is not run; both branches are named", () => {
    const res = wrongBranchLoop((proj) => h.git(proj.wt, "checkout", "-q", "-b", "feat/elsewhere"));
    assert.ok(res.json.message.includes("feat/elsewhere"), res.json.message);
    assert.ok(res.json.message.includes(BRANCH), res.json.message);
  });

  test("T2: the mission worktree is detached — the fixer is not run", () => {
    const res = wrongBranchLoop((proj) => h.git(proj.wt, "checkout", "-q", "--detach"));
    assert.ok(/detached/.test(res.json.message), res.json.message);
    assert.ok(res.json.message.includes(BRANCH), res.json.message);
  });

  test("S3: no worktree for the mission — the fixer runs in the invoking checkout", () => {
    const proj = makeWt({ missionAt: "root", worktree: false });
    stageFramework(proj.root);
    const claude = installFakeClaude();
    const res = runLoop(proj, proj.root, {
      args: ["--max-iterations", "3"],
      pathDirs: [claude.dir],
      env: { ...claude.env, FAKE_REVIEWER_RESPONSE: HIGH_FINDING },
    });
    assert.strictEqual(res.status, 0, h.describe(res));
    const runs = h.readLog(claude.log);
    assert.strictEqual(runs.length, 1);
    assert.ok(lib().samePath(runs[0].cwd, proj.root), `fixer cwd was ${runs[0].cwd}`);
    assert.strictEqual(res.json.fix_cwd_source, "invoking-checkout");
  });

  // S3: the checkout whose HEAD is under review is where the fix belongs.
  test("S3: a no-mission loop started in a worktree — the fix lands on that worktree's branch and counts as progress", () => {
    const proj = makeWt({ missionAt: "none" });
    stageFramework(proj.root);
    const claude = installFakeClaude();
    const rootHead = h.git(proj.root, "rev-parse", "HEAD");
    const res = runLoop(proj, proj.wt, {
      mission: false,
      args: ["--max-iterations", "3"],
      pathDirs: [claude.dir],
      env: {
        ...claude.env,
        FAKE_CLAUDE_COMMIT_IN: "@cwd",
        FAKE_REVIEWER_MODE: "revise-once",
        FAKE_REVIEWER_RESPONSE: HIGH_FINDING,
        FAKE_REVIEWER_STATE: path.join(h.mkdtemp("revise-once-"), "seen"),
      },
    });
    assert.strictEqual(res.status, 0, h.describe(res));
    const runs = h.readLog(claude.log);
    assert.strictEqual(runs.length, 1);
    assert.ok(lib().samePath(runs[0].cwd, proj.wt), `fixer cwd was ${runs[0].cwd}`);
    assert.strictEqual(h.git(proj.root, "rev-parse", "HEAD"), rootHead, "the fix landed in the main checkout");
    assert.notStrictEqual(h.git(proj.root, "rev-parse", BRANCH), proj.branchSha, "the fix did not land on the worktree's branch");
    assert.strictEqual(res.json.state, "accepted", h.describe(res));
    assert.strictEqual(res.json.iteration, 2);
    assert.strictEqual(res.json.fix_cwd_source, "invoking-checkout");
  });

  test("S3: resolveFixCwd never names the main checkout unless it is the invoking one", () => {
    const { resolveFixCwd, samePath } = lib();
    const proj = makeWt({ missionAt: "root", worktree: false });
    const elsewhere = path.join(proj.root, ".worktrees", "other");
    h.git(proj.root, "worktree", "add", "-q", "--detach", elsewhere, proj.branchSha);
    for (const missionId of [null, ID, "M-9999"]) {
      const got = resolveFixCwd({ missionId, invokingRoot: elsewhere, projectRoot: proj.root });
      assert.strictEqual(got.fix_cwd_source, "invoking-checkout", String(missionId));
      assert.ok(samePath(got.cwd, elsewhere), `${missionId}: ${got.cwd}`);
    }
  });

  test("F6: a declared worktree that is a plain directory is not used", () => {
    const { resolveFixCwd } = lib();
    const proj = makeWt({ missionAt: "root", worktree: false });
    fs.mkdirSync(path.join(proj.root, ".worktrees", ID), { recursive: true });
    const got = resolveFixCwd({ missionId: ID, invokingRoot: proj.root, projectRoot: proj.root });
    assert.strictEqual(got.fix_cwd_source, "invoking-checkout");
    assert.ok(lib().samePath(got.cwd, proj.root));
    const none = resolveFixCwd({ missionId: null, invokingRoot: proj.root, projectRoot: proj.root });
    assert.strictEqual(none.fix_cwd_source, "invoking-checkout");
  });

  test("reviewHeadSha (exported) follows the mission branch, not the checkout's HEAD", () => {
    const proj = makeWt({ missionAt: "both" });
    const { reviewHeadSha } = require(LOOP_SCRIPT);
    assert.strictEqual(typeof reviewHeadSha, "function", "codex-review-loop.js does not export reviewHeadSha");
    const opts = { missionId: ID, projectRoot: proj.root, invokingRoot: proj.root };
    assert.strictEqual(reviewHeadSha(opts), proj.branchSha);
    const next = commitOn(proj.wt, "fix.txt", "fix\n", "fix");
    assert.strictEqual(reviewHeadSha(opts), next);
  });
});

// ─── F1 ─────────────────────────────────────────────────────────────────────

group("F1 — a required review takes settings, prompt and schema from the base, or is refused", () => {
  const ALL = ["codex-review-config.json", "codex-review-prompt.md", "codex-review-schema.json"];
  const REQUIRED = ["codex:", "  required: true"];

  function assertRefused(res, names) {
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.strictEqual(res.json.refused, "required_base", h.describe(res));
    for (const name of names) {
      assert.ok(res.json.message.includes(`.dos-apes/${name}`), `${name} not named: ${res.json.message}`);
    }
    assert.ok(/integration branch/.test(res.json.message), res.json.message);
    assert.deepStrictEqual(res.calls, [], "the reviewer was called");
  }

  test("nothing tracked at the base: refused, all three files named", () => {
    const proj = makeWt({ missionAt: "both", extra: REQUIRED });
    assertRefused(review(proj, proj.root), ALL);
  });

  test("refused from the worktree too", () => {
    const proj = makeWt({ missionAt: "both", extra: REQUIRED });
    assertRefused(review(proj, proj.wt), ALL);
  });

  test("only the config is tracked: refused, the prompt and the schema named", () => {
    const proj = makeWt({ missionAt: "both", extra: REQUIRED, trackAtBase: [ALL[0]] });
    const res = review(proj, proj.root);
    assertRefused(res, [ALL[1], ALL[2]]);
    assert.ok(!res.json.message.includes(ALL[0]), res.json.message);
  });

  test("the prompt and the schema are tracked but not the config: refused, the config named", () => {
    const proj = makeWt({ missionAt: "both", extra: REQUIRED, trackAtBase: [ALL[1], ALL[2]] });
    assertRefused(review(proj, proj.root), [ALL[0]]);
  });

  test("all three tracked at the base: the review runs on them", () => {
    const proj = makeWt({ missionAt: "both", extra: REQUIRED, trackAtBase: ALL });
    for (const cwd of [proj.root, proj.wt]) {
      const res = review(proj, cwd);
      assert.strictEqual(res.status, 0, h.describe(res));
      assert.strictEqual(res.record.settings_source, "base");
      assert.strictEqual(res.record.contract_source, "base");
      assert.ok(res.sent.includes("BASE_PROMPT_MARK"));
    }
  });

  test("a non-boolean codex.required counts as required", () => {
    const proj = makeWt({ missionAt: "both", extra: ["codex:", "  required: yes please"] });
    assertRefused(review(proj, proj.root), ALL);
  });

  test("required only in the main checkout's copy: still refused from the worktree", () => {
    const proj = makeWt({ missionAt: "both" });
    const text = fs.readFileSync(proj.rootMission, "utf8").replace("\n---\n\n", "\ncodex:\n  required: true\n---\n\n");
    fs.writeFileSync(proj.rootMission, text);
    assertRefused(review(proj, proj.wt), ALL);
  });

  test("a mission that does not require L8, and a review without a mission, keep the fallback", () => {
    const proj = makeWt({ missionAt: "both" });
    const res = review(proj, proj.root);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.settings_source, "working-tree");
    const free = review(proj, proj.wt, { noMission: true });
    assert.strictEqual(free.status, 0, h.describe(free));
    assert.strictEqual(free.record.contract_source, "working-tree");
  });
});

// ─── S2 ─────────────────────────────────────────────────────────────────────

group("S2 — a required review's base is the integration branch only", () => {
  const ALL = ["codex-review-config.json", "codex-review-prompt.md", "codex-review-schema.json"];
  const REQUIRED = ["codex:", "  required: true"];
  const required = (options = {}) => makeWt({ missionAt: "both", extra: REQUIRED, trackAtBase: ALL, ...options });
  const projectConfig = (proj, value) => fs.writeFileSync(
    path.join(proj.root, ".dos-apes", "project-config.json"), JSON.stringify(value));

  test("the reviewer config's diff_base is ignored: no project config means main", () => {
    // diff_base names the branch's own tip; honoured, the diff would be empty.
    const proj = required({ rootConfig: { diff_base: BRANCH } });
    const res = review(proj, proj.root, { base: null });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.base_sha, proj.baseSha);
    assert.strictEqual(res.record.base_source, "default");
    assert.ok(res.sent.includes("BRANCH_CHANGE_MARK"));
  });

  test("the worktree's own diff_base is ignored too", () => {
    const proj = required({ wtDosApes: { config: { diff_base: BRANCH }, prompt: "x {{DIFF}}\n" } });
    const res = review(proj, proj.wt, { base: null });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.base_sha, proj.baseSha);
  });

  test("a configured integration_branch is the base (base_source integration_branch)", () => {
    const proj = required({ rootConfig: { diff_base: BRANCH } });
    projectConfig(proj, { integration_branch: "main" });
    const res = review(proj, proj.root, { base: null });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.base_source, "integration_branch");
    assert.strictEqual(res.record.base_sha, proj.baseSha);
  });

  test("--base naming the same commit as the integration branch is accepted", () => {
    const proj = required();
    for (const base of ["main", proj.baseSha]) {
      const res = review(proj, proj.root, { base });
      assert.strictEqual(res.status, 0, `${base}: ${h.describe(res)}`);
      assert.strictEqual(res.record.base_sha, proj.baseSha);
    }
  });

  test("--base naming another commit is refused, naming both", () => {
    const proj = required();
    h.git(proj.root, "branch", "feat/decoy", proj.branchSha);
    const res = review(proj, proj.root, { base: "feat/decoy" });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.strictEqual(res.json.refused, "base");
    assert.ok(res.json.message.includes("feat/decoy") && /\bmain\b/.test(res.json.message), res.json.message);
    assert.deepStrictEqual(res.calls, []);
  });

  test("--base that does not resolve is refused", () => {
    const proj = required();
    const res = review(proj, proj.root, { base: "no-such-ref" });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.strictEqual(res.json.refused, "base");
    assert.deepStrictEqual(res.calls, []);
  });

  test("the integration branch resolves nowhere: refused, naming both refs", () => {
    const proj = required();
    projectConfig(proj, { integration_branch: "nowhere" });
    for (const base of [null, "main"]) {
      const res = review(proj, proj.root, { base });
      assert.strictEqual(res.status, 1, h.describe(res));
      assert.strictEqual(res.json.refused, "integration_branch");
      assert.ok(/refs\/heads\/nowhere/.test(res.json.message) && /origin\/nowhere/.test(res.json.message), res.json.message);
      assert.deepStrictEqual(res.calls, []);
    }
  });

  test("required only in the main checkout's copy: the rule still applies from the worktree", () => {
    const proj = makeWt({ missionAt: "both", trackAtBase: ALL });
    const text = fs.readFileSync(proj.rootMission, "utf8").replace("\n---\n\n", "\ncodex:\n  required: true\n---\n\n");
    fs.writeFileSync(proj.rootMission, text);
    h.git(proj.root, "branch", "feat/decoy", proj.branchSha);
    const res = review(proj, proj.wt, { base: "feat/decoy" });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.strictEqual(res.json.refused, "base");
  });

  test("a mission that does not require L8, and a review without a mission, keep the current order", () => {
    const proj = makeWt({ missionAt: "both", rootConfig: { diff_base: "main" } });
    h.git(proj.root, "branch", "feat/decoy", proj.baseSha);
    const flagged = review(proj, proj.root, { base: "feat/decoy" });
    assert.strictEqual(flagged.status, 0, h.describe(flagged));
    assert.strictEqual(flagged.record.base_source, "flag");
    const viaConfig = review(proj, proj.root, { base: null });
    assert.strictEqual(viaConfig.status, 0, h.describe(viaConfig));
    assert.strictEqual(viaConfig.record.base_source, "diff_base");
    const free = review(proj, proj.wt, { noMission: true, base: "feat/decoy" });
    assert.strictEqual(free.status, 0, h.describe(free));
    assert.strictEqual(free.record.base_source, "flag");
  });
});

// ─── T1 ─────────────────────────────────────────────────────────────────────

group("T1 — a required review's branch comes only from the main checkout's copy", () => {
  const ALL = ["codex-review-config.json", "codex-review-prompt.md", "codex-review-schema.json"];
  const REQUIRED = ["codex:", "  required: true"];
  const dropWorkspace = (file) => fs.writeFileSync(file,
    fs.readFileSync(file, "utf8").replace(/workspace:\n  branch: .*\n  worktree: .*\n/, ""));

  function assertWorkspaceRefused(res) {
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.strictEqual(res.json.refused, "workspace", h.describe(res));
    assert.ok(/workspace/.test(res.json.message) && /main checkout/.test(res.json.message), res.json.message);
    assert.deepStrictEqual(res.calls, [], "the reviewer was called");
    assert.strictEqual(res.record, null);
  }

  test("the main checkout's copy has no workspace block: refused, saying it must be declared there", () => {
    const proj = makeWt({ missionAt: "both", extra: REQUIRED, trackAtBase: ALL });
    dropWorkspace(proj.rootMission);
    assert.ok(!/workspace:/.test(fs.readFileSync(proj.rootMission, "utf8")));
    assertWorkspaceRefused(review(proj, proj.wt));
  });

  test("the worktree's copy cannot supply a decoy branch in its place", () => {
    const proj = makeWt({ missionAt: "both", extra: REQUIRED, trackAtBase: ALL });
    dropWorkspace(proj.rootMission);
    h.git(proj.root, "branch", "feat/decoy", proj.baseSha);
    fs.writeFileSync(proj.wtMission,
      fs.readFileSync(proj.wtMission, "utf8").replace(`branch: ${BRANCH}`, "branch: feat/decoy"));
    assertWorkspaceRefused(review(proj, proj.wt));
  });

  test("required only in the main checkout's copy, which has no workspace: refused", () => {
    const proj = makeWt({ missionAt: "both", trackAtBase: ALL });
    dropWorkspace(proj.rootMission);
    fs.writeFileSync(proj.rootMission,
      fs.readFileSync(proj.rootMission, "utf8").replace("\n---\n\n", "\ncodex:\n  required: true\n---\n\n"));
    assertWorkspaceRefused(review(proj, proj.wt));
  });

  test("the main checkout's copy declares the workspace: its branch is reviewed", () => {
    const proj = makeWt({ missionAt: "both", extra: REQUIRED, trackAtBase: ALL });
    h.git(proj.root, "branch", "feat/decoy", proj.baseSha);
    fs.writeFileSync(proj.wtMission,
      fs.readFileSync(proj.wtMission, "utf8").replace(`branch: ${BRANCH}`, "branch: feat/decoy"));
    const res = review(proj, proj.wt);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.head_ref, BRANCH);
    assert.ok(res.sent.includes("BRANCH_CHANGE_MARK"));
  });

  test("a worktree-only required mission is unchanged", () => {
    const proj = makeWt({ missionAt: "worktree", extra: REQUIRED, trackAtBase: ALL });
    const res = review(proj, proj.wt);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.head_source, "workspace-branch");
  });

  test("a mission that does not require L8 is unchanged", () => {
    const proj = makeWt({ missionAt: "both" });
    dropWorkspace(proj.rootMission);
    const res = review(proj, proj.wt);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.head_source, "workspace-branch");
  });
});

// ─── T3 ─────────────────────────────────────────────────────────────────────

group("T3 — every review record carries head_sha and head_ref", () => {
  test("a mission review: the branch and its commit, on the record, the envelope and the L8 log", () => {
    const proj = makeWt({ missionAt: "both" });
    const res = review(proj, proj.root);
    assert.strictEqual(res.status, 0, h.describe(res));
    for (const where of [res.record, res.json]) {
      assert.strictEqual(where.head_sha, proj.branchSha);
      assert.strictEqual(where.head_ref, BRANCH);
    }
    const entry = readJsonl(proj.rootLog).filter((e) => e.details && e.details.head_source).pop();
    assert.ok(entry, "no L8 entry in the verification log");
    assert.strictEqual(entry.details.head_sha, proj.branchSha);
    assert.strictEqual(entry.details.head_ref, BRANCH);
  });

  test("no mission, from a worktree: that checkout's branch and commit", () => {
    const proj = makeWt({ missionAt: "none" });
    const res = review(proj, proj.wt, { noMission: true });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.head_sha, proj.branchSha);
    assert.strictEqual(res.record.head_ref, BRANCH);
  });

  test("a detached checkout: head_ref is HEAD, head_sha the commit", () => {
    const proj = makeWt({ missionAt: "none", worktree: "detached" });
    const res = review(proj, proj.wt, { noMission: true });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.head_sha, proj.branchSha);
    assert.strictEqual(res.record.head_ref, "HEAD");
  });
});

// ─── B5 ─────────────────────────────────────────────────────────────────────

group("B5 — codex state and verification log go to the mission copy that was found", () => {
  test("review from the worktree writes the codex block to the worktree's copy only", () => {
    const proj = makeWt({ missionAt: "both" });
    const rootBefore = fs.readFileSync(proj.rootMission, "utf8");
    const res = review(proj, proj.wt);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.ok(/last_verdict: accepted/.test(fs.readFileSync(proj.wtMission, "utf8")),
      "the worktree's mission copy has no codex block");
    assert.strictEqual(fs.readFileSync(proj.rootMission, "utf8"), rootBefore,
      "the main checkout's mission copy was written");
  });

  test("review from the worktree appends the L8 entry to the worktree copy's companion directory", () => {
    const proj = makeWt({ missionAt: "both" });
    const res = review(proj, proj.wt);
    assert.strictEqual(res.status, 0, h.describe(res));
    const entries = readJsonl(proj.wtLog);
    assert.strictEqual(entries.length, 1, `expected one entry in ${proj.wtLog}`);
    assert.strictEqual(entries[0].level, "L8");
    assert.strictEqual(entries[0].level_name, "Adversarial Review");
    assert.strictEqual(entries[0].outcome, "pass");
    assert.strictEqual(entries[0].details.mission_id, ID);
    assert.ok(!fs.existsSync(proj.rootLog), "the main checkout's companion directory was written");
  });

  test("the L8 entry never goes to whichever mission is active in the main checkout", () => {
    const proj = makeWt({ missionAt: "both" });
    stageFramework(proj.root); // installs scripts/log-verification.js, as a real project has
    const otherDir = path.join(proj.root, ".planning", "missions", "doing");
    fs.writeFileSync(path.join(otherDir, "M-0051-other.md"),
      missionText({ id: "M-0051", branch: "feat/m-0051", worktree: ".worktrees/M-0051", marker: "OTHER" }));
    fs.writeFileSync(path.join(proj.root, ".planning", "active-mission"), "M-0051\n");

    for (const cwd of [proj.root, proj.wt]) {
      const res = review(proj, cwd);
      assert.strictEqual(res.status, 0, h.describe(res));
    }
    assert.ok(!fs.existsSync(path.join(otherDir, "M-0051", "verification.jsonl")),
      "the L8 entry was appended to the active mission M-0051, not to the reviewed mission");
    assert.strictEqual(readJsonl(proj.rootLog).length, 1);
    assert.strictEqual(readJsonl(proj.wtLog).length, 1);
  });

  test("recordCodexReview({ mission }) writes to that copy's tree", () => {
    const { recordCodexReview } = require("./codex-review.js");
    const { findMission } = lib();
    const proj = makeWt({ missionAt: "both" });
    const found = findMission({ id: ID, invokingRoot: proj.wt, projectRoot: proj.root });
    const rootBefore = fs.readFileSync(proj.rootMission, "utf8");
    recordCodexReview({
      missionId: ID,
      mission: found.mission,
      review: { verdict: "revise", confidence: 0.5, findings: [{ severity: "high" }] },
      outputPath: path.join(proj.root, ".dos-apes", "codex-reviews", "r.json"),
      projectRoot: proj.root,
    });
    const text = fs.readFileSync(proj.wtMission, "utf8");
    assert.ok(/last_verdict: findings-reported/.test(text), text);
    assert.ok(/unresolved_findings: 1/.test(text));
    assert.ok(/last_review_path: \.dos-apes\/codex-reviews\/r\.json/.test(text));
    assert.strictEqual(fs.readFileSync(proj.rootMission, "utf8"), rootBefore);
    assert.strictEqual(readJsonl(proj.wtLog).length, 1);
  });

  test("loop from the worktree: the terminal codex state lands on the worktree's copy only", () => {
    const proj = makeWt({ missionAt: "both" });
    stageFramework(proj.root);
    const rootBefore = fs.readFileSync(proj.rootMission, "utf8");
    const res = runLoop(proj, proj.wt, { args: ["--no-fix"] });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.state, "accepted");
    assert.ok(/last_verdict: accepted/.test(fs.readFileSync(proj.wtMission, "utf8")));
    assert.strictEqual(fs.readFileSync(proj.rootMission, "utf8"), rootBefore,
      "the loop wrote the main checkout's mission copy");
  });

  test("loop from the worktree: codex.required on the worktree's copy blocks a skipped terminal", () => {
    // Only the branch's copy declares codex.required; L8 is disabled.
    const proj = makeWt({ missionAt: "worktree", extra: ["codex:", "  required: true"], rootConfig: { enabled: false } });
    stageFramework(proj.root);
    const res = runLoop(proj, proj.wt, { args: ["--no-fix"] });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.ok(/codex\.required: true/.test(res.stderr), res.stderr);
  });

  test("loop from the worktree: codex.required on the MAIN checkout's copy still blocks a skip when the branch's copy drops it", () => {
    const proj = makeWt({ missionAt: "both", rootConfig: { enabled: false } });
    // Only the main checkout's copy declares codex.required.
    fs.appendFileSync(proj.rootMission, "");
    const text = fs.readFileSync(proj.rootMission, "utf8").replace("\n---\n\n", "\ncodex:\n  required: true\n---\n\n");
    assert.ok(text.includes("required: true"), "fixture: frontmatter not patched");
    fs.writeFileSync(proj.rootMission, text);
    stageFramework(proj.root);
    const res = runLoop(proj, proj.wt, { args: ["--no-fix"] });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.ok(/codex\.required: true/.test(res.stderr), res.stderr);
  });

  test("runner from the worktree: --contract working-tree is refused when only the MAIN checkout's copy requires L8", () => {
    const proj = makeWt({ missionAt: "both" });
    const text = fs.readFileSync(proj.rootMission, "utf8").replace("\n---\n\n", "\ncodex:\n  required: true\n---\n\n");
    fs.writeFileSync(proj.rootMission, text);
    const res = review(proj, proj.wt, { args: ["--contract", "working-tree"] });
    assert.notStrictEqual(res.status, 0, h.describe(res));
    assert.deepStrictEqual(res.calls, [], "the reviewer was called with a branch-supplied contract");
    assert.ok(/required/.test(res.stderr + res.stdout), h.describe(res));
  });

  test("the branch's copy cannot repoint the review: the main checkout's workspace declaration wins", () => {
    const { resolveReviewTarget } = lib();
    const proj = makeWt({ missionAt: "both" });
    h.git(proj.root, "branch", "feat/decoy", proj.baseSha);
    const wtText = fs.readFileSync(proj.wtMission, "utf8").replace(`branch: ${BRANCH}`, "branch: feat/decoy");
    assert.ok(wtText.includes("feat/decoy"), "fixture: branch not patched");
    fs.writeFileSync(proj.wtMission, wtText);
    const warnings = [];
    const target = resolveReviewTarget({
      missionId: ID, invokingRoot: proj.wt, projectRoot: proj.root, warn: (m) => warnings.push(m),
    });
    assert.strictEqual(target.mission_source, "invoking-worktree");
    assert.strictEqual(target.head, BRANCH);
    assert.ok(warnings.some((w) => /workspace/.test(w) && /main checkout/.test(w)), warnings.join("\n"));
  });

  test("loop: a malformed codex.required (a string) blocks a skip, as it does in the runner", () => {
    const proj = makeWt({ missionAt: "worktree", extra: ["codex:", "  required: yes please"], rootConfig: { enabled: false } });
    stageFramework(proj.root);
    const res = runLoop(proj, proj.wt, { args: ["--no-fix"] });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.ok(/codex.required/.test(res.stderr), res.stderr);
  });

  function logVerification(cwd, summary) {
    return spawnSync(process.execPath, [LOG_SCRIPT, "L2", "pass", summary], { cwd, encoding: "utf8" });
  }

  test("log-verification.js from the worktree: its own active mission, its own copy", () => {
    const proj = makeWt({ missionAt: "both" });
    fs.writeFileSync(path.join(proj.wt, ".planning", "active-mission"), `${ID}\n`);
    const res = logVerification(proj.wt, "from worktree");
    assert.strictEqual(res.status, 0, res.stderr);
    assert.strictEqual(readJsonl(proj.wtLog).length, 1, res.stderr);
    assert.ok(!fs.existsSync(proj.rootLog));
  });

  test("log-verification.js from the worktree: falls back to the project root's active mission, still logs to the worktree's copy", () => {
    const proj = makeWt({ missionAt: "both" });
    fs.writeFileSync(path.join(proj.root, ".planning", "active-mission"), `${ID}\n`);
    const res = logVerification(proj.wt, "from worktree, root pointer");
    assert.strictEqual(res.status, 0, res.stderr);
    assert.strictEqual(readJsonl(proj.wtLog).length, 1, res.stderr);
    assert.ok(!fs.existsSync(proj.rootLog));
  });

  test("log-verification.js from the main checkout is unchanged", () => {
    const proj = makeWt({ missionAt: "both" });
    fs.writeFileSync(path.join(proj.root, ".planning", "active-mission"), `${ID}\n`);
    const res = logVerification(proj.root, "from root");
    assert.strictEqual(res.status, 0, res.stderr);
    const entries = readJsonl(proj.rootLog);
    assert.strictEqual(entries.length, 1);
    assert.deepStrictEqual(Object.keys(entries[0]),
      ["timestamp", "level", "level_name", "outcome", "duration_ms", "details", "summary", "source"]);
    // M-0019 A3: every new entry carries its source; a direct call is manual.
    assert.strictEqual(entries[0].source, "manual");
    assert.strictEqual(entries[0].level_name, "Unit Tests");
    assert.ok(!fs.existsSync(proj.wtLog));
  });
});

// ─── B6 ─────────────────────────────────────────────────────────────────────

group("B6 — working-tree settings and contract come from the invoking worktree", () => {
  test("from the worktree: its own prompt template is used, not the main checkout's", () => {
    const proj = makeWt({ wtDosApes: { prompt: "WT_PROMPT_MARK\n{{DIFF}}\n" } });
    const res = review(proj, proj.wt);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.contract_source, "working-tree");
    assert.ok(res.sent.includes("WT_PROMPT_MARK"), "the worktree's template was not used");
    assert.ok(!res.sent.includes("ROOT_PROMPT_MARK"), "the main checkout's template was used");
  });

  test("from the worktree: its own reviewer settings are used, not the main checkout's", () => {
    const proj = makeWt({
      model: "wt-model",
      rootConfig: { model: "root-model" },
      wtDosApes: { config: { model: "wt-model" }, prompt: "WT_PROMPT_MARK\n{{DIFF}}\n" },
    });
    const res = review(proj, proj.wt);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.settings_source, "working-tree");
    assert.strictEqual(res.record.model, "wt-model");
    assert.ok(res.calls[0].argv.includes("wt-model"), JSON.stringify(res.calls[0].argv));
  });

  test("from the worktree: its own enabled:false cannot turn L8 off when the main checkout enables it", () => {
    const proj = makeWt({ wtDosApes: { config: { enabled: false }, prompt: "x {{DIFF}}\n" } });
    const res = review(proj, proj.wt);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.notStrictEqual(res.json.skipped, true, "the reviewed branch disabled its own review");
    assert.strictEqual(res.calls.length, 1);
    assert.ok(/main checkout enables/.test(res.stderr), res.stderr);
  });

  test("from the worktree: an unparseable config of its own cannot turn L8 off either", () => {
    const proj = makeWt({ wtDosApes: { prompt: "x {{DIFF}}\n" } });
    fs.writeFileSync(path.join(proj.wt, ".dos-apes", "codex-review-config.json"), "{ not json");
    const res = review(proj, proj.wt);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.notStrictEqual(res.json.skipped, true);
    assert.strictEqual(res.calls.length, 1);
  });

  test("loop from the worktree: its own enabled:false cannot turn L8 off when the main checkout enables it", () => {
    const proj = makeWt({ wtDosApes: { config: { enabled: false }, prompt: "x {{DIFF}}" } });
    stageFramework(proj.root);
    const res = runLoop(proj, proj.wt, { args: ["--no-fix"] });
    assert.ok(!/"state":\s*"skipped"/.test(res.stdout), h.describe(res));
    assert.ok(/main checkout enables/.test(res.stderr), res.stderr);
  });

  test("from the main checkout: the main checkout's files are used", () => {
    const proj = makeWt({ wtDosApes: { prompt: "WT_PROMPT_MARK\n{{DIFF}}\n" } });
    const res = review(proj, proj.root);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.ok(res.sent.includes("ROOT_PROMPT_MARK"));
    assert.ok(!res.sent.includes("WT_PROMPT_MARK"));
  });

  test("a worktree with no .dos-apes/ of its own falls back to the main checkout's files", () => {
    const proj = makeWt({});
    assert.ok(!fs.existsSync(path.join(proj.wt, ".dos-apes")));
    const res = review(proj, proj.wt);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.ok(res.sent.includes("ROOT_PROMPT_MARK"));
  });

  test("loop from the worktree: the worktree's config decides enablement", () => {
    const proj = makeWt({
      rootConfig: { enabled: false },
      wtDosApes: { config: { enabled: true }, prompt: "WT_PROMPT_MARK\n{{DIFF}}\n" },
    });
    stageFramework(proj.root);
    const res = runLoop(proj, proj.wt, { args: ["--no-fix"] });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.state, "accepted", h.describe(res));
    assert.strictEqual(res.calls.length, 1);
    assert.ok(res.calls[0].stdin.includes("WT_PROMPT_MARK"));
  });

  test("preferInvoking: the invoking copy when present, else the project root's", () => {
    const { preferInvoking, samePath } = lib();
    const proj = makeWt({ wtDosApes: { prompt: "x" } });
    const rel = path.join(".dos-apes", "codex-review-prompt.md");
    assert.ok(samePath(preferInvoking(rel, proj.wt, proj.root), path.join(proj.wt, rel)));
    assert.ok(samePath(preferInvoking(rel, proj.root, proj.root), path.join(proj.root, rel)));
    fs.unlinkSync(path.join(proj.wt, rel));
    assert.ok(samePath(preferInvoking(rel, proj.wt, proj.root), path.join(proj.root, rel)));
  });
});

// ─── B7 ─────────────────────────────────────────────────────────────────────

group("B7 — every review record carries mission_source and head_source", () => {
  const SOURCES = {
    mission: ["invoking-worktree", "project-root", "none"],
    head: ["workspace-branch", "declared-worktree", "project-root", "invoking-checkout"],
  };

  test("the record file, the stdout envelope and the L8 log entry all carry both", () => {
    const proj = makeWt({ missionAt: "both" });
    const res = review(proj, proj.wt);
    assert.strictEqual(res.status, 0, h.describe(res));
    for (const carrier of [res.record, res.json, readJsonl(proj.wtLog)[0].details]) {
      assert.ok(SOURCES.mission.includes(carrier.mission_source), JSON.stringify(carrier));
      assert.ok(SOURCES.head.includes(carrier.head_source), JSON.stringify(carrier));
    }
    assert.strictEqual(res.record.mission_source, "invoking-worktree");
    assert.strictEqual(res.record.head_source, "workspace-branch");
  });

  test("a review without --mission carries both too", () => {
    const proj = makeWt({ missionAt: "none" });
    h.git(proj.root, "checkout", "-q", "-b", "rootwork");
    commitOn(proj.root, "root-change.txt", "x\n", "root work");
    const res = review(proj, proj.root, { noMission: true });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.mission_source, "none");
    assert.strictEqual(res.record.head_source, "invoking-checkout");
  });

  test("the lib ships: it and project-config.js are in the package files whitelist", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "package.json"), "utf8"));
    assert.ok(pkg.files.includes("framework/lib/review-target.js"));
    assert.ok(pkg.files.includes("framework/lib/project-config.js"));
  });
});

// ─── M-0017 Part B — configurable fixer ──────────────────────────────────────

const FAKE_AGY = path.join(__dirname, "fixtures", "codex-review", "fake-agy.js");

// A fake `agy` on PATH: a shim that runs fake-agy.js with the fixer's argv.
function installFakeAgy() {
  const dir = h.mkdtemp("fake-agy-");
  if (h.IS_WINDOWS) {
    fs.writeFileSync(path.join(dir, "agy.cmd"), `@echo off\r\nnode "${FAKE_AGY}" %*\r\n`);
  } else {
    const shim = path.join(dir, "agy");
    fs.writeFileSync(shim, `#!/bin/sh\nexec "${process.execPath}" "${FAKE_AGY}" "$@"\n`);
    fs.chmodSync(shim, 0o755);
  }
  const log = path.join(dir, "agy.jsonl");
  return { dir, log, env: { FAKE_AGY_LOG: log } };
}

// An empty home, so the developer's own ~/.gemini/config/hooks.json can never
// decide a preflight result.
function emptyHome() {
  const home = h.mkdtemp("fixer-home-");
  return { home, env: { HOME: home, USERPROFILE: home } };
}

const GUARD_COMMAND =
  "node ../scripts/runtime-hook-adapter.js --runtime agy --mode pre-guard guard-forbidden-commands.sh --deadline-ms 8000";

// Hand-write what an Antigravity install has to hold for the preflight to
// pass: the adapter, its two requires and the guard under <dir>/scripts, and
// a hooks.json that wires the guard to run_command.
function guardScripts(dir) {
  const scripts = path.join(dir, "scripts");
  fs.mkdirSync(scripts, { recursive: true });
  for (const f of ["runtime-hook-adapter.js", "runtimes.js", "run-hook.js", "guard-forbidden-commands.sh"]) {
    fs.copyFileSync(path.join(__dirname, f), path.join(scripts, f));
  }
}
function writeHooksJson(file, { command = GUARD_COMMAND, matcher = "run_command", enabled } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const group = { PreToolUse: [{ matcher, hooks: [{ type: "command", command, timeout: 10 }] }] };
  if (enabled !== undefined) group.enabled = enabled;
  fs.writeFileSync(file, JSON.stringify({ "dos-apes": group }, null, 2));
}
function guardTree(dir, options) {
  guardScripts(dir);
  writeHooksJson(path.join(dir, ".agents", "hooks.json"), options);
}

group("M-0017 B — the loop's fixer is configurable", () => {
  function loopProject(rootConfig) {
    const proj = makeWt({ missionAt: "both", rootConfig });
    stageFramework(proj.root);
    return proj;
  }
  const reviseOnce = () => ({
    FAKE_REVIEWER_MODE: "revise-once",
    FAKE_REVIEWER_RESPONSE: HIGH_FINDING,
    FAKE_REVIEWER_STATE: path.join(h.mkdtemp("revise-once-"), "seen"),
  });

  test("no fixer key: claude -p <prompt> and nothing else; agy is not run", () => {
    const proj = loopProject();
    const claude = installFakeClaude();
    const agy = installFakeAgy();
    const res = runLoop(proj, proj.root, {
      args: ["--max-iterations", "3"],
      pathDirs: [claude.dir, agy.dir],
      env: { ...claude.env, ...agy.env, ...emptyHome().env, FAKE_CLAUDE_COMMIT_IN: "@cwd", ...reviseOnce() },
    });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.state, "accepted", h.describe(res));
    const runs = h.readLog(claude.log);
    assert.strictEqual(runs.length, 1);
    const argv = runs[0].argv;
    const at = argv.indexOf("-p");
    assert.ok(at !== -1, JSON.stringify(argv));
    assert.ok(argv[at + 1].startsWith("Address the Codex review findings from a cross-model-review loop.\n"), argv[at + 1]);
    assert.ok(argv[at + 1].includes("Load and follow the cross-model-review skill — it specifies"), argv[at + 1]);
    assert.ok(!argv.includes("--model"), "a model was passed with none configured");
    assert.ok(!argv.includes("--dangerously-skip-permissions"));
    assert.deepStrictEqual(h.readLog(agy.log), [], "agy was run with no fixer configured");
  });

  test('fixer "claude" is the same as no fixer key', () => {
    const proj = loopProject({ fixer: "claude" });
    const claude = installFakeClaude();
    const res = runLoop(proj, proj.root, {
      args: ["--max-iterations", "3"],
      pathDirs: [claude.dir],
      env: { ...claude.env, ...emptyHome().env, FAKE_CLAUDE_COMMIT_IN: "@cwd", ...reviseOnce() },
    });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.state, "accepted", h.describe(res));
    assert.strictEqual(h.readLog(claude.log).length, 1);
  });

  // The Windows fake claude is a copy of node, and node rejects --model as
  // one of its own options before the fake can run.
  if (!h.IS_WINDOWS) {
    test('fixer "claude" with fixer_model: claude -p <prompt> --model <id>', () => {
      const proj = loopProject({ fixer: "claude", fixer_model: "opus-5.5" });
      const claude = installFakeClaude();
      const res = runLoop(proj, proj.root, {
        args: ["--max-iterations", "3"],
        pathDirs: [claude.dir],
        env: { ...claude.env, ...emptyHome().env, FAKE_CLAUDE_COMMIT_IN: "@cwd", ...reviseOnce() },
      });
      assert.strictEqual(res.status, 0, h.describe(res));
      const argv = h.readLog(claude.log)[0].argv;
      assert.deepStrictEqual(argv.slice(argv.indexOf("-p") + 2), ["--model", "opus-5.5"]);
    });
  }

  test('fixer "agy" with fixer_model: agy runs in the mission worktree with the registry argv, and the loop converges', () => {
    const proj = loopProject({ fixer: "agy", fixer_model: "gemini-4-neon-high" });
    guardTree(proj.wt);
    const agy = installFakeAgy();
    const claude = installFakeClaude();
    const rootHead = h.git(proj.root, "rev-parse", "HEAD");
    const res = runLoop(proj, proj.root, {
      args: ["--max-iterations", "3"],
      pathDirs: [agy.dir, claude.dir],
      env: { ...agy.env, ...emptyHome().env, FAKE_CLAUDE_LOG: claude.log, FAKE_AGY_COMMIT_IN: "@cwd", ...reviseOnce() },
    });
    assert.strictEqual(res.status, 0, h.describe(res));
    const runs = h.readLog(agy.log);
    assert.strictEqual(runs.length, 1, h.describe(res));
    assert.ok(lib().samePath(runs[0].cwd, proj.wt), `fixer cwd was ${runs[0].cwd}`);
    const argv = runs[0].argv;
    assert.strictEqual(argv[0], "-p");
    assert.deepStrictEqual(argv.slice(2),
      ["--dangerously-skip-permissions", "--model", "gemini-4-neon-high"]);
    assert.ok(/\.agents\/skills\/cross-model-review\/SKILL\.md/.test(argv[1]), argv[1]);
    assert.ok(/cross-model-review skill/.test(argv[1]), argv[1]);
    assert.ok(argv[1].includes("feedback.json"), argv[1]);
    assert.ok(argv[1].includes(ID), argv[1]);
    assert.deepStrictEqual(h.readLog(claude.log), [], "claude was run with fixer agy");
    assert.strictEqual(h.git(proj.root, "rev-parse", "HEAD"), rootHead, "the fix landed on the main checkout's branch");
    assert.notStrictEqual(h.git(proj.root, "rev-parse", BRANCH), proj.branchSha, "the review head did not advance");
    assert.strictEqual(res.json.state, "accepted", h.describe(res));
    assert.strictEqual(res.json.iteration, 2);
    assert.strictEqual(res.json.fix_cwd_source, "mission-worktree");
  });

  test('fixer "agy" with no fixer_model passes no --model', () => {
    const proj = loopProject({ fixer: "agy" });
    guardTree(proj.wt);
    const agy = installFakeAgy();
    const res = runLoop(proj, proj.root, {
      args: ["--max-iterations", "3"],
      pathDirs: [agy.dir],
      env: { ...agy.env, ...emptyHome().env, FAKE_AGY_COMMIT_IN: "@cwd", ...reviseOnce() },
    });
    assert.strictEqual(res.status, 0, h.describe(res));
    const argv = h.readLog(agy.log)[0].argv;
    assert.deepStrictEqual(argv.slice(2), ["--dangerously-skip-permissions"]);
    assert.strictEqual(res.json.state, "accepted", h.describe(res));
  });

  test("the preflight also passes on the global hooks.json when the tree has none", () => {
    const proj = loopProject({ fixer: "agy" });
    const { home, env } = emptyHome();
    guardScripts(home);
    const adapter = path.join(home, "scripts", "runtime-hook-adapter.js").split(path.sep).join("/");
    writeHooksJson(path.join(home, ".gemini", "config", "hooks.json"), {
      command: `node "${adapter}" --runtime agy --mode pre-guard guard-forbidden-commands.sh --deadline-ms 8000`,
      matcher: "*",
    });
    const agy = installFakeAgy();
    const res = runLoop(proj, proj.root, {
      args: ["--max-iterations", "3"],
      pathDirs: [agy.dir],
      env: { ...agy.env, ...env, FAKE_AGY_COMMIT_IN: "@cwd", ...reviseOnce() },
    });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(h.readLog(agy.log).length, 1, h.describe(res));
    assert.strictEqual(res.json.state, "accepted", h.describe(res));
  });

  function assertConfigRefused(rootConfig, pattern) {
    const proj = loopProject(rootConfig);
    guardTree(proj.wt);
    const agy = installFakeAgy();
    const claude = installFakeClaude();
    const res = runLoop(proj, proj.root, {
      args: ["--max-iterations", "3"],
      pathDirs: [agy.dir, claude.dir],
      env: { ...agy.env, ...claude.env, ...emptyHome().env, FAKE_REVIEWER_RESPONSE: HIGH_FINDING },
    });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.ok(pattern.test(res.stderr), res.stderr);
    assert.ok(!/at .*\.js:\d+/.test(res.stderr), "a stack trace was printed: " + res.stderr);
    assert.deepStrictEqual(res.calls, [], "a review ran before the config was refused");
    assert.deepStrictEqual(h.readLog(agy.log), []);
    assert.deepStrictEqual(h.readLog(claude.log), []);
  }

  test('an unknown fixer ("cursor") exits 1 before any review runs', () => {
    assertConfigRefused({ fixer: "cursor" }, /fixer "cursor".*claude, agy/);
  });

  test('an unsafe fixer_model ("neon & calc") exits 1 before any review runs', () => {
    assertConfigRefused({ fixer: "agy", fixer_model: "neon & calc" }, /fixer_model/);
  });

  test("a fixer or fixer_model of the wrong type exits 1", () => {
    assertConfigRefused({ fixer: 7 }, /fixer/);
    assertConfigRefused({ fixer: "agy", fixer_model: "" }, /fixer_model/);
    assertConfigRefused({ fixer: "claude", fixer_model: ["x"] }, /fixer_model/);
  });

  function assertPreflightRefused(prepare, pattern) {
    const proj = loopProject({ fixer: "agy" });
    prepare(proj);
    const agy = installFakeAgy();
    const res = runLoop(proj, proj.root, {
      args: ["--max-iterations", "3"],
      pathDirs: [agy.dir],
      env: { ...agy.env, ...emptyHome().env, FAKE_AGY_COMMIT_IN: "@cwd", FAKE_REVIEWER_RESPONSE: HIGH_FINDING },
    });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.deepStrictEqual(h.readLog(agy.log), [], "agy was started in a tree that did not pass the preflight");
    assert.ok(/guard preflight/.test(res.stderr), res.stderr);
    assert.ok(/\.agents\/hooks\.json/.test(res.stderr) && /scripts\//.test(res.stderr),
      "the error does not say what to commit: " + res.stderr);
    if (pattern) assert.ok(pattern.test(res.stderr), res.stderr);
    assert.strictEqual(h.git(proj.root, "rev-parse", BRANCH), proj.branchSha);
  }

  test("preflight: no hooks.json in the tree or the home directory → exit 1, agy not started", () => {
    assertPreflightRefused(() => {}, /no hooks\.json/);
  });

  test("preflight: the guard's hook group is disabled → exit 1, agy not started", () => {
    assertPreflightRefused((proj) => guardTree(proj.wt, { enabled: false }));
  });

  test("preflight: hooks.json present but the adapter is not in the tree → exit 1, agy not started", () => {
    assertPreflightRefused((proj) => writeHooksJson(path.join(proj.wt, ".agents", "hooks.json")));
  });

  test("preflight: a guard wired to another tool only → exit 1, agy not started", () => {
    assertPreflightRefused((proj) => guardTree(proj.wt, { matcher: "write_file" }));
  });

  test("preflight: a hook that allows the forbidden push → exit 1, agy not started", () => {
    assertPreflightRefused((proj) => guardTree(proj.wt, {
      command: `node -e "process.stdout.write(JSON.stringify({decision:'allow'}))"`,
    }));
  });
});

h.cleanup();

process.stdout.write(`\nreview-target: ${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  for (const { name, err } of failures) {
    process.stdout.write(`\nFAIL: ${name}\n${err && err.stack ? err.stack : err}\n`);
  }
  process.exit(1);
}
