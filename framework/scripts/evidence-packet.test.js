"use strict";
//
// evidence-packet.test.js — regression coverage for evidence-packet.js.
//
// M-0011 AC-1: the generator writes its packet under
// <planning>/missions/review/<id>/evidence/, and that directory is normally
// committed on the mission branch. computeDiff() used to include it, so every
// regeneration folded the previous packet (diff.patch included) into the new
// diff: the packet was self-referential and never stable. The fix excludes the
// generator's own output directory from both `git diff` and `git diff --stat`.
//
// Run: node framework/scripts/evidence-packet.test.js
//

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

const SCRIPT = path.join(__dirname, "evidence-packet.js");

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
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

// git repo on main, mission branch with one real change, mission file in
// review/ pinned to that branch. No required verification levels, so the
// generator's pass-gate is satisfied without a verification log.
function makeProject() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "evidence-packet-test-")));
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));

  git(root, "init", "-q", "--initial-branch=main");
  git(root, "config", "user.email", "test@test.local");
  git(root, "config", "user.name", "test");
  git(root, "config", "core.autocrlf", "false");
  fs.writeFileSync(path.join(root, "initial.txt"), "initial\n");
  git(root, "add", "initial.txt");
  git(root, "commit", "-q", "-m", "initial");

  const id = "M-0077";
  const branch = "feat/m-0077-evidence";
  git(root, "checkout", "-q", "-b", branch);
  fs.writeFileSync(path.join(root, "feature.txt"), "added by mission\n");

  const reviewDir = path.join(root, ".planning", "missions", "review");
  fs.mkdirSync(reviewDir, { recursive: true });
  fs.writeFileSync(
    path.join(reviewDir, `${id}-evidence.md`),
    [
      "---",
      `id: ${id}`,
      "schema_version: 2",
      "title: evidence packet stability",
      "state: review",
      "created: 2026-12-04",
      "updated: 2026-12-04",
      "workspace:",
      `  branch: ${branch}`,
      `  worktree: .worktrees/${id}`,
      "---",
      "",
      "## Workpad",
      "",
    ].join("\n")
  );
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "feature change");

  const evidenceDir = path.join(reviewDir, id, "evidence");
  return { root, id, evidenceDir };
}

function generate(proj) {
  const res = spawnSync(process.execPath, [SCRIPT, "generate", proj.id], {
    cwd: proj.root,
    encoding: "utf8",
  });
  assert.strictEqual(res.status, 0, `generate failed (exit ${res.status}):\n${res.stderr}`);
  return {
    patch: fs.readFileSync(path.join(proj.evidenceDir, "diff.patch")),
    stat: fs.readFileSync(path.join(proj.evidenceDir, "diff-stats.txt")),
  };
}

group("computeDiff excludes the generator's own evidence directory (M-0011 AC-1)", () => {
  test("generate, commit the packet, generate again: diff.patch is byte-identical", () => {
    const proj = makeProject();
    const first = generate(proj);

    // Committing the packet on the mission branch is the normal flow; it is
    // not a change to the work under review.
    git(proj.root, "add", "-A");
    git(proj.root, "commit", "-q", "-m", "evidence packet");

    const second = generate(proj);
    assert.ok(
      first.patch.equals(second.patch),
      "diff.patch changed between generations:\n--- first\n" +
        first.patch.toString("utf8") + "\n--- second\n" + second.patch.toString("utf8")
    );
    assert.ok(first.stat.equals(second.stat), "diff-stats.txt changed between generations:\n" +
      second.stat.toString("utf8"));
  });

  test("neither diff.patch nor diff-stats.txt mentions the evidence directory", () => {
    const proj = makeProject();
    generate(proj);
    git(proj.root, "add", "-A");
    git(proj.root, "commit", "-q", "-m", "evidence packet");
    const { patch, stat } = generate(proj);
    const evidenceRel = `.planning/missions/review/${proj.id}/evidence`;
    assert.ok(!patch.toString("utf8").includes(evidenceRel), "diff.patch includes the evidence dir");
    assert.ok(!stat.toString("utf8").includes(`${proj.id}/evidence`), "diff-stats.txt includes the evidence dir");
    // The real change is still there.
    assert.ok(patch.toString("utf8").includes("feature.txt"), "diff.patch lost the real change");
  });

  test("generating from a subdirectory excludes the same directory", () => {
    const proj = makeProject();
    generate(proj);
    git(proj.root, "add", "-A");
    git(proj.root, "commit", "-q", "-m", "evidence packet");
    const sub = path.join(proj.root, ".planning");
    const res = spawnSync(process.execPath, [SCRIPT, "generate", proj.id], {
      cwd: sub,
      encoding: "utf8",
    });
    assert.strictEqual(res.status, 0, res.stderr);
    const patch = fs.readFileSync(path.join(proj.evidenceDir, "diff.patch"), "utf8");
    assert.ok(!patch.includes(`${proj.id}/evidence`), "subdirectory run included the evidence dir");
  });
});

// R2: the companion directory (and the packet inside it) follows the mission
// between lanes, so a packet committed under review/ can sit under doing/ (or
// any other lane) the next time the generator runs.
group("evidence exclusion covers every lane (M-0011 R2)", () => {
  test("generate, commit, move the companion dir to doing/, generate again: no earlier packet in diff.patch", () => {
    const proj = makeProject();
    generate(proj);
    git(proj.root, "add", "-A");
    git(proj.root, "commit", "-q", "-m", "evidence packet");

    const missions = path.join(proj.root, ".planning", "missions");
    fs.mkdirSync(path.join(missions, "doing"), { recursive: true });
    git(proj.root, "mv", `.planning/missions/review/${proj.id}`, `.planning/missions/doing/${proj.id}`);
    git(proj.root, "commit", "-q", "-m", "companion dir to doing/");

    const { patch, stat } = generate(proj);
    const text = patch.toString("utf8");
    assert.ok(!text.includes(`${proj.id}/evidence`),
      "diff.patch contains an earlier evidence packet:\n" + text);
    assert.ok(!stat.toString("utf8").includes(`${proj.id}/evidence`),
      "diff-stats.txt lists an earlier evidence packet:\n" + stat.toString("utf8"));
    assert.ok(text.includes("feature.txt"), "diff.patch lost the real change");
  });
});

// ─── Teardown ───────────────────────────────────────────────────────────────

for (const c of cleanups) {
  try { c(); } catch (_) { /* best-effort */ }
}

if (failed > 0) {
  process.stderr.write(`\n${failed} test(s) failed:\n`);
  for (const { name, err } of failures) {
    process.stderr.write(`\n  ✗ ${name}\n`);
    process.stderr.write(`    ${err.stack || err.message}\n`);
  }
  process.stderr.write(`\n${passed} passed, ${failed} failed\n`);
  process.exit(1);
}
process.stdout.write(`\n${passed} passed\n`);
