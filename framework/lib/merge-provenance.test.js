"use strict";
//
// merge-provenance.test.js — M-0014 Part C: a mission records how it left
// review (merged as which commit, or closed without a merge), and
// `review -> done` depends on that record.
//
//   C1  frontmatter block `merge`, validated on every write
//   C2  record-merge <id> [--commit <sha>]: verified against git by content
//   C3  record-merge <id> --none --reason "<text>"
//   C4  review -> done refuses without a valid merge block (canTransition)
//   C5  the block cannot be written through the generic update path
//   C6  the docs state the closeout order
//
// Git fixtures are real repositories in a temp directory. Merges are made the
// ways a host makes them: squash, merge commit, fast-forward.
//
// Run:  node framework/lib/merge-provenance.test.js
//

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

const { MissionTracker } = require("./mission-tracker.js");
const parser = require("./mission-parser.js");
const schema = require("./mission-schema.js");

const CLI = path.join(__dirname, "..", "scripts", "mission-cli.js");
const REPO = path.join(__dirname, "..", "..");

let passed = 0;
let failed = 0;
const failures = [];
const cleanups = [];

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

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);

const VALID_MERGED = Object.freeze({
  merged: true,
  commit: SHA_A,
  branch_tip: SHA_B,
  integration_branch: "main",
  merged_at: "2026-12-05T10:00:00.000Z",
});
const VALID_NONE = Object.freeze({ merged: false, reason: "superseded by M-0099" });

function baseFm(extra = {}) {
  return {
    id: "M-0060",
    schema_version: 2,
    title: "merge provenance fixture",
    state: "review",
    created: "2026-12-05",
    updated: "2026-12-05",
    workspace: { branch: "feat/m-0060", worktree: ".worktrees/M-0060" },
    ...extra,
  };
}

function errorsFor(merge) {
  return schema.validateFrontmatter(baseFm({ merge })).errors;
}

// ─── Fixture ────────────────────────────────────────────────────────────────
//
//   main:         initial.txt, the mission file (state review)
//   feat/m-0060:  + a.txt, then + b.txt        (two commits)
//
// options:
//   id, branch     mission id / declared workspace.branch
//   integration    write .dos-apes/project-config.json naming this branch and
//                  create it at main's commit
//   extraFm        extra frontmatter for the mission
//   commits        number of commits on the mission branch (default 2; 0 = an
//                  empty branch at the fork point)
function makeRepo(options = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "merge-prov-test-")));
  cleanups.push(() => { try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) {} });
  const id = options.id || "M-0060";
  const branch = options.branch || "feat/m-0060";

  git(root, "init", "-q", "--initial-branch=main");
  git(root, "config", "user.email", "test@test.local");
  git(root, "config", "user.name", "test");
  git(root, "config", "core.autocrlf", "false");
  fs.writeFileSync(path.join(root, "initial.txt"), "initial\n");

  const missionsRoot = path.join(root, ".planning", "missions");
  fs.mkdirSync(path.join(missionsRoot, "review"), { recursive: true });
  const file = path.join(missionsRoot, "review", `${id}-fixture.md`);
  const fm = baseFm({ id, workspace: { branch, worktree: `.worktrees/${id}` }, ...(options.extraFm || {}) });
  fs.writeFileSync(file, `---\n${parser.serializeFrontmatter(fm)}\n---\n\n## Workpad\n`);

  if (options.integration) {
    fs.mkdirSync(path.join(root, ".dos-apes"), { recursive: true });
    fs.writeFileSync(path.join(root, ".dos-apes", "project-config.json"),
      JSON.stringify({ integration_branch: options.integration }));
  }
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "initial");
  // The branch the fixture merges into: the configured one when it is a
  // usable name, else main.
  const target = options.integration && /^[A-Za-z0-9._/-]+$/.test(options.integration)
    ? options.integration : "main";
  if (target !== "main") git(root, "branch", target);
  const forkSha = git(root, "rev-parse", "HEAD");

  git(root, "checkout", "-q", "-b", branch);
  const n = options.commits === undefined ? 2 : options.commits;
  for (let i = 0; i < n; i++) {
    const name = `${String.fromCharCode(97 + i)}.txt`;
    fs.writeFileSync(path.join(root, name), `mission change ${i}\n`);
    git(root, "add", "--", name);
    git(root, "commit", "-q", "-m", `mission commit ${i}`);
  }
  const tipSha = git(root, "rev-parse", "HEAD");
  git(root, "checkout", "-q", target);

  return { root, missionsRoot, id, branch, file, forkSha, tipSha, tracker: new MissionTracker({ root: missionsRoot }) };
}

function commit(root, file, text, message) {
  fs.writeFileSync(path.join(root, file), text);
  git(root, "add", "--", file);
  git(root, "commit", "-q", "-m", message);
  return git(root, "rev-parse", "HEAD");
}

// Squash-merge `branch` into the checked-out branch, as a host does: one new
// commit, one parent, the merged tree.
function squash(root, branch) {
  git(root, "merge", "--squash", "-q", branch);
  git(root, "commit", "-q", "-m", `squash of ${branch}`);
  return git(root, "rev-parse", "HEAD");
}

function mergeBlock(repo) {
  const text = fs.readFileSync(findMissionFile(repo), "utf8");
  return parser.parseFrontmatter(text).frontmatter.merge;
}

function findMissionFile(repo) {
  for (const state of ["review", "done", "doing", "todo", "canceled"]) {
    const dir = path.join(repo.missionsRoot, state);
    if (!fs.existsSync(dir)) continue;
    const hit = fs.readdirSync(dir).find((f) => f.startsWith(`${repo.id}-`) && f.endsWith(".md"));
    if (hit) return path.join(dir, hit);
  }
  throw new Error("mission file not found");
}

function cli(repo, ...args) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd: repo.root, encoding: "utf8" });
}

function show(res) {
  return `exit ${res.status}\nstdout: ${res.stdout}\nstderr: ${res.stderr}`;
}

// ─── C1 ─────────────────────────────────────────────────────────────────────

group("C1 — the merge block is validated on every write", () => {
  test("a complete merged:true block is valid", () => {
    assert.deepStrictEqual(errorsFor({ ...VALID_MERGED }), []);
  });

  test("merged:false with a reason is valid", () => {
    assert.deepStrictEqual(errorsFor({ ...VALID_NONE }), []);
  });

  test("no merge block at all is valid (the block is optional until review -> done)", () => {
    assert.deepStrictEqual(schema.validateFrontmatter(baseFm()).errors, []);
  });

  test("merge must be an object", () => {
    for (const bad of ["yes", true, 1, ["x"]]) {
      assert.ok(errorsFor(bad).some((e) => /merge must be an object/.test(e)), JSON.stringify(bad));
    }
  });

  test("merged must be a boolean", () => {
    for (const bad of ["true", 1, null, undefined]) {
      const errs = errorsFor({ ...VALID_MERGED, merged: bad });
      assert.ok(errs.some((e) => /merge\.merged must be a boolean/.test(e)), `${JSON.stringify(bad)}: ${errs}`);
    }
  });

  test("merged:true requires commit, branch_tip, integration_branch and merged_at", () => {
    for (const key of ["commit", "branch_tip", "integration_branch", "merged_at"]) {
      const block = { ...VALID_MERGED };
      delete block[key];
      const errs = errorsFor(block);
      assert.ok(errs.some((e) => e.includes(`merge.${key}`)), `${key}: ${errs}`);
    }
  });

  test("commit and branch_tip must be full lowercase hex object ids", () => {
    for (const key of ["commit", "branch_tip"]) {
      for (const bad of ["d59092b", "HEAD", "main", "A".repeat(40), "g".repeat(40), "a".repeat(39), 12345, ""]) {
        const errs = errorsFor({ ...VALID_MERGED, [key]: bad });
        assert.ok(errs.some((e) => e.includes(`merge.${key}`)), `${key}=${JSON.stringify(bad)}: ${errs}`);
      }
    }
    assert.deepStrictEqual(errorsFor({ ...VALID_MERGED, commit: "c".repeat(64) }), [], "sha-256 ids are accepted");
  });

  test("integration_branch must be a plain branch name", () => {
    for (const bad of ["two words", "x;y", "-x", "", 3]) {
      const errs = errorsFor({ ...VALID_MERGED, integration_branch: bad });
      assert.ok(errs.some((e) => e.includes("merge.integration_branch")), `${JSON.stringify(bad)}: ${errs}`);
    }
  });

  test("merged_at must be an ISO 8601 datetime", () => {
    for (const bad of ["2026-12-05", "yesterday", 20261205, ""]) {
      const errs = errorsFor({ ...VALID_MERGED, merged_at: bad });
      assert.ok(errs.some((e) => e.includes("merge.merged_at")), `${JSON.stringify(bad)}: ${errs}`);
    }
  });

  test("merged:false requires a non-empty reason", () => {
    for (const bad of [undefined, "", "   ", 7, null]) {
      const errs = errorsFor({ merged: false, reason: bad });
      assert.ok(errs.some((e) => e.includes("merge.reason")), `${JSON.stringify(bad)}: ${errs}`);
    }
  });

  test("the two shapes do not mix, and unknown keys are refused", () => {
    assert.ok(errorsFor({ ...VALID_MERGED, reason: "x" }).some((e) => /merge\.reason/.test(e)));
    assert.ok(errorsFor({ ...VALID_NONE, commit: SHA_A }).some((e) => /merge\.commit/.test(e)));
    assert.ok(errorsFor({ ...VALID_MERGED, approved_by: "me" }).some((e) => /merge\.approved_by/.test(e)));
  });

  test("an invalid block cannot reach disk: any tracker write on that mission throws", () => {
    const repo = makeRepo({ extraFm: { merge: { merged: true, commit: "nope" } } });
    assert.throws(() => repo.tracker.appendWorkpadEntry(repo.id, "note"), /merge\./);
    assert.throws(() => repo.tracker.setCodexState(repo.id, { last_verdict: "none" }), /merge\./);
  });

  test("both shapes round-trip through the frontmatter serializer", () => {
    for (const block of [VALID_MERGED, VALID_NONE, { ...VALID_MERGED, commit: "1".repeat(40) }]) {
      const text = `---\n${parser.serializeFrontmatter(baseFm({ merge: { ...block } }))}\n---\n`;
      assert.deepStrictEqual(parser.parseFrontmatter(text).frontmatter.merge, { ...block });
    }
  });
});

// ─── C2 ─────────────────────────────────────────────────────────────────────

group("C2 — record-merge verifies the merge by content", () => {
  test("squash merge at the tip of main: recorded, all five fields", () => {
    const repo = makeRepo();
    const sq = squash(repo.root, repo.branch);
    repo.tracker.recordMerge(repo.id);
    const block = mergeBlock(repo);
    assert.strictEqual(block.merged, true);
    assert.strictEqual(block.commit, sq);
    assert.strictEqual(block.branch_tip, repo.tipSha);
    assert.strictEqual(block.integration_branch, "main");
    assert.ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(block.merged_at), block.merged_at);
    assert.deepStrictEqual(Object.keys(block).sort(),
      ["branch_tip", "commit", "integration_branch", "merged", "merged_at"]);
    assert.deepStrictEqual(schema.validateFrontmatter(repo.tracker.readMission(repo.id).frontmatter).errors, []);
  });

  test("squash onto a main that moved on since the fork (a real three-way merge)", () => {
    const repo = makeRepo();
    commit(repo.root, "other.txt", "landed from another mission\n", "other work");
    const sq = squash(repo.root, repo.branch);
    repo.tracker.recordMerge(repo.id);
    assert.strictEqual(mergeBlock(repo).commit, sq);
  });

  test("the branch tip is NOT an ancestor of main after a squash — and the merge is still recorded", () => {
    const repo = makeRepo();
    squash(repo.root, repo.branch);
    const isAncestor = spawnSync("git", ["merge-base", "--is-ancestor", repo.tipSha, "main"], { cwd: repo.root });
    assert.strictEqual(isAncestor.status, 1, "fixture: a squash must not make the tip an ancestor");
    repo.tracker.recordMerge(repo.id);
    assert.strictEqual(mergeBlock(repo).merged, true);
  });

  test("--commit names an older squash once main has moved past it", () => {
    const repo = makeRepo();
    const sq = squash(repo.root, repo.branch);
    commit(repo.root, "later.txt", "later\n", "later work");
    repo.tracker.recordMerge(repo.id, { commit: sq });
    assert.strictEqual(mergeBlock(repo).commit, sq);
  });

  test("--commit accepts an abbreviated sha and records the full one", () => {
    const repo = makeRepo();
    const sq = squash(repo.root, repo.branch);
    repo.tracker.recordMerge(repo.id, { commit: sq.slice(0, 10) });
    assert.strictEqual(mergeBlock(repo).commit, sq);
  });

  test("a merge commit (--no-ff) is recorded: the replay is onto its first parent", () => {
    const repo = makeRepo();
    commit(repo.root, "other.txt", "other\n", "other work");
    git(repo.root, "merge", "--no-ff", "-q", "-m", "merge mission", repo.branch);
    const mergeSha = git(repo.root, "rev-parse", "HEAD");
    repo.tracker.recordMerge(repo.id);
    assert.strictEqual(mergeBlock(repo).commit, mergeSha);
  });

  test("a fast-forward of a one-commit branch is recorded", () => {
    const repo = makeRepo({ commits: 1 });
    git(repo.root, "merge", "--ff-only", "-q", repo.branch);
    repo.tracker.recordMerge(repo.id);
    assert.strictEqual(mergeBlock(repo).commit, repo.tipSha);
  });

  test("the integration branch comes from project config (develop)", () => {
    const repo = makeRepo({ integration: "develop" });
    const sq = squash(repo.root, repo.branch); // HEAD is develop
    repo.tracker.recordMerge(repo.id);
    const block = mergeBlock(repo);
    assert.strictEqual(block.integration_branch, "develop");
    assert.strictEqual(block.commit, sq);
  });

  test("merged into main while the project's integration branch is develop: refused", () => {
    const repo = makeRepo({ integration: "develop" });
    git(repo.root, "checkout", "-q", "main");
    const sq = squash(repo.root, repo.branch);
    assert.throws(() => repo.tracker.recordMerge(repo.id), /develop/);
    assert.throws(() => repo.tracker.recordMerge(repo.id, { commit: sq }), /not contained in .*develop/);
    assert.strictEqual(mergeBlock(repo), undefined);
  });

  test("an unsafe integration_branch in project config: refused", () => {
    const repo = makeRepo({ integration: "main; echo x" });
    squash(repo.root, repo.branch);
    assert.throws(() => repo.tracker.recordMerge(repo.id), /integration_branch/);
  });

  test("refused: the declared branch does not resolve", () => {
    const repo = makeRepo();
    squash(repo.root, repo.branch);
    git(repo.root, "branch", "-q", "-D", repo.branch);
    assert.throws(() => repo.tracker.recordMerge(repo.id), /feat\/m-0060.*does not resolve/);
    assert.strictEqual(mergeBlock(repo), undefined);
  });

  test("refused: the mission declares no workspace.branch", () => {
    const repo = makeRepo({ extraFm: { workspace: { worktree: ".worktrees/M-0060" } } });
    assert.throws(() => repo.tracker.recordMerge(repo.id), /workspace\.branch/);
  });

  test("refused: the candidate is not contained in the integration branch", () => {
    const repo = makeRepo();
    git(repo.root, "checkout", "-q", "-b", "elsewhere");
    const sq = squash(repo.root, repo.branch);
    git(repo.root, "checkout", "-q", "main");
    assert.throws(() => repo.tracker.recordMerge(repo.id, { commit: sq }), /not contained in/);
  });

  test("refused: the branch carries no tree change from its fork point", () => {
    const repo = makeRepo({ commits: 0 });
    commit(repo.root, "other.txt", "other\n", "other work");
    assert.throws(() => repo.tracker.recordMerge(repo.id), /no tree change/);
  });

  test("refused: the tip of main is some other commit, not this branch's merge", () => {
    const repo = makeRepo();
    commit(repo.root, "other.txt", "unrelated\n", "unrelated work");
    assert.throws(() => repo.tracker.recordMerge(repo.id), /does not reproduce/);
    assert.strictEqual(mergeBlock(repo), undefined);
  });

  // The later commit's parent already contains the whole branch, so relative
  // to that candidate the branch has nothing left to bring in.
  test("refused: ancestry alone proves nothing — tip is an ancestor of main, candidate is a later commit", () => {
    const repo = makeRepo({ commits: 1 });
    git(repo.root, "merge", "--ff-only", "-q", repo.branch);
    commit(repo.root, "later.txt", "later\n", "later work"); // main's tip is now unrelated
    const isAncestor = spawnSync("git", ["merge-base", "--is-ancestor", repo.tipSha, "main"], { cwd: repo.root });
    assert.strictEqual(isAncestor.status, 0, "fixture: the tip must be an ancestor here");
    assert.throws(() => repo.tracker.recordMerge(repo.id), /no tree change/);
    assert.strictEqual(mergeBlock(repo), undefined);
    // …while naming the commit that did merge it is accepted.
    repo.tracker.recordMerge(repo.id, { commit: repo.tipSha });
    assert.strictEqual(mergeBlock(repo).commit, repo.tipSha);
  });

  test("refused: the squash was altered — its tree is not what the replay produces", () => {
    const repo = makeRepo();
    git(repo.root, "merge", "--squash", "-q", repo.branch);
    fs.writeFileSync(path.join(repo.root, "a.txt"), "edited while merging\n");
    git(repo.root, "add", "a.txt");
    git(repo.root, "commit", "-q", "-m", "squash, edited");
    assert.throws(() => repo.tracker.recordMerge(repo.id), /does not reproduce/);
  });

  test("refused: only part of the branch was merged", () => {
    const repo = makeRepo();
    git(repo.root, "cherry-pick", `${repo.branch}~1`);
    assert.throws(() => repo.tracker.recordMerge(repo.id), /does not reproduce/);
  });

  test("refused: the candidate has no parent to replay onto", () => {
    const repo = makeRepo();
    const rootCommit = git(repo.root, "rev-list", "--max-parents=0", "main");
    assert.throws(() => repo.tracker.recordMerge(repo.id, { commit: rootCommit }), /no parent/);
  });

  test("refused: --commit that is not a commit in this repository", () => {
    const repo = makeRepo();
    squash(repo.root, repo.branch);
    assert.throws(() => repo.tracker.recordMerge(repo.id, { commit: "f".repeat(40) }), /does not resolve to a commit/);
    for (const bad of ["main", "HEAD~1", "--all", "x y", ""]) {
      assert.throws(() => repo.tracker.recordMerge(repo.id, { commit: bad }), /commit/, JSON.stringify(bad));
    }
  });

  test("refused: another mission already records that commit", () => {
    const repo = makeRepo();
    const sq = squash(repo.root, repo.branch);
    const other = path.join(repo.missionsRoot, "done", "M-0061-other.md");
    fs.mkdirSync(path.dirname(other), { recursive: true });
    fs.writeFileSync(other, `---\n${parser.serializeFrontmatter(baseFm({
      id: "M-0061", state: "done", merge: { ...VALID_MERGED, commit: sq },
    }))}\n---\n\n## Workpad\n`);
    assert.throws(() => repo.tracker.recordMerge(repo.id), /M-0061 already records/);
    assert.strictEqual(mergeBlock(repo), undefined);
  });

  // F3: a candidate that brings in nothing can match the replay by accident.
  test("refused: an empty commit after the real squash; the squash named with --commit is accepted", () => {
    const repo = makeRepo();
    const sq = squash(repo.root, repo.branch);
    git(repo.root, "commit", "-q", "--allow-empty", "-m", "empty, unrelated");
    const empty = git(repo.root, "rev-parse", "HEAD");
    assert.notStrictEqual(empty, sq);
    assert.throws(() => repo.tracker.recordMerge(repo.id), /same tree as its first parent/);
    assert.throws(() => repo.tracker.recordMerge(repo.id, { commit: empty }), /same tree as its first parent/);
    assert.strictEqual(mergeBlock(repo), undefined);
    repo.tracker.recordMerge(repo.id, { commit: sq });
    assert.strictEqual(mergeBlock(repo).commit, sq);
  });

  test("refused: a later commit whose parent already holds the whole branch (the replay changes nothing)", () => {
    const repo = makeRepo();
    squash(repo.root, repo.branch);
    commit(repo.root, "later.txt", "later\n", "later work");
    assert.throws(() => repo.tracker.recordMerge(repo.id), /changes nothing/);
    assert.strictEqual(mergeBlock(repo), undefined);
  });

  // F8: a stale local integration branch is the usual reason for a refusal
  // right after merging on the host.
  function withOrigin(repo) {
    const origin = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "merge-prov-origin-")));
    cleanups.push(() => { try { fs.rmSync(origin, { recursive: true, force: true }); } catch (_) {} });
    git(origin, "init", "-q", "--bare", "--initial-branch=main");
    git(repo.root, "remote", "add", "origin", origin);
    return origin;
  }

  test("a refusal says to pull first when origin/<branch> is ahead of the local integration branch", () => {
    const repo = makeRepo();
    withOrigin(repo);
    const sq = squash(repo.root, repo.branch);
    git(repo.root, "push", "-q", "origin", "main");
    git(repo.root, "reset", "-q", "--hard", "HEAD~1"); // local main is now behind origin/main
    let message = "";
    try { repo.tracker.recordMerge(repo.id, { commit: sq }); } catch (err) { message = err.message; }
    assert.ok(/not contained in/.test(message), message);
    assert.ok(/origin\/main is ahead of the local main/.test(message) && /pull/i.test(message), message);
    let tipMessage = "";
    try { repo.tracker.recordMerge(repo.id); } catch (err) { tipMessage = err.message; }
    assert.ok(/pull/i.test(tipMessage), tipMessage);
    assert.strictEqual(mergeBlock(repo), undefined);

    const res = cli(repo, "record-merge", repo.id, "--commit", sq);
    assert.strictEqual(res.status, 3, show(res));
    assert.ok(/pull/i.test(res.stderr), res.stderr);

    // After the pull the same command records the merge.
    git(repo.root, "merge", "-q", "--ff-only", "origin/main");
    repo.tracker.recordMerge(repo.id, { commit: sq });
    assert.strictEqual(mergeBlock(repo).commit, sq);
  });

  test("no pull hint when origin is not ahead (level, or no origin at all)", () => {
    for (const pushed of [true, false]) {
      const repo = makeRepo();
      if (pushed) withOrigin(repo);
      commit(repo.root, "other.txt", "unrelated\n", "unrelated work");
      if (pushed) git(repo.root, "push", "-q", "origin", "main");
      let message = "";
      try { repo.tracker.recordMerge(repo.id); } catch (err) { message = err.message; }
      assert.ok(/does not reproduce/.test(message), message);
      assert.ok(!/pull/i.test(message), message);
    }
  });

  test("recording the same merge twice for the same mission is allowed", () => {
    const repo = makeRepo();
    const sq = squash(repo.root, repo.branch);
    repo.tracker.recordMerge(repo.id);
    repo.tracker.recordMerge(repo.id);
    assert.strictEqual(mergeBlock(repo).commit, sq);
  });

  test("refused: the replay cannot be run", () => {
    const repo = makeRepo();
    squash(repo.root, repo.branch);
    const t = new MissionTracker({ root: repo.missionsRoot });
    const real = t._git.bind(t);
    t._git = (cwd, args) => (args[0] === "merge-tree"
      ? { ok: false, status: 129, stdout: "", stderr: "usage: git merge-tree" }
      : real(cwd, args));
    assert.throws(() => t.recordMerge(repo.id), /could not be run/);
    assert.strictEqual(mergeBlock(repo), undefined);
  });

  test("refused: not inside a git repository", () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "merge-prov-nogit-")));
    cleanups.push(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} });
    const missionsRoot = path.join(dir, "elsewhere", "missions");
    fs.mkdirSync(path.join(missionsRoot, "review"), { recursive: true });
    fs.writeFileSync(path.join(missionsRoot, "review", "M-0060-x.md"),
      `---\n${parser.serializeFrontmatter(baseFm())}\n---\n\n## Workpad\n`);
    const t = new MissionTracker({ root: missionsRoot });
    t._gitRootCache = null; // os.tmpdir() may itself sit inside a repository
    assert.throws(() => t.recordMerge("M-0060"), /git repository/);
  });

  test("the branch and the integration branch cannot be supplied to the library", () => {
    const repo = makeRepo();
    squash(repo.root, repo.branch);
    for (const key of ["branch", "integrationBranch", "integration_branch", "base", "into"]) {
      assert.throws(() => repo.tracker.recordMerge(repo.id, { [key]: "main" }), /only from/, key);
    }
    assert.strictEqual(mergeBlock(repo), undefined);
  });

  test("the implementation never asks git for --merged, cherry, or patch-ids", () => {
    const src = fs.readFileSync(path.join(__dirname, "mission-tracker.js"), "utf8")
      .split(/\r?\n/).filter((l) => !/^\s*\/\//.test(l)).join("\n");
    for (const banned of ["--merged", "\"cherry\"", "patch-id", "--cherry"]) {
      assert.ok(!src.includes(banned), `mission-tracker.js uses ${banned}`);
    }
    assert.ok(src.includes("merge-tree") && src.includes("--write-tree"));
  });

  test("CLI: record-merge prints the block and exits 0", () => {
    const repo = makeRepo();
    const sq = squash(repo.root, repo.branch);
    const res = cli(repo, "record-merge", repo.id);
    assert.strictEqual(res.status, 0, show(res));
    const out = JSON.parse(res.stdout);
    assert.strictEqual(out.id, repo.id);
    assert.strictEqual(out.merge.commit, sq);
    assert.strictEqual(mergeBlock(repo).commit, sq);
  });

  test("CLI: record-merge --commit <sha>", () => {
    const repo = makeRepo();
    const sq = squash(repo.root, repo.branch);
    commit(repo.root, "later.txt", "later\n", "later work");
    const res = cli(repo, "record-merge", repo.id, "--commit", sq);
    assert.strictEqual(res.status, 0, show(res));
    assert.strictEqual(mergeBlock(repo).commit, sq);
  });

  test("CLI: a refused record-merge exits 3 and writes nothing", () => {
    const repo = makeRepo();
    commit(repo.root, "other.txt", "unrelated\n", "unrelated work");
    const res = cli(repo, "record-merge", repo.id);
    assert.strictEqual(res.status, 3, show(res));
    assert.ok(/does not reproduce/.test(res.stderr), res.stderr);
    assert.strictEqual(mergeBlock(repo), undefined);
  });

  test("CLI: any flag that supplies the branch or the integration branch is rejected", () => {
    const repo = makeRepo();
    squash(repo.root, repo.branch);
    for (const flag of ["--branch", "--integration-branch", "--integration_branch", "--base", "--into", "--target", "--onto"]) {
      const res = cli(repo, "record-merge", repo.id, flag, "main");
      assert.strictEqual(res.status, 1, `${flag}: ${show(res)}`);
      assert.ok(/workspace\.branch/.test(res.stderr) && /project config/.test(res.stderr), `${flag}: ${res.stderr}`);
    }
    const eq = cli(repo, "record-merge", repo.id, "--branch=main");
    assert.strictEqual(eq.status, 1, show(eq));
    assert.strictEqual(mergeBlock(repo), undefined);
  });

  test("CLI: unknown mission exits 2; missing id exits 1", () => {
    const repo = makeRepo();
    assert.strictEqual(cli(repo, "record-merge", "M-0999").status, 2);
    assert.strictEqual(cli(repo, "record-merge").status, 1);
    assert.strictEqual(cli(repo, "record-merge", repo.id, "extra").status, 1);
  });
});

// ─── C3 ─────────────────────────────────────────────────────────────────────

group("C3 — record-merge --none --reason", () => {
  test("recordNoMerge writes { merged: false, reason } and nothing else", () => {
    const repo = makeRepo();
    repo.tracker.recordNoMerge(repo.id, "superseded by M-0099");
    assert.deepStrictEqual(mergeBlock(repo), { merged: false, reason: "superseded by M-0099" });
  });

  test("a reason is required and must not be blank", () => {
    const repo = makeRepo();
    for (const bad of [undefined, null, "", "   ", "\n", 5]) {
      assert.throws(() => repo.tracker.recordNoMerge(repo.id, bad), /reason/, JSON.stringify(bad));
    }
    assert.strictEqual(mergeBlock(repo), undefined);
  });

  test("the reason is stored trimmed, and survives awkward characters", () => {
    const repo = makeRepo();
    const reason = "closed: \"docs only\" #31 — no code: nothing to merge";
    repo.tracker.recordNoMerge(repo.id, `  ${reason}  `);
    assert.strictEqual(mergeBlock(repo).reason, reason);
  });

  test("needs no git state: works without the branch and outside any merge", () => {
    const repo = makeRepo();
    git(repo.root, "branch", "-q", "-D", repo.branch);
    repo.tracker.recordNoMerge(repo.id, "branch abandoned");
    assert.strictEqual(mergeBlock(repo).merged, false);
  });

  test("CLI: --none --reason records merged:false", () => {
    const repo = makeRepo();
    const res = cli(repo, "record-merge", repo.id, "--none", "--reason", "docs only, nothing to merge");
    assert.strictEqual(res.status, 0, show(res));
    assert.deepStrictEqual(JSON.parse(res.stdout).merge, { merged: false, reason: "docs only, nothing to merge" });
    assert.deepStrictEqual(mergeBlock(repo), { merged: false, reason: "docs only, nothing to merge" });
  });

  test("CLI: --none without a reason, or with an empty one, exits 1", () => {
    const repo = makeRepo();
    for (const args of [["--none"], ["--none", "--reason"], ["--none", "--reason", ""], ["--none", "--reason", "   "]]) {
      const res = cli(repo, "record-merge", repo.id, ...args);
      assert.strictEqual(res.status, 1, `${JSON.stringify(args)}: ${show(res)}`);
      assert.ok(/reason/.test(res.stderr), res.stderr);
    }
    assert.strictEqual(mergeBlock(repo), undefined);
  });

  test("CLI: --none with --commit, and --reason without --none, exit 1", () => {
    const repo = makeRepo();
    const sq = squash(repo.root, repo.branch);
    assert.strictEqual(cli(repo, "record-merge", repo.id, "--none", "--reason", "x", "--commit", sq).status, 1);
    assert.strictEqual(cli(repo, "record-merge", repo.id, "--reason", "x").status, 1);
    assert.strictEqual(mergeBlock(repo), undefined);
  });
});

// ─── C4 ─────────────────────────────────────────────────────────────────────

group("C4 — review -> done needs a valid merge block", () => {
  test("no merge block: refused, and the message gives both commands", () => {
    const repo = makeRepo();
    const r = repo.tracker.canTransition(repo.id, "done");
    assert.strictEqual(r.allowed, false);
    assert.ok(r.reason.includes(`record-merge ${repo.id}`), r.reason);
    assert.ok(/record-merge M-0060 \[--commit <sha>\]/.test(r.reason), r.reason);
    assert.ok(/record-merge M-0060 --none --reason/.test(r.reason), r.reason);
  });

  test("moveMissionState refuses too, and moves nothing", () => {
    const repo = makeRepo();
    assert.throws(() => repo.tracker.moveMissionState(repo.id, "done"), /record-merge/);
    assert.ok(fs.existsSync(repo.file));
    assert.ok(!fs.existsSync(path.join(repo.missionsRoot, "done", path.basename(repo.file))));
  });

  test("a recorded merge opens the gate", () => {
    const repo = makeRepo();
    squash(repo.root, repo.branch);
    repo.tracker.recordMerge(repo.id);
    assert.deepStrictEqual(repo.tracker.canTransition(repo.id, "done"), { allowed: true, reason: "ok" });
    repo.tracker.moveMissionState(repo.id, "done");
    assert.strictEqual(mergeBlock(repo).merged, true, "the block must survive the move");
  });

  test("merged:false with a reason opens the gate", () => {
    const repo = makeRepo();
    repo.tracker.recordNoMerge(repo.id, "docs only");
    assert.strictEqual(repo.tracker.canTransition(repo.id, "done").allowed, true);
  });

  test("a hand-written invalid block does not open the gate", () => {
    for (const merge of [
      { merged: true },
      { merged: true, commit: "d59092b", branch_tip: SHA_B, integration_branch: "main", merged_at: "2026-12-05T10:00:00Z" },
      { merged: false },
      { merged: false, reason: "" },
      { merged: "true", commit: SHA_A, branch_tip: SHA_B, integration_branch: "main", merged_at: "2026-12-05T10:00:00Z" },
    ]) {
      const repo = makeRepo({ extraFm: { merge } });
      const r = repo.tracker.canTransition(repo.id, "done");
      assert.strictEqual(r.allowed, false, JSON.stringify(merge));
      assert.ok(/merge block is invalid/.test(r.reason) && /record-merge/.test(r.reason), r.reason);
    }
  });

  test("the gate applies only to done: review -> doing and review -> canceled stay open", () => {
    const repo = makeRepo();
    assert.strictEqual(repo.tracker.canTransition(repo.id, "doing").allowed, true);
    assert.strictEqual(repo.tracker.canTransition(repo.id, "canceled").allowed, true);
  });

  test("the codex gate still applies: a merge block does not let a required review through", () => {
    const repo = makeRepo({
      extraFm: { merge: { ...VALID_NONE }, codex: { required: true, last_verdict: "exhausted" } },
    });
    const r = repo.tracker.canTransition(repo.id, "done");
    assert.strictEqual(r.allowed, false);
    assert.ok(/codex\.required is true/.test(r.reason), r.reason);
  });

  test("and an accepted required review does not excuse a missing merge block", () => {
    const repo = makeRepo({ extraFm: { codex: { required: true, last_verdict: "accepted" } } });
    const r = repo.tracker.canTransition(repo.id, "done");
    assert.strictEqual(r.allowed, false);
    assert.ok(/record-merge/.test(r.reason), r.reason);
  });

  test("CLI: can-transition and move exit 3 with both commands; after record-merge, move succeeds", () => {
    const repo = makeRepo();
    const can = cli(repo, "can-transition", repo.id, "done");
    assert.strictEqual(can.status, 3, show(can));
    assert.ok(/--none --reason/.test(JSON.parse(can.stdout).reason));
    const move = cli(repo, "move", repo.id, "done");
    assert.strictEqual(move.status, 3, show(move));
    assert.ok(/record-merge/.test(move.stderr), move.stderr);

    squash(repo.root, repo.branch);
    assert.strictEqual(cli(repo, "record-merge", repo.id).status, 0);
    const again = cli(repo, "move", repo.id, "done");
    assert.strictEqual(again.status, 0, show(again));
    assert.strictEqual(JSON.parse(again.stdout).to, "done");
  });
});

// ─── C5 ─────────────────────────────────────────────────────────────────────

group("C5 — the merge block cannot be written through the generic update path", () => {
  test("updateFrontmatter({ merge }) throws, whatever the value", () => {
    const repo = makeRepo();
    for (const value of [{ ...VALID_MERGED }, { ...VALID_NONE }, null, undefined]) {
      assert.throws(() => repo.tracker.updateFrontmatter(repo.id, { merge: value }), /record-merge/);
    }
    assert.strictEqual(mergeBlock(repo), undefined);
  });

  test("updateFrontmatter cannot remove or replace a recorded block", () => {
    const repo = makeRepo();
    repo.tracker.recordNoMerge(repo.id, "docs only");
    assert.throws(() => repo.tracker.updateFrontmatter(repo.id, { merge: null }), /record-merge/);
    assert.throws(() => repo.tracker.updateFrontmatter(repo.id, { merge: { ...VALID_MERGED } }), /record-merge/);
    assert.deepStrictEqual(mergeBlock(repo), { merged: false, reason: "docs only" });
  });

  test("writeMission cannot add, change or drop the block", () => {
    const repo = makeRepo();
    const m = repo.tracker.readMission(repo.id);
    assert.throws(
      () => repo.tracker.writeMission(repo.id, { frontmatter: { ...m.frontmatter, merge: { ...VALID_NONE } }, body: m.body }),
      /record-merge/);

    repo.tracker.recordNoMerge(repo.id, "docs only");
    const after = repo.tracker.readMission(repo.id);
    const dropped = { ...after.frontmatter };
    delete dropped.merge;
    assert.throws(() => repo.tracker.writeMission(repo.id, { frontmatter: dropped, body: after.body }), /record-merge/);
    assert.throws(
      () => repo.tracker.writeMission(repo.id, {
        frontmatter: { ...after.frontmatter, merge: { merged: false, reason: "edited" } }, body: after.body,
      }),
      /record-merge/);
  });

  test("writeMission with the block unchanged still works", () => {
    const repo = makeRepo();
    repo.tracker.recordNoMerge(repo.id, "docs only");
    const m = repo.tracker.readMission(repo.id);
    repo.tracker.writeMission(repo.id, { frontmatter: { ...m.frontmatter, title: "retitled" }, body: m.body });
    assert.deepStrictEqual(mergeBlock(repo), { merged: false, reason: "docs only" });
  });

  test("other writers keep the block: workpad, codex state, other fields", () => {
    const repo = makeRepo();
    repo.tracker.recordNoMerge(repo.id, "docs only");
    repo.tracker.appendWorkpadEntry(repo.id, "note");
    repo.tracker.setCodexState(repo.id, { last_verdict: "none" });
    repo.tracker.updateFrontmatter(repo.id, { priority: 2 });
    repo.tracker.clearCodexState(repo.id);
    assert.deepStrictEqual(mergeBlock(repo), { merged: false, reason: "docs only" });
  });

  test("CLI: update --field merge=… is refused (exit 3), nothing written", () => {
    const repo = makeRepo();
    for (const field of [
      "merge={\"merged\":false,\"reason\":\"x\"}",
      "merge=true",
      "merge=null",
    ]) {
      const res = cli(repo, "update", repo.id, "--field", field);
      assert.strictEqual(res.status, 3, `${field}: ${show(res)}`);
      assert.ok(/record-merge/.test(res.stderr), res.stderr);
    }
    assert.strictEqual(mergeBlock(repo), undefined);
  });
});

// ─── C6 ─────────────────────────────────────────────────────────────────────

group("C6 — the docs state the closeout order", () => {
  // merge, record-merge, move done, delete the branch — in that order.
  function assertOrder(rel) {
    const text = fs.readFileSync(path.join(REPO, rel), "utf8");
    const i = text.indexOf("Closeout order");
    assert.ok(i >= 0, `${rel}: no "Closeout order" passage`);
    const passage = text.slice(i, i + 1600);
    const marks = [/\bmerge\b/i, /record-merge/, /move [^\n]*\bdone\b/i, /delete the (mission )?branch/i];
    let at = 0;
    for (const re of marks) {
      const m = passage.slice(at).match(re);
      assert.ok(m, `${rel}: ${re} is missing after position ${at} of the closeout passage`);
      at += m.index + m[0].length;
    }
  }

  for (const rel of [
    "framework/skills/missions.md",
    "framework/commands/apes-mission.md",
    "framework/skills/worktrees.md",
  ]) {
    test(`${rel} states merge, record-merge, move done, delete the branch`, () => assertOrder(rel));
  }

  test("missions.md documents the merge block and both record-merge forms", () => {
    const text = fs.readFileSync(path.join(REPO, "framework/skills/missions.md"), "utf8");
    for (const needle of ["merged_at", "branch_tip", "integration_branch", "record-merge", "--none --reason"]) {
      assert.ok(text.includes(needle), `missions.md does not mention ${needle}`);
    }
  });

  test("mission-cli usage lists record-merge", () => {
    const res = spawnSync(process.execPath, [CLI, "--help"], { encoding: "utf8" });
    assert.ok(/record-merge <id> \[--commit <sha>\]/.test(res.stderr), res.stderr);
    assert.ok(/record-merge <id> --none --reason/.test(res.stderr), res.stderr);
  });
});

for (const c of cleanups) c();

process.stdout.write(`\nmerge-provenance: ${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  for (const { name, err } of failures) {
    process.stdout.write(`\nFAIL: ${name}\n${err && err.stack ? err.stack : err}\n`);
  }
  process.exit(1);
}
