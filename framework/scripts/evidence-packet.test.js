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

group("auto-review lookup is runtime-neutral (M-0017 D3)", () => {
  // Write <root>/<dir>/auto-reviews/<name> with a set modification time.
  function review(proj, dir, name, text, mtime) {
    const file = path.join(proj.root, dir, "auto-reviews", name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    fs.utimesSync(file, mtime, mtime);
  }
  const OLD = new Date("2026-12-01T10:00:00Z");
  const NEW = new Date("2026-12-02T10:00:00Z");
  const copied = (proj) => fs.readFileSync(path.join(proj.evidenceDir, "auto-review.md"), "utf8");
  const summary = (proj) => fs.readFileSync(path.join(proj.evidenceDir, "summary.md"), "utf8");

  test("a review under .claude/auto-reviews/ is still found", () => {
    const proj = makeProject();
    review(proj, ".claude", `${proj.id}-a.md`, "CLAUDE_REVIEW", OLD);
    generate(proj);
    assert.strictEqual(copied(proj), "CLAUDE_REVIEW");
    assert.ok(summary(proj).includes(".claude/auto-reviews/"), summary(proj));
  });

  test("a review under .dos-apes/auto-reviews/ is found", () => {
    const proj = makeProject();
    review(proj, ".dos-apes", `${proj.id}-a.md`, "NEUTRAL_REVIEW", OLD);
    generate(proj);
    assert.strictEqual(copied(proj), "NEUTRAL_REVIEW");
    assert.ok(summary(proj).includes(".dos-apes/auto-reviews/"), summary(proj));
  });

  test("with reviews in both, the newest wins, whichever directory holds it", () => {
    let proj = makeProject();
    review(proj, ".claude", `${proj.id}-a.md`, "CLAUDE_OLD", OLD);
    review(proj, ".dos-apes", `${proj.id}-b.md`, "NEUTRAL_NEW", NEW);
    generate(proj);
    assert.strictEqual(copied(proj), "NEUTRAL_NEW");

    proj = makeProject();
    review(proj, ".claude", `${proj.id}-a.md`, "CLAUDE_NEW", NEW);
    review(proj, ".dos-apes", `${proj.id}-b.md`, "NEUTRAL_OLD", OLD);
    generate(proj);
    assert.strictEqual(copied(proj), "CLAUDE_NEW");
  });

  test("another mission's review and a non-.md file are not picked up", () => {
    const proj = makeProject();
    review(proj, ".dos-apes", "M-0078-a.md", "OTHER_MISSION", NEW);
    review(proj, ".dos-apes", `${proj.id}-a.txt`, "NOT_MD", NEW);
    generate(proj);
    assert.ok(!fs.existsSync(path.join(proj.evidenceDir, "auto-review.md")));
    const text = summary(proj);
    assert.ok(text.includes(".dos-apes/auto-reviews/") && text.includes(".claude/auto-reviews/"),
      "the summary does not name both directories it looked in: " + text);
  });
});

// ─── Verified and unverified entries, --strict (M-0019 A4) ──────────────────

const crypto = require("crypto");

function companionDir(proj) {
  return path.join(proj.root, ".planning", "missions", "review", proj.id);
}

function appendEntry(proj, entry) {
  const dir = companionDir(proj);
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, "verification.jsonl"), JSON.stringify(entry) + "\n");
}

let outputSeq = 0;
// A runner entry with its output file on disk, as verify-run.js leaves them.
function runnerEntry(proj, { level = "L0", check = "build", outcome = "pass", text = "built ok\n" } = {}) {
  const rel = `verification/${level}-${check}-20261210T19022812${outputSeq++}Z.log`;
  const abs = path.join(companionDir(proj), rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
  const entry = {
    timestamp: "2026-12-10T19:02:28Z", level, level_name: "x", outcome, duration_ms: 5, details: {},
    summary: `${check}: exited ${outcome === "pass" ? 0 : 1}`, source: "runner", check,
    command: `npm run ${check}`, exit_code: outcome === "pass" ? 0 : 1,
    started_at: "2026-12-10T19:02:28.000Z", ended_at: "2026-12-10T19:02:28.005Z",
    output_path: rel, output_sha256: crypto.createHash("sha256").update(text).digest("hex"),
  };
  appendEntry(proj, entry);
  return { entry, abs };
}

function plainEntry(level, outcome, summary, source) {
  const e = { timestamp: "2026-12-10T19:00:00Z", level, level_name: "x", outcome, duration_ms: null, details: {}, summary };
  if (source) e.source = source;
  return e;
}

function generateRaw(proj, extra = []) {
  return spawnSync(process.execPath, [SCRIPT, "generate", proj.id, ...extra], { cwd: proj.root, encoding: "utf8" });
}

function status(proj) {
  return JSON.parse(fs.readFileSync(path.join(proj.evidenceDir, "verification-status.json"), "utf8"));
}

group("every entry is marked verified or unverified (M-0019 A4)", () => {
  test("a runner entry whose output file is intact is verified", () => {
    const proj = makeProject();
    runnerEntry(proj);
    assert.strictEqual(generateRaw(proj).status, 0);
    const st = status(proj);
    assert.strictEqual(st.entries.length, 1);
    assert.strictEqual(st.entries[0].status, "verified");
    assert.strictEqual(st.entries[0].source, "runner");
    const text = fs.readFileSync(path.join(proj.evidenceDir, "summary.md"), "utf8");
    assert.ok(/\| verified \|/.test(text), "summary.md does not mark the entry: " + text);
  });

  test("the packet carries the runner's output files", () => {
    const proj = makeProject();
    const { entry } = runnerEntry(proj, { text: "the build said this\n" });
    generateRaw(proj);
    assert.strictEqual(fs.readFileSync(path.join(proj.evidenceDir, entry.output_path), "utf8"), "the build said this\n");
  });

  test("a runner entry whose output file was deleted is unverified", () => {
    const proj = makeProject();
    const { abs } = runnerEntry(proj);
    fs.rmSync(abs);
    assert.strictEqual(generateRaw(proj).status, 0);
    const e = status(proj).entries[0];
    assert.strictEqual(e.status, "unverified");
    assert.ok(/missing/.test(e.reason), e.reason);
  });

  test("a runner entry whose output file was altered is unverified", () => {
    const proj = makeProject();
    const { abs } = runnerEntry(proj);
    fs.appendFileSync(abs, "one more line\n");
    generateRaw(proj);
    const e = status(proj).entries[0];
    assert.strictEqual(e.status, "unverified");
    assert.ok(/sha256/.test(e.reason), e.reason);
  });

  test("a runner entry pointing outside the mission's verification directory is unverified", () => {
    const proj = makeProject();
    const text = "elsewhere\n";
    fs.writeFileSync(path.join(proj.root, "elsewhere.log"), text);
    appendEntry(proj, {
      ...plainEntry("L0", "pass", "build", "runner"), check: "build", exit_code: 0,
      output_path: "../../../../elsewhere.log", output_sha256: crypto.createHash("sha256").update(text).digest("hex"),
    });
    generateRaw(proj);
    assert.strictEqual(status(proj).entries[0].status, "unverified");
  });

  test("a runner entry that says pass with a non-zero exit code is unverified", () => {
    const proj = makeProject();
    const { entry } = runnerEntry(proj, { outcome: "fail" });
    fs.rmSync(path.join(companionDir(proj), "verification.jsonl"));
    appendEntry(proj, { ...entry, outcome: "pass" });
    generateRaw(proj);
    assert.strictEqual(status(proj).entries[0].status, "unverified");
  });

  test("a runner pass whose check script reported fail (exit 0) is unverified", () => {
    const proj = makeProject();
    const { entry } = runnerEntry(proj, { level: "L5", check: "secrets" });
    fs.rmSync(path.join(companionDir(proj), "verification.jsonl"));
    appendEntry(proj, { ...entry, details: { reported_outcome: "fail" } });
    assert.notStrictEqual(generateRaw(proj, ["--strict"]).status, 0);
    const e = status(proj).entries[0];
    assert.strictEqual(e.status, "unverified");
    assert.ok(/reported fail/.test(e.reason), e.reason);
  });

  test("script entries are verified by source; manual and legacy entries are unverified", () => {
    const proj = makeProject();
    appendEntry(proj, plainEntry("L2.5", "pass", "Coverage 91%", "script"));
    appendEntry(proj, plainEntry("L1", "pass", "lint clean", "manual"));
    appendEntry(proj, plainEntry("L2", "pass", "tests pass"));
    assert.strictEqual(generateRaw(proj).status, 0, "without --strict an unverified entry does not stop the packet");
    assert.deepStrictEqual(
      status(proj).entries.map((e) => [e.source, e.status]),
      [["script", "verified"], ["manual", "unverified"], ["legacy", "unverified"]]
    );
  });
});

group("--strict (M-0019 A4)", () => {
  test("fails on a manual pass and names it", () => {
    const proj = makeProject();
    runnerEntry(proj);
    appendEntry(proj, plainEntry("L1", "pass", "lint clean", "manual"));
    const res = generateRaw(proj, ["--strict"]);
    assert.notStrictEqual(res.status, 0);
    assert.ok(/L1/.test(res.stderr) && /manual/.test(res.stderr) && /lint clean/.test(res.stderr), res.stderr);
    assert.ok(!/L0/.test(res.stderr.split("\n").filter((l) => /unverified/.test(l) && /build/.test(l)).join("")), res.stderr);
  });

  test("fails on a legacy pass and names it", () => {
    const proj = makeProject();
    appendEntry(proj, plainEntry("L2", "pass", "tests pass"));
    const res = generateRaw(proj, ["--strict"]);
    assert.notStrictEqual(res.status, 0);
    assert.ok(/L2/.test(res.stderr) && /legacy/.test(res.stderr), res.stderr);
  });

  test("names every unverified pass, not only the first", () => {
    const proj = makeProject();
    appendEntry(proj, plainEntry("L1", "pass", "lint clean", "manual"));
    appendEntry(proj, plainEntry("L2", "pass", "tests pass"));
    const res = generateRaw(proj, ["--strict"]);
    assert.ok(/lint clean/.test(res.stderr) && /tests pass/.test(res.stderr), res.stderr);
  });

  test("fails on a runner pass whose output file was altered", () => {
    const proj = makeProject();
    const { abs } = runnerEntry(proj);
    fs.writeFileSync(abs, "rewritten\n");
    assert.notStrictEqual(generateRaw(proj, ["--strict"]).status, 0);
  });

  test("passes on runner and script entries and on a skip with a reason", () => {
    const proj = makeProject();
    runnerEntry(proj);
    runnerEntry(proj, { level: "L1", check: "lint" });
    appendEntry(proj, plainEntry("L2.5", "pass", "Coverage 91%", "script"));
    appendEntry(proj, plainEntry("L6", "skip", "No UI in this mission", "manual"));
    const res = generateRaw(proj, ["--strict"]);
    assert.strictEqual(res.status, 0, res.stderr);
    assert.ok(fs.existsSync(path.join(proj.evidenceDir, "summary.md")));
  });

  test("the flag is accepted before the mission id as well", () => {
    const proj = makeProject();
    appendEntry(proj, plainEntry("L1", "pass", "lint clean", "manual"));
    const res = spawnSync(process.execPath, [SCRIPT, "generate", "--strict", proj.id], { cwd: proj.root, encoding: "utf8" });
    assert.notStrictEqual(res.status, 0);
    assert.ok(/lint clean/.test(res.stderr), res.stderr);
  });

  test("a skip with no reason is refused", () => {
    const proj = makeProject();
    appendEntry(proj, plainEntry("L6", "skip", "", "manual"));
    const res = generateRaw(proj, ["--strict"]);
    assert.notStrictEqual(res.status, 0);
    assert.ok(/L6/.test(res.stderr) && /reason/.test(res.stderr), res.stderr);
  });

  test("a failed runner attempt followed by a passing one does not fail the packet", () => {
    const proj = makeProject();
    runnerEntry(proj, { outcome: "fail" });
    runnerEntry(proj);
    assert.strictEqual(generateRaw(proj, ["--strict"]).status, 0);
  });

  // L0 has one check and L1 has two, as in the installer's default file.
  function withChecks(proj) {
    fs.mkdirSync(path.join(proj.root, ".dos-apes"), { recursive: true });
    fs.writeFileSync(path.join(proj.root, ".dos-apes", "verification.json"), JSON.stringify({
      checks: {
        build: { level: "L0", command: "npm run build" },
        typecheck: { level: "L1", command: "npm run typecheck" },
        lint: { level: "L1", command: "npm run lint" },
      },
    }));
    return proj;
  }

  test("an old unverified pass is superseded once every check at its level is re-run through the runner", () => {
    const proj = withChecks(makeProject());
    appendEntry(proj, plainEntry("L0", "pass", "build ok (typed by hand)"));
    appendEntry(proj, plainEntry("L1", "pass", "lint and types clean", "manual"));
    runnerEntry(proj);
    runnerEntry(proj, { level: "L1", check: "lint" });
    runnerEntry(proj, { level: "L1", check: "typecheck" });
    const res = generateRaw(proj, ["--strict"]);
    assert.strictEqual(res.status, 0, res.stderr);
    const st = status(proj).entries;
    assert.deepStrictEqual(st.map((e) => e.superseded), [true, true, false, false, false]);
    assert.strictEqual(st[0].status, "unverified", "a superseded entry is still marked");
  });

  test("re-running one of a level's two checks does not supersede a hand-written pass for the level", () => {
    const proj = withChecks(makeProject());
    appendEntry(proj, plainEntry("L1", "pass", "lint and types clean", "manual"));
    runnerEntry(proj, { level: "L1", check: "lint" });
    const res = generateRaw(proj, ["--strict"]);
    assert.notStrictEqual(res.status, 0);
    assert.ok(/lint and types clean/.test(res.stderr), res.stderr);
    assert.strictEqual(status(proj).entries[0].superseded, false);
  });

  test("with no check defined for the level, a runner entry for some check does not supersede a hand-written pass", () => {
    const proj = makeProject();
    appendEntry(proj, plainEntry("L1", "pass", "lint and types clean", "manual"));
    runnerEntry(proj, { level: "L1", check: "lint" });
    assert.notStrictEqual(generateRaw(proj, ["--strict"]).status, 0);
  });

  test("a hand-written pass is superseded by a later skip with a reason at the same level", () => {
    const proj = makeProject();
    appendEntry(proj, plainEntry("L4", "pass", "components wired (typed by hand)"));
    appendEntry(proj, plainEntry("L4", "skip", "No UI in this mission", "manual"));
    const res = generateRaw(proj, ["--strict"]);
    assert.strictEqual(res.status, 0, res.stderr);
    assert.deepStrictEqual(status(proj).entries.map((e) => e.superseded), [true, false]);
  });

  test("a hand-written pass is superseded by a later check script entry at the same level", () => {
    const proj = makeProject();
    appendEntry(proj, plainEntry("L2.5", "pass", "coverage fine (typed by hand)"));
    appendEntry(proj, plainEntry("L2.5", "pass", "Coverage 91%", "script"));
    assert.strictEqual(generateRaw(proj, ["--strict"]).status, 0);
  });

  test("a verified skip does not supersede a runner entry for a check", () => {
    const proj = withChecks(makeProject());
    const { abs } = runnerEntry(proj);
    fs.writeFileSync(abs, "rewritten\n");
    appendEntry(proj, plainEntry("L0", "skip", "not needed", "script"));
    assert.notStrictEqual(generateRaw(proj, ["--strict"]).status, 0);
  });

  test("a pipe, a backslash or a line break in an entry does not change the entries table", () => {
    const proj = makeProject();
    appendEntry(proj, { ...plainEntry("L0", "skip", "n/a", "manual"), check: "a|b\\|c\nd\re\u2028f" });
    generateRaw(proj, []);
    const summaryMd = fs.readFileSync(path.join(proj.evidenceDir, "summary.md"), "utf8");
    const row = summaryMd.split("\n").find((l) => l.startsWith("| 1 |"));
    assert.ok(row, summaryMd);
    assert.ok(row.includes("a\\|b\\\\\\|c d e f"), row);
    assert.strictEqual(row.split(/(?<!\\)(?:\\\\)*\|/).length, 9, row);
  });

  test("an unverified pass written AFTER the runner entry is not superseded", () => {
    const proj = makeProject();
    runnerEntry(proj);
    appendEntry(proj, plainEntry("L0", "pass", "build ok (typed by hand)", "manual"));
    assert.notStrictEqual(generateRaw(proj, ["--strict"]).status, 0);
  });

  test("a strict failure still leaves the packet on disk, with the entries marked", () => {
    const proj = makeProject();
    appendEntry(proj, plainEntry("L1", "pass", "lint clean", "manual"));
    generateRaw(proj, ["--strict"]);
    assert.strictEqual(status(proj).entries[0].status, "unverified");
    assert.strictEqual(status(proj).strict.ok, false);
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
