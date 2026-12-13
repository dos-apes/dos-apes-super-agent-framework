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

  test("script, manual and legacy entries are unverified: a source label is not evidence", () => {
    const proj = makeProject();
    appendEntry(proj, plainEntry("L2.5", "pass", "Coverage 91%", "script"));
    appendEntry(proj, plainEntry("L1", "pass", "lint clean", "manual"));
    appendEntry(proj, plainEntry("L2", "pass", "tests pass"));
    assert.strictEqual(generateRaw(proj).status, 0, "without --strict an unverified entry does not stop the packet");
    assert.deepStrictEqual(
      status(proj).entries.map((e) => [e.source, e.status]),
      [["script", "unverified"], ["manual", "unverified"], ["legacy", "unverified"]]
    );
  });
});

// ─── CPO ruling F1 (2026-12-10): only the runner verifies ───────────────────

const { MissionTracker: TrackerForF1 } = require("../lib/mission-tracker.js");

function levelRow(proj, level) {
  const text = fs.readFileSync(path.join(proj.evidenceDir, "summary.md"), "utf8");
  const table = text.slice(text.indexOf("## Verification levels"), text.indexOf("## Verification entries"));
  return table.split("\n").find((l) => l.startsWith(`| ${level} |`)) || "";
}

// Records an L8 review the way codex-review.js leaves it: the review file,
// codex.last_review_path on the mission, and the "script" log entry.
function l8Review(proj, { verdict = "accept", findings = [], entryVerdict, writeFile = true, entryOverrides = {} } = {}) {
  const rel = `.dos-apes/codex-reviews/${proj.id}/20261210T190228000Z.json`;
  const review = { verdict, confidence: 0.9, summary: "s", findings, head_sha: "abc123", provider: "codex" };
  if (writeFile) {
    fs.mkdirSync(path.dirname(path.join(proj.root, rel)), { recursive: true });
    fs.writeFileSync(path.join(proj.root, rel), JSON.stringify(review));
  }
  new TrackerForF1({ root: path.join(proj.root, ".planning", "missions") })
    .setCodexState(proj.id, { last_verdict: verdict === "accept" ? "accepted" : "findings-reported", last_run_at: "2026-12-10T19:02:28.000Z", last_review_path: rel });
  const v = entryVerdict || verdict;
  appendEntry(proj, {
    ...plainEntry("L8", v === "accept" ? "pass" : "fail", `Codex L8: ${v}`, "script"),
    details: { mission_id: proj.id, verdict: v, confidence: 0.9, findings_count: findings.length, head_sha: "abc123" },
    ...entryOverrides,
  });
  return rel;
}

group("F1 — only the runner verifies (CPO ruling 2026-12-10)", () => {
  test("the reproduction: a runner fail, then a pass labelled script, is refused and the summary shows L0 fail", () => {
    const proj = makeProject();
    runnerEntry(proj, { outcome: "fail", text: "error TS2304\n" });
    appendEntry(proj, plainEntry("L0", "pass", "build ok", "script"));
    const res = generateRaw(proj, ["--strict"]);
    assert.notStrictEqual(res.status, 0, "--strict accepted it:\n" + res.stdout);
    const st = status(proj);
    assert.strictEqual(st.entries[1].status, "unverified");
    assert.ok(/\| fail \|/.test(levelRow(proj, "L0")), "L0 row: " + levelRow(proj, "L0"));
    assert.ok(/build ok/.test(res.stderr), res.stderr);
  });

  test("a label is not evidence: a script entry at any level but L8 is unverified", () => {
    const proj = makeProject();
    appendEntry(proj, plainEntry("L2.5", "pass", "Coverage 91%", "script"));
    assert.notStrictEqual(generateRaw(proj, ["--strict"]).status, 0);
    assert.strictEqual(status(proj).entries[0].status, "unverified");
  });

  test("a check script run directly is unverified; the same script through the runner is verified", () => {
    const proj = makeProject();
    // What check-coverage.sh writes when run directly: through log-verification.js.
    appendEntry(proj, { ...plainEntry("L2.5", "pass", "Coverage 91% (threshold 80%)", "manual"), details: { coverage: 91 } });
    assert.notStrictEqual(generateRaw(proj, ["--strict"]).status, 0);
    assert.strictEqual(status(proj).entries[0].status, "unverified");
    assert.ok(!/\| pass \|/.test(levelRow(proj, "L2.5")), levelRow(proj, "L2.5"));
    // The same script through the runner.
    const { entry } = runnerEntry(proj, { level: "L2.5", check: "coverage" });
    assert.strictEqual(entry.source, "runner");
    fs.mkdirSync(path.join(proj.root, ".dos-apes"), { recursive: true });
    fs.writeFileSync(path.join(proj.root, ".dos-apes", "verification.json"),
      JSON.stringify({ checks: { coverage: { level: "L2.5", command: "bash scripts/check-coverage.sh" } } }));
    const res = generateRaw(proj, ["--strict"]);
    assert.strictEqual(res.status, 0, res.stderr);
    assert.strictEqual(status(proj).entries[1].status, "verified");
    assert.ok(/\| pass \|/.test(levelRow(proj, "L2.5")), levelRow(proj, "L2.5"));
  });

  test("the L8 entry is verified when the review file the mission records is present and agrees", () => {
    const proj = makeProject();
    l8Review(proj);
    const res = generateRaw(proj, ["--strict"]);
    assert.strictEqual(res.status, 0, res.stderr);
    assert.strictEqual(status(proj).entries[0].status, "verified");
    assert.ok(/\| pass \|/.test(levelRow(proj, "L8")), levelRow(proj, "L8"));
  });

  test("the L8 entry is unverified when the review file is missing", () => {
    const proj = makeProject();
    l8Review(proj, { writeFile: false });
    assert.notStrictEqual(generateRaw(proj, ["--strict"]).status, 0);
    const e = status(proj).entries[0];
    assert.strictEqual(e.status, "unverified");
    assert.ok(/missing/.test(e.reason), e.reason);
  });

  test("the L8 entry is unverified when the mission records no review", () => {
    const proj = makeProject();
    appendEntry(proj, { ...plainEntry("L8", "pass", "Codex L8: accept", "script"), details: { mission_id: proj.id, verdict: "accept", findings_count: 0 } });
    assert.notStrictEqual(generateRaw(proj, ["--strict"]).status, 0);
    assert.strictEqual(status(proj).entries[0].status, "unverified");
  });

  test("the L8 entry is unverified when it disagrees with the review: verdict, outcome, findings count, head, mission", () => {
    const cases = [
      { verdict: "revise", entryVerdict: "accept" },
      { entryOverrides: { outcome: "fail" } },
      { findings: [{ severity: "high", title: "x" }], entryOverrides: { details: { mission_id: "M-0077", verdict: "accept", findings_count: 0, head_sha: "abc123" } } },
      { entryOverrides: { details: { mission_id: "M-0077", verdict: "accept", findings_count: 0, head_sha: "fff999" } } },
      { entryOverrides: { details: { mission_id: "M-0001", verdict: "accept", findings_count: 0, head_sha: "abc123" } } },
    ];
    for (const c of cases) {
      const proj = makeProject();
      l8Review(proj, c);
      generateRaw(proj, []);
      const e = status(proj).entries[0];
      assert.strictEqual(e.status, "unverified", JSON.stringify(c));
      assert.ok(/does not agree/.test(e.reason), e.reason);
    }
  });

  test("an unverified entry never sets a level's outcome: a hand-written pass alone leaves the level without one", () => {
    const proj = makeProject();
    appendEntry(proj, plainEntry("L1", "pass", "lint clean", "manual"));
    generateRaw(proj, []);
    const row = levelRow(proj, "L1");
    assert.ok(row && !/\| pass \|/.test(row) && /no verified run/.test(row), "L1 row: " + row);
  });

  test("an unverified fail does not override a verified pass", () => {
    const proj = makeProject();
    runnerEntry(proj);
    appendEntry(proj, plainEntry("L0", "fail", "typed by hand", "manual"));
    assert.strictEqual(generateRaw(proj, ["--strict"]).status, 0);
    assert.ok(/\| pass \|/.test(levelRow(proj, "L0")), levelRow(proj, "L0"));
  });

  test("a required level with only a hand-written pass is not a passing level", () => {
    const proj = makeProject();
    const file = path.join(proj.root, ".planning", "missions", "review", `${proj.id}-evidence.md`);
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("workspace:", "verification:\n  required_levels:\n    - L0\nworkspace:"));
    appendEntry(proj, plainEntry("L0", "pass", "build ok", "manual"));
    const res = generateRaw(proj, []);
    assert.notStrictEqual(res.status, 0);
    assert.ok(/missing required passing verification level/.test(res.stderr) && /L0/.test(res.stderr), res.stderr);
    runnerEntry(proj);
    assert.strictEqual(generateRaw(proj, []).status, 0);
  });

  test("--strict refuses a level whose latest verified entry is fail", () => {
    const proj = makeProject();
    runnerEntry(proj, { outcome: "fail", text: "1 failing\n", level: "L2", check: "test" });
    const res = generateRaw(proj, ["--strict"]);
    assert.notStrictEqual(res.status, 0);
    assert.ok(/L2/.test(res.stderr) && /latest verified .*fail/.test(res.stderr), res.stderr);
    assert.strictEqual(generateRaw(proj, []).status, 0, "without --strict a failing optional level does not refuse the packet");
  });

  test("--strict accepts that level after a later verified pass, or a later skip with a reason", () => {
    let proj = makeProject();
    runnerEntry(proj, { outcome: "fail", text: "1 failing\n", level: "L2", check: "test" });
    runnerEntry(proj, { level: "L2", check: "test" });
    assert.strictEqual(generateRaw(proj, ["--strict"]).status, 0);
    proj = makeProject();
    runnerEntry(proj, { outcome: "fail", text: "no browser\n", level: "L6", check: "e2e" });
    appendEntry(proj, plainEntry("L6", "skip", "No UI in this mission", "manual"));
    const res = generateRaw(proj, ["--strict"]);
    assert.strictEqual(res.status, 0, res.stderr);
    assert.ok(/\| skip \|/.test(levelRow(proj, "L6")), levelRow(proj, "L6"));
  });

  test("a hand-written pass after a verified fail does not clear it", () => {
    const proj = makeProject();
    runnerEntry(proj, { outcome: "fail", text: "1 failing\n", level: "L2", check: "test" });
    appendEntry(proj, plainEntry("L2", "pass", "fixed, trust me", "manual"));
    appendEntry(proj, plainEntry("L2", "skip", "", "manual"));
    const res = generateRaw(proj, ["--strict"]);
    assert.notStrictEqual(res.status, 0);
    assert.ok(/\| fail \|/.test(levelRow(proj, "L2")), levelRow(proj, "L2"));
  });

  test("supersession: an unverified entry supersedes nothing", () => {
    const proj = makeProject();
    appendEntry(proj, plainEntry("L2.5", "pass", "typed by hand"));
    appendEntry(proj, plainEntry("L2.5", "pass", "Coverage 91%", "script"));
    appendEntry(proj, plainEntry("L2.5", "fail", "typed by hand", "manual"));
    generateRaw(proj, []);
    assert.deepStrictEqual(status(proj).entries.map((e) => e.superseded), [false, false, false]);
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

  test("passes on runner entries and on a skip with a reason", () => {
    const proj = makeProject();
    runnerEntry(proj);
    runnerEntry(proj, { level: "L1", check: "lint" });
    runnerEntry(proj, { level: "L2.5", check: "coverage" });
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

  test("a hand-written pass is not superseded by a later entry that only carries a script label", () => {
    const proj = makeProject();
    appendEntry(proj, plainEntry("L2.5", "pass", "coverage fine (typed by hand)"));
    appendEntry(proj, plainEntry("L2.5", "pass", "Coverage 91%", "script"));
    assert.notStrictEqual(generateRaw(proj, ["--strict"]).status, 0);
    assert.deepStrictEqual(status(proj).entries.map((e) => e.superseded), [false, false]);
  });

  test("a skip with a reason supersedes an earlier runner entry at its level; a skip without one does not", () => {
    let proj = withChecks(makeProject());
    const first = runnerEntry(proj);
    fs.writeFileSync(first.abs, "rewritten\n");
    appendEntry(proj, plainEntry("L0", "skip", "", "manual"));
    assert.notStrictEqual(generateRaw(proj, ["--strict"]).status, 0);
    assert.strictEqual(status(proj).entries[0].superseded, false);

    proj = withChecks(makeProject());
    const second = runnerEntry(proj);
    fs.writeFileSync(second.abs, "rewritten\n");
    appendEntry(proj, plainEntry("L0", "skip", "not needed in this mission", "manual"));
    assert.strictEqual(generateRaw(proj, ["--strict"]).status, 0);
    assert.strictEqual(status(proj).entries[0].superseded, true);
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

// ─── Declared retries in the summary (M-0021 F) ─────────────────────────────

group("a check that passed on a retry is never shown as a bare pass (M-0021 F)", () => {
  const summaryOf = (proj) => fs.readFileSync(path.join(proj.evidenceDir, "summary.md"), "utf8");
  const levelRow = (proj, level) => summaryOf(proj).split("\n").find((l) => l.startsWith(`| ${level} |`));
  function attemptEntry(proj, level, outcome, attempt, allowed) {
    const { entry, abs } = runnerEntry(proj, { level, check: "sim", outcome, text: `attempt ${attempt}\n` });
    // runnerEntry has appended the entry; rewrite the last line with the attempt fields.
    const log = path.join(companionDir(proj), "verification.jsonl");
    const lines = fs.readFileSync(log, "utf8").split("\n").filter(Boolean);
    lines[lines.length - 1] = JSON.stringify({ ...entry, attempt, attempts_allowed: allowed });
    fs.writeFileSync(log, lines.join("\n") + "\n");
    return abs;
  }

  test("fail then pass: the level reads 'passed on attempt 2 of 2', and the failure stays in the table", () => {
    const proj = makeProject();
    attemptEntry(proj, "L6", "fail", 1, 2);
    attemptEntry(proj, "L6", "pass", 2, 2);
    assert.strictEqual(generateRaw(proj).status, 0);
    const row = levelRow(proj, "L6");
    assert.ok(/\| passed on attempt 2 of 2 \|/.test(row), row);
    assert.ok(!/\| pass \|/.test(row), row);
    const st = status(proj);
    assert.deepStrictEqual(st.entries.map((e) => [e.outcome, e.status, e.attempt, e.attempts_allowed]),
      [["fail", "verified", 1, 2], ["pass", "verified", 2, 2]]);
    const table = summaryOf(proj).split("## Verification entries")[1];
    assert.ok(/\| fail \|[^\n]*attempt 1 of 2/.test(table), table);
    assert.ok(/\| pass \|[^\n]*attempt 2 of 2/.test(table), table);
  });

  test("third attempt of three: 'passed on attempt 3 of 3'", () => {
    const proj = makeProject();
    attemptEntry(proj, "L6", "fail", 1, 3);
    attemptEntry(proj, "L6", "fail", 2, 3);
    attemptEntry(proj, "L6", "pass", 3, 3);
    generateRaw(proj);
    assert.ok(/\| passed on attempt 3 of 3 \|/.test(levelRow(proj, "L6")), levelRow(proj, "L6"));
  });

  test("a pass on the first of two attempts is a pass, with the attempt shown", () => {
    const proj = makeProject();
    attemptEntry(proj, "L6", "pass", 1, 2);
    generateRaw(proj);
    assert.ok(/\| pass \(attempt 1 of 2\) \|/.test(levelRow(proj, "L6")), levelRow(proj, "L6"));
  });

  test("every attempt failed: 'fail (attempt 2 of 2)'", () => {
    const proj = makeProject();
    attemptEntry(proj, "L6", "fail", 1, 2);
    attemptEntry(proj, "L6", "fail", 2, 2);
    generateRaw(proj);
    assert.ok(/\| fail \(attempt 2 of 2\) \|/.test(levelRow(proj, "L6")), levelRow(proj, "L6"));
  });

  test("a check without retries is still a plain pass", () => {
    const proj = makeProject();
    runnerEntry(proj, { level: "L6", check: "sim" });
    generateRaw(proj);
    assert.ok(/\| pass \|/.test(levelRow(proj, "L6")), levelRow(proj, "L6"));
  });

  test("the summary says what a retry is when one was used", () => {
    const proj = makeProject();
    attemptEntry(proj, "L6", "fail", 1, 2);
    attemptEntry(proj, "L6", "pass", 2, 2);
    generateRaw(proj);
    assert.ok(/declared in `?\.dos-apes\/verification\.json`?/.test(summaryOf(proj)), summaryOf(proj));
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
