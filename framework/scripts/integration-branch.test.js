"use strict";
//
// integration-branch.test.js — M-0014 Part A: the integration branch is a
// project setting (.dos-apes/project-config.json), not a hard-coded `main`.
//
//   A1  lib/project-config.js reads it; default "main"; an unsafe value throws
//   A2  mission-worktree.js (create base, sync target) and evidence-packet.js
//       (diff base) use it, local branch first, then origin/<branch>
//   A3  codex-review.js base order: --base, integration_branch, diff_base;
//       the record carries base_source
//
// (A4, the installer template, is covered in bin/cli.test.js.)
//
// Every git fixture is a real repository in a temp directory; worktrees are
// real `git worktree` checkouts. No real reviewer CLI is ever called.
//
// Run:  node framework/scripts/integration-branch.test.js
//

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const h = require("./fixtures/codex-review/harness.js");

const LIB = path.join(__dirname, "..", "lib", "project-config.js");
const WORKTREE_SCRIPT = path.join(__dirname, "mission-worktree.js");
const EVIDENCE_SCRIPT = path.join(__dirname, "evidence-packet.js");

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

function loadLib() {
  return require(LIB);
}

function writeProjectConfig(root, value) {
  fs.mkdirSync(path.join(root, ".dos-apes"), { recursive: true });
  fs.writeFileSync(
    path.join(root, ".dos-apes", "project-config.json"),
    typeof value === "string" ? value : JSON.stringify(value, null, 2),
  );
}

function run(script, args, cwd) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8" });
}

function show(res) {
  return `exit ${res.status}\nstdout: ${res.stdout}\nstderr: ${res.stderr}`;
}

// ─── Fixture: main, develop (ahead of main), a mission filed on both ────────
//
//   main:     initial.txt
//   develop:  + develop.txt        (integration branch in these tests)
//   mission M-0042 in .planning/missions/<state>/, committed on develop
//
// options:
//   integration   value written to project-config.json (omit = no file)
//   origin        also create a bare "origin" and push main + develop
//   state         mission state directory (default "todo")
function makeRepo(options = {}) {
  const root = h.mkdtemp("integration-branch-test-");
  h.git(root, "init", "-q", "--initial-branch=main");
  h.git(root, "config", "user.email", "test@test.local");
  h.git(root, "config", "user.name", "test");
  h.git(root, "config", "core.autocrlf", "false");
  fs.writeFileSync(path.join(root, ".gitignore"), ".worktrees/\n");
  fs.writeFileSync(path.join(root, "initial.txt"), "initial\n");
  h.git(root, "add", "-A");
  h.git(root, "commit", "-q", "-m", "initial");

  h.git(root, "checkout", "-q", "-b", "develop");
  fs.writeFileSync(path.join(root, "develop.txt"), "only on develop\n");
  if (options.integration !== undefined) writeProjectConfig(root, options.integration);

  const id = "M-0042";
  const branch = "feat/m-0042-fixture";
  const state = options.state || "todo";
  const dir = path.join(root, ".planning", "missions", state);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}-fixture.md`), [
    "---",
    `id: ${id}`,
    "schema_version: 2",
    "title: fixture",
    `state: ${state}`,
    "created: 2026-12-05",
    "updated: 2026-12-05",
    "workspace:",
    `  branch: ${branch}`,
    `  worktree: .worktrees/${id}`,
    "---",
    "",
    "## Workpad",
    "",
  ].join("\n"));
  h.git(root, "add", "-A");
  h.git(root, "commit", "-q", "-m", "develop work + mission");

  let origin = null;
  if (options.origin) {
    origin = h.mkdtemp("integration-branch-origin-");
    h.git(origin, "init", "-q", "--bare", "--initial-branch=main");
    h.git(root, "remote", "add", "origin", origin);
    h.git(root, "push", "-q", "origin", "main", "develop");
  }
  return { root, id, branch, origin, worktree: path.join(root, ".worktrees", id) };
}

function commitOn(root, file, text, message) {
  fs.writeFileSync(path.join(root, file), text);
  h.git(root, "add", "--", file);
  h.git(root, "commit", "-q", "-m", message);
  return h.git(root, "rev-parse", "HEAD");
}

// ─── A1 ─────────────────────────────────────────────────────────────────────

group("A1 — lib/project-config.js", () => {
  test("no file: default \"main\", not configured", () => {
    const { getIntegrationBranch, readIntegrationBranch } = loadLib();
    const root = h.mkdtemp("project-config-test-");
    assert.strictEqual(getIntegrationBranch(root), "main");
    assert.deepStrictEqual(readIntegrationBranch(root), { branch: "main", configured: false });
  });

  test("file without the key: default \"main\"", () => {
    const { getIntegrationBranch } = loadLib();
    const root = h.mkdtemp("project-config-test-");
    writeProjectConfig(root, { something_else: 1 });
    assert.strictEqual(getIntegrationBranch(root), "main");
  });

  test("unreadable file (not JSON, array, null): default \"main\"", () => {
    const { getIntegrationBranch } = loadLib();
    for (const raw of ["{ not json", "[\"develop\"]", "null", ""]) {
      const root = h.mkdtemp("project-config-test-");
      writeProjectConfig(root, raw);
      assert.strictEqual(getIntegrationBranch(root), "main", `raw: ${raw}`);
    }
  });

  test("a directory where the file should be: default \"main\"", () => {
    const { getIntegrationBranch } = loadLib();
    const root = h.mkdtemp("project-config-test-");
    fs.mkdirSync(path.join(root, ".dos-apes", "project-config.json"), { recursive: true });
    assert.strictEqual(getIntegrationBranch(root), "main");
  });

  test("configured values are returned as written", () => {
    const { getIntegrationBranch, readIntegrationBranch } = loadLib();
    for (const name of ["develop", "release/1.x", "trunk_2", "main"]) {
      const root = h.mkdtemp("project-config-test-");
      writeProjectConfig(root, { integration_branch: name });
      assert.strictEqual(getIntegrationBranch(root), name);
      assert.deepStrictEqual(readIntegrationBranch(root), { branch: name, configured: true });
    }
  });

  test("a UTF-8 BOM in front of the JSON is tolerated", () => {
    const { getIntegrationBranch } = loadLib();
    const root = h.mkdtemp("project-config-test-");
    writeProjectConfig(root, "﻿" + JSON.stringify({ integration_branch: "develop" }));
    assert.strictEqual(getIntegrationBranch(root), "develop");
  });

  test("a value outside ^[A-Za-z0-9._/-]+$ throws INVALID_INTEGRATION_BRANCH", () => {
    const { getIntegrationBranch } = loadLib();
    for (const bad of ["two words", "x;rm -rf .", "a&b", "$(id)", "", "dev~1", "a:b", 5, null, true, ["main"], {}]) {
      const root = h.mkdtemp("project-config-test-");
      writeProjectConfig(root, { integration_branch: bad });
      assert.throws(
        () => getIntegrationBranch(root),
        (err) => err.code === "INVALID_INTEGRATION_BRANCH" && /integration_branch/.test(err.message),
        `accepted ${JSON.stringify(bad)}`,
      );
    }
  });

  test("a value starting with \"-\" throws (it would be read as a git option)", () => {
    const { getIntegrationBranch } = loadLib();
    const root = h.mkdtemp("project-config-test-");
    writeProjectConfig(root, { integration_branch: "--upload-pack=x" });
    assert.throws(() => getIntegrationBranch(root), (err) => err.code === "INVALID_INTEGRATION_BRANCH");
  });

  test("resolveIntegrationRef: local branch first, then origin/<branch>, else null", () => {
    const { resolveIntegrationRef } = loadLib();
    const repo = makeRepo({ integration: { integration_branch: "develop" }, origin: true });
    assert.deepStrictEqual(resolveIntegrationRef(repo.root),
      { branch: "develop", ref: "develop", source: "local" });

    h.git(repo.root, "checkout", "-q", "main");
    writeProjectConfig(repo.root, { integration_branch: "develop" });
    h.git(repo.root, "branch", "-q", "-D", "develop");
    assert.deepStrictEqual(resolveIntegrationRef(repo.root),
      { branch: "develop", ref: "origin/develop", source: "origin" });

    writeProjectConfig(repo.root, { integration_branch: "nowhere" });
    assert.strictEqual(resolveIntegrationRef(repo.root), null);
  });

  test("resolveReviewBase order: flag, integration_branch, diff_base, default", () => {
    const { resolveReviewBase } = loadLib();
    // F2: a configured branch is resolved against git, so this root is a repo.
    const configured = makeRepo({ integration: { integration_branch: "develop" } }).root;
    const bare = h.mkdtemp("project-config-test-");

    assert.deepStrictEqual(resolveReviewBase({ flag: "rel", roots: [configured], diffBase: "trunk" }),
      { base: "rel", base_source: "flag" });
    assert.deepStrictEqual(resolveReviewBase({ roots: [configured], diffBase: "trunk" }),
      { base: "develop", base_source: "integration_branch" });
    assert.deepStrictEqual(resolveReviewBase({ roots: [bare, configured], diffBase: "trunk" }),
      { base: "develop", base_source: "integration_branch" });
    assert.deepStrictEqual(resolveReviewBase({ roots: [bare], diffBase: "trunk" }),
      { base: "trunk", base_source: "diff_base" });
    assert.deepStrictEqual(resolveReviewBase({ roots: [bare] }),
      { base: "main", base_source: "default" });
  });
});

group("F2 — the review base resolves integration_branch local-then-origin", () => {
  test("resolveReviewBase: local branch, then origin/<branch>; base_source stays integration_branch", () => {
    const { resolveReviewBase } = loadLib();
    const repo = makeRepo({ integration: { integration_branch: "develop" }, origin: true });
    assert.deepStrictEqual(resolveReviewBase({ roots: [repo.root], diffBase: "trunk" }),
      { base: "develop", base_source: "integration_branch" });
    h.git(repo.root, "checkout", "-q", "main");
    writeProjectConfig(repo.root, { integration_branch: "develop" });
    h.git(repo.root, "branch", "-q", "-D", "develop");
    assert.deepStrictEqual(resolveReviewBase({ roots: [repo.root], diffBase: "trunk" }),
      { base: "origin/develop", base_source: "integration_branch" });
  });

  test("resolveReviewBase: neither ref exists — throws, naming both", () => {
    const { resolveReviewBase } = loadLib();
    const repo = makeRepo({ integration: { integration_branch: "nowhere" }, origin: true });
    let err = null;
    try { resolveReviewBase({ roots: [repo.root], diffBase: "main" }); } catch (e) { err = e; }
    assert.ok(err, "did not throw");
    assert.strictEqual(err.code, "INTEGRATION_BRANCH_UNRESOLVED");
    assert.ok(/refs\/heads\/nowhere/.test(err.message) && /origin\/nowhere/.test(err.message), err.message);
  });

  test("resolveReviewBase: --base is not resolved or checked", () => {
    const { resolveReviewBase } = loadLib();
    const repo = makeRepo({ integration: { integration_branch: "nowhere" } });
    assert.deepStrictEqual(resolveReviewBase({ flag: "anything", roots: [repo.root] }),
      { base: "anything", base_source: "flag" });
  });

  // The harness project has main and feat/x; main becomes origin-only develop.
  function originOnlyDevelop() {
    const proj = h.makeProject();
    const origin = h.mkdtemp("integration-branch-origin-");
    h.git(origin, "init", "-q", "--bare", "--initial-branch=develop");
    h.git(proj.root, "remote", "add", "origin", origin);
    h.git(proj.root, "push", "-q", "origin", "main:develop");
    h.git(proj.root, "fetch", "-q", "origin");
    const current = h.git(proj.root, "rev-parse", "--abbrev-ref", "HEAD");
    if (current === "main") h.git(proj.root, "checkout", "-q", "--detach");
    h.git(proj.root, "branch", "-q", "-D", "main");
    return proj;
  }

  test("runner: only origin/develop exists — the review runs against it", () => {
    const proj = originOnlyDevelop();
    writeProjectConfig(proj.root, { integration_branch: "develop" });
    const fake = h.installFakeReviewer("codex");
    const res = h.runReview(proj, { fakes: [fake], base: null });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.base_source, "integration_branch");
    assert.strictEqual(res.record.base_sha, proj.baseSha);
  });

  test("runner: neither ref exists — refused (exit 1), both named, reviewer never run", () => {
    const proj = originOnlyDevelop();
    writeProjectConfig(proj.root, { integration_branch: "nowhere" });
    const fake = h.installFakeReviewer("codex");
    const res = h.runReview(proj, { fakes: [fake], base: null });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.strictEqual(res.json.refused, "integration_branch");
    assert.ok(/refs\/heads\/nowhere/.test(res.json.message) && /origin\/nowhere/.test(res.json.message), res.json.message);
    assert.deepStrictEqual(h.readLog(fake.log), []);
  });
});

group("F7 — shipped commands and skills do not pin --base main", () => {
  const FRAMEWORK = path.join(__dirname, "..");
  for (const dir of ["commands", "skills"]) {
    test(`no \`--base main\` in framework/${dir}/*.md`, () => {
      const hits = [];
      for (const f of fs.readdirSync(path.join(FRAMEWORK, dir))) {
        if (!f.endsWith(".md")) continue;
        const lines = fs.readFileSync(path.join(FRAMEWORK, dir, f), "utf8").split(/\r?\n/);
        lines.forEach((line, i) => { if (/--base\s+"?main\b/.test(line)) hits.push(`${f}:${i + 1}`); });
      }
      assert.deepStrictEqual(hits, [], "a pinned --base main overrides the project's integration branch");
    });
  }
});

// ─── A2: mission-worktree.js ────────────────────────────────────────────────

group("A2 — mission-worktree.js create: the base is the integration branch", () => {
  test("integration_branch develop: the new branch is cut from develop, not main", () => {
    const repo = makeRepo({ integration: { integration_branch: "develop" } });
    const res = run(WORKTREE_SCRIPT, ["create", repo.id], repo.root);
    assert.strictEqual(res.status, 0, show(res));
    assert.strictEqual(h.git(repo.worktree, "rev-parse", "HEAD"), h.git(repo.root, "rev-parse", "develop"));
    assert.ok(fs.existsSync(path.join(repo.worktree, "develop.txt")), "develop.txt missing from the worktree");
    assert.ok(/base: develop\b/.test(res.stdout), res.stdout);
  });

  test("no project config: the base is still main", () => {
    const repo = makeRepo();
    const res = run(WORKTREE_SCRIPT, ["create", repo.id], repo.root);
    assert.strictEqual(res.status, 0, show(res));
    assert.strictEqual(h.git(repo.worktree, "rev-parse", "HEAD"), h.git(repo.root, "rev-parse", "main"));
  });

  test("local branch wins over origin/<branch> when both exist", () => {
    const repo = makeRepo({ integration: { integration_branch: "develop" }, origin: true });
    const localTip = commitOn(repo.root, "local-only.txt", "not pushed\n", "local develop commit");
    assert.notStrictEqual(localTip, h.git(repo.root, "rev-parse", "origin/develop"));
    const res = run(WORKTREE_SCRIPT, ["create", repo.id], repo.root);
    assert.strictEqual(res.status, 0, show(res));
    assert.strictEqual(h.git(repo.worktree, "rev-parse", "HEAD"), localTip);
  });

  test("no local branch: origin/<branch> is the base", () => {
    const repo = makeRepo({ integration: { integration_branch: "develop" }, origin: true });
    const originTip = h.git(repo.root, "rev-parse", "origin/develop");
    h.git(repo.root, "checkout", "-q", "--detach");
    h.git(repo.root, "branch", "-q", "-D", "develop");
    const res = run(WORKTREE_SCRIPT, ["create", repo.id], repo.root);
    assert.strictEqual(res.status, 0, show(res));
    assert.strictEqual(h.git(repo.worktree, "rev-parse", "HEAD"), originTip);
    assert.ok(/base: origin\/develop\b/.test(res.stdout), res.stdout);
  });

  test("the configured branch exists nowhere: refused, names the branch, no worktree", () => {
    const repo = makeRepo({ integration: { integration_branch: "nowhere" } });
    const res = run(WORKTREE_SCRIPT, ["create", repo.id], repo.root);
    assert.notStrictEqual(res.status, 0, show(res));
    assert.ok(/nowhere/.test(res.stderr), res.stderr);
    assert.ok(!fs.existsSync(repo.worktree));
  });

  test("an unsafe integration_branch is refused before any git worktree call", () => {
    const repo = makeRepo({ integration: { integration_branch: "develop; echo x" } });
    const res = run(WORKTREE_SCRIPT, ["create", repo.id], repo.root);
    assert.notStrictEqual(res.status, 0, show(res));
    assert.ok(/integration_branch/.test(res.stderr), res.stderr);
    assert.ok(!fs.existsSync(repo.worktree));
  });
});

group("A2 — mission-worktree.js sync: the rebase target is the integration branch", () => {
  test("sync rebases the mission branch onto develop", () => {
    const repo = makeRepo({ integration: { integration_branch: "develop" }, origin: true });
    assert.strictEqual(run(WORKTREE_SCRIPT, ["create", repo.id], repo.root).status, 0);
    commitOn(repo.worktree, "mission.txt", "mission work\n", "mission commit");
    const newDevelop = commitOn(repo.root, "later.txt", "landed later\n", "develop moves on");

    const res = run(WORKTREE_SCRIPT, ["sync", repo.id], repo.root);
    assert.strictEqual(res.status, 0, show(res));
    assert.strictEqual(h.git(repo.worktree, "merge-base", "HEAD", "develop"), newDevelop);
    assert.ok(fs.existsSync(path.join(repo.worktree, "later.txt")));
    assert.ok(fs.existsSync(path.join(repo.worktree, "mission.txt")));
    assert.ok(/on develop\b/.test(res.stdout), res.stdout);
  });

  test("no local branch: sync rebases onto origin/<branch>", () => {
    const repo = makeRepo({ integration: { integration_branch: "develop" }, origin: true });
    assert.strictEqual(run(WORKTREE_SCRIPT, ["create", repo.id], repo.root).status, 0);
    commitOn(repo.worktree, "mission.txt", "mission work\n", "mission commit");
    const pushed = commitOn(repo.root, "later.txt", "landed later\n", "develop moves on");
    h.git(repo.root, "push", "-q", "origin", "develop");
    h.git(repo.root, "checkout", "-q", "--detach");
    h.git(repo.root, "branch", "-q", "-D", "develop");

    const res = run(WORKTREE_SCRIPT, ["sync", repo.id], repo.root);
    assert.strictEqual(res.status, 0, show(res));
    assert.strictEqual(h.git(repo.worktree, "merge-base", "HEAD", "origin/develop"), pushed);
    assert.ok(/on origin\/develop\b/.test(res.stdout), res.stdout);
  });

  test("an unsafe integration_branch is refused; the worktree is left alone", () => {
    const repo = makeRepo({ integration: { integration_branch: "develop" } });
    assert.strictEqual(run(WORKTREE_SCRIPT, ["create", repo.id], repo.root).status, 0);
    const before = h.git(repo.worktree, "rev-parse", "HEAD");
    writeProjectConfig(repo.root, { integration_branch: "--onto=x" });
    const res = run(WORKTREE_SCRIPT, ["sync", repo.id], repo.root);
    assert.notStrictEqual(res.status, 0, show(res));
    assert.ok(/integration_branch/.test(res.stderr), res.stderr);
    assert.strictEqual(h.git(repo.worktree, "rev-parse", "HEAD"), before);
  });
});

// ─── A2: evidence-packet.js ─────────────────────────────────────────────────

group("A2 — evidence-packet.js: the diff base is the integration branch", () => {
  function withMissionBranch(options) {
    const repo = makeRepo({ ...options, state: "review" });
    h.git(repo.root, "checkout", "-q", "-b", repo.branch);
    commitOn(repo.root, "mission.txt", "mission work\n", "mission commit");
    return repo;
  }
  const evidence = (repo, file) =>
    fs.readFileSync(path.join(repo.root, ".planning", "missions", "review", repo.id, "evidence", file), "utf8");

  test("integration_branch develop: the patch holds the mission's change only", () => {
    const repo = withMissionBranch({ integration: { integration_branch: "develop" } });
    const res = run(EVIDENCE_SCRIPT, ["generate", repo.id], repo.root);
    assert.strictEqual(res.status, 0, show(res));
    const patch = evidence(repo, "diff.patch");
    assert.ok(patch.includes("mission.txt"), "the mission's own change is missing");
    assert.ok(!patch.includes("develop.txt"), "the patch carries develop's history (diffed against main)");
    assert.ok(evidence(repo, "summary.md").includes("against `develop`"), evidence(repo, "summary.md"));
  });

  test("no project config: the diff base is still main", () => {
    const repo = withMissionBranch({});
    const res = run(EVIDENCE_SCRIPT, ["generate", repo.id], repo.root);
    assert.strictEqual(res.status, 0, show(res));
    assert.ok(evidence(repo, "diff.patch").includes("develop.txt"));
    assert.ok(evidence(repo, "summary.md").includes("against `main`"));
  });

  test("local branch wins over origin/<branch>", () => {
    const repo = withMissionBranch({ integration: { integration_branch: "develop" }, origin: true });
    const res = run(EVIDENCE_SCRIPT, ["generate", repo.id], repo.root);
    assert.strictEqual(res.status, 0, show(res));
    assert.ok(evidence(repo, "summary.md").includes("against `develop`"), evidence(repo, "summary.md"));
  });

  test("no local branch: origin/<branch> is the diff base", () => {
    const repo = withMissionBranch({ integration: { integration_branch: "develop" }, origin: true });
    h.git(repo.root, "branch", "-q", "-D", "develop");
    const res = run(EVIDENCE_SCRIPT, ["generate", repo.id], repo.root);
    assert.strictEqual(res.status, 0, show(res));
    assert.ok(evidence(repo, "summary.md").includes("against `origin/develop`"), evidence(repo, "summary.md"));
    assert.ok(!evidence(repo, "diff.patch").includes("develop.txt"));
  });

  test("an unsafe integration_branch is refused; no packet is written", () => {
    const repo = withMissionBranch({ integration: { integration_branch: "a b" } });
    const res = run(EVIDENCE_SCRIPT, ["generate", repo.id], repo.root);
    assert.notStrictEqual(res.status, 0, show(res));
    assert.ok(/integration_branch/.test(res.stderr), res.stderr);
    assert.ok(!fs.existsSync(path.join(repo.root, ".planning", "missions", "review", repo.id, "evidence")));
  });
});

// ─── A3: codex-review.js ────────────────────────────────────────────────────

group("A3 — codex-review.js: --base, then integration_branch, then diff_base", () => {
  // The harness project has `main` and `feat/x`. Renaming main to `develop`
  // leaves no `main` at all, so a run that still diffed against "main" fails.
  function developProject(options = {}) {
    const proj = h.makeProject(options);
    h.git(proj.root, "branch", "-m", "main", "develop");
    return proj;
  }
  const review = (proj, opts = {}) => {
    const fake = h.installFakeReviewer("codex");
    return { fake, res: h.runReview(proj, { fakes: [fake], base: null, ...opts }) };
  };

  test("integration_branch supplies the base when --base is absent", () => {
    const proj = developProject();
    writeProjectConfig(proj.root, { integration_branch: "develop" });
    const { res } = review(proj);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.base_source, "integration_branch");
    assert.strictEqual(res.record.base_sha, proj.baseSha);
    assert.strictEqual(res.json.base_source, "integration_branch");
  });

  test("integration_branch outranks the config's diff_base", () => {
    const proj = developProject({ config: { diff_base: "no-such-branch" } });
    writeProjectConfig(proj.root, { integration_branch: "develop" });
    const { res } = review(proj);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.base_source, "integration_branch");
  });

  test("--base outranks integration_branch", () => {
    const proj = developProject();
    writeProjectConfig(proj.root, { integration_branch: "no-such-branch" });
    const { res } = review(proj, { base: "develop" });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.base_source, "flag");
  });

  test("no integration_branch configured: diff_base supplies the base", () => {
    const proj = developProject({ config: { diff_base: "develop" } });
    const { res } = review(proj);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.base_source, "diff_base");
  });

  test("a project-config.json without the key does not shadow diff_base", () => {
    const proj = developProject({ config: { diff_base: "develop" } });
    writeProjectConfig(proj.root, { other: true });
    const { res } = review(proj);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.base_source, "diff_base");
  });

  test("a mission worktree's own project config does not choose the base: the main checkout's does", () => {
    // main:     initial.txt
    // develop:  + develop.txt                (the project's integration branch)
    // feat/x:   develop + feature.txt, and a project-config.json naming main
    // The mission pins the review head to feat/x from either checkout.
    const proj = h.makeProject({ mission: { id: "M-0061" } });
    h.git(proj.root, "checkout", "-q", "-b", "develop", "main");
    fs.writeFileSync(path.join(proj.root, "develop.txt"), "DEVELOP_ONLY_MARK\n");
    h.git(proj.root, "add", "develop.txt");
    h.git(proj.root, "commit", "-q", "-m", "develop work");
    const developSha = h.git(proj.root, "rev-parse", "HEAD");
    h.git(proj.root, "checkout", "-q", "feat/x");
    h.git(proj.root, "rebase", "-q", "develop");
    fs.writeFileSync(path.join(proj.root, "branch-config-marker.txt"), "x\n");
    h.git(proj.root, "add", "branch-config-marker.txt");
    h.git(proj.root, "commit", "-q", "-m", "branch work");
    h.git(proj.root, "checkout", "-q", "develop");
    writeProjectConfig(proj.root, { integration_branch: "develop" });

    const wt = path.join(proj.root, ".worktrees", "wt");
    h.git(proj.root, "worktree", "add", "-q", wt, "feat/x");
    writeProjectConfig(wt, { integration_branch: "main" });

    const fake = h.installFakeReviewer("codex");
    const res = h.runReview(proj, { fakes: [fake], base: null, cwd: wt, args: ["--mission", "M-0061"] });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.base_source, "integration_branch");
    assert.strictEqual(res.record.base_sha, developSha, "the base was taken from the worktree's project config");
    const sent = h.readLog(fake.log).map((e) => e.stdin).join("\n");
    assert.ok(!sent.includes("DEVELOP_ONLY_MARK"), "develop's own history was sent as part of the diff");
  });

  test("an unsafe integration_branch is refused (exit 1, field named), reviewer never run", () => {
    const proj = h.makeProject();
    writeProjectConfig(proj.root, { integration_branch: "main && echo x" });
    const { res, fake } = review(proj);
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.strictEqual(res.json.refused, "integration_branch");
    assert.deepStrictEqual(h.readLog(fake.log), []);
  });

  test("an unsafe integration_branch is refused even when --base is given", () => {
    const proj = h.makeProject();
    writeProjectConfig(proj.root, { integration_branch: "-x" });
    const { res, fake } = review(proj, { base: "main" });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.strictEqual(res.json.refused, "integration_branch");
    assert.deepStrictEqual(h.readLog(fake.log), []);
  });
});

h.cleanup();

process.stdout.write(`\nintegration-branch: ${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  for (const { name, err } of failures) {
    process.stdout.write(`\nFAIL: ${name}\n${err && err.stack ? err.stack : err}\n`);
  }
  process.exit(1);
}
