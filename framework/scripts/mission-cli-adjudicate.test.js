"use strict";
//
// mission-cli-adjudicate.test.js — the `adjudicate` verb of mission-cli.js
// and the `update` refusals that go with it (M-0017 C).
//
// `adjudicate` is the CLI face of MissionTracker.setHumanAdjudication: a
// human's recorded acceptance of the low/medium findings a partial-success
// review left open. It must unblock review → done for a mission that requires
// L8, and it must never touch what the reviewer reported.
//
// Run:  node framework/scripts/mission-cli-adjudicate.test.js
//

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync, execFileSync } = require("child_process");

const { MissionTracker } = require("../lib/mission-tracker.js");
const CLI = path.join(__dirname, "mission-cli.js");

let passed = 0;
let failed = 0;
const failures = [];
const roots = [];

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

// ─── Fixture ────────────────────────────────────────────────────────────────

const REVIEW_PATH = ".dos-apes/codex-reviews/iteration-2/review.json";
const RUN_AT = "2026-12-01T10:00:00.000Z";

// A project with one mission in review/. `codex` is merged over a block that
// says: required, partial-success, three findings open.
function project({ codex = {}, noCodex = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mission-cli-adjudicate-"));
  roots.push(root);
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "adjudicate@test.local");
  git("config", "user.name", "Adjudicate Test");
  git("config", "core.autocrlf", "false");
  fs.writeFileSync(path.join(root, "README.md"), "fixture\n");
  git("add", "-A");
  git("commit", "-qm", "init");

  const tracker = new MissionTracker({ root: path.join(root, ".planning", "missions") });
  const { id } = tracker.createMission({ title: "Adjudication fixture" });
  tracker.moveMissionState(id, "doing");
  tracker.moveMissionState(id, "review");
  if (!noCodex) {
    const block = {
      required: true,
      last_verdict: "partial-success",
      unresolved_findings: 3,
      last_run_at: RUN_AT,
      last_review_path: REVIEW_PATH,
      ...codex,
    };
    // `key: undefined` in the override means "leave this field out".
    for (const key of Object.keys(block)) if (block[key] === undefined) delete block[key];
    tracker.setCodexState(id, block);
  }
  // The other review → done gate. Satisfied here so that the adjudication is
  // the only thing can-transition is waiting for.
  tracker.recordNoMerge(id, "test fixture: closed without a merge");
  return { root, id, tracker };
}

function cli(proj, ...args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: proj.root, encoding: "utf8" });
  r.json = null;
  try {
    r.json = JSON.parse(r.stdout);
  } catch (_) { /* no JSON */ }
  return r;
}

function fm(proj) {
  return new MissionTracker({ root: path.join(proj.root, ".planning", "missions") })
    .findMissionById(proj.id).frontmatter;
}

function missionText(proj) {
  return fs.readFileSync(
    new MissionTracker({ root: path.join(proj.root, ".planning", "missions") }).findMissionById(proj.id).path, "utf8");
}

const GOOD = [
  "--actor", "Allen Edlund",
  "--low", "2",
  "--medium", "1",
  "--obligation", "Track the two low findings in M-0099",
  "--rationale", "_planning/M-0099-adjudication.md",
];

function without(flag) {
  const out = [];
  for (let i = 0; i < GOOD.length; i += 2) {
    if (GOOD[i] !== flag) out.push(GOOD[i], GOOD[i + 1]);
  }
  return out;
}

function withValue(flag, value) {
  return without(flag).concat([flag, value]);
}

// ─── Success ────────────────────────────────────────────────────────────────

group("adjudicate — success", () => {
  test("before: can-transition done is refused (exit 3) for the open partial-success", () => {
    const proj = project();
    const r = cli(proj, "can-transition", proj.id, "done");
    assert.strictEqual(r.status, 3, r.stdout + r.stderr);
    assert.ok(/human adjudication|human_adjudication/.test(r.json.reason), r.json.reason);
  });

  test("prints { id, path, human_adjudication } and exits 0", () => {
    const proj = project();
    const r = cli(proj, "adjudicate", proj.id, ...GOOD);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout.trim().split(/\r?\n/).length, 1, "more than one line on stdout");
    assert.deepStrictEqual(Object.keys(r.json), ["id", "path", "human_adjudication"]);
    assert.strictEqual(r.json.id, proj.id);
    assert.ok(/^\.planning\/missions\/review\/M-\d{4}-.*\.md$/.test(r.json.path), r.json.path);
    const adj = r.json.human_adjudication;
    assert.strictEqual(adj.actor, "Allen Edlund");
    assert.strictEqual(adj.adjudicated_verdict, "partial-success");
    assert.strictEqual(adj.no_critical_or_high_remaining, true);
    assert.strictEqual(adj.remaining_low, 2);
    assert.strictEqual(adj.remaining_medium, 1);
    assert.strictEqual(adj.remaining_findings, 3);
    assert.deepStrictEqual(adj.accepted_obligations, ["Track the two low findings in M-0099"]);
    assert.strictEqual(adj.rationale_ref, "_planning/M-0099-adjudication.md");
    assert.ok(!Number.isNaN(Date.parse(adj.at)), `at is not a datetime: ${adj.at}`);
    assert.ok(Math.abs(Date.now() - Date.parse(adj.at)) < 120000, `at is not now: ${adj.at}`);
    assert.deepStrictEqual(fm(proj).human_adjudication, adj, "what was printed is not what was written");
  });

  test("it unblocks can-transition done, and move done succeeds", () => {
    const proj = project();
    assert.strictEqual(cli(proj, "adjudicate", proj.id, ...GOOD).status, 0);
    const can = cli(proj, "can-transition", proj.id, "done");
    assert.strictEqual(can.status, 0, can.stdout + can.stderr);
    assert.strictEqual(can.json.allowed, true);
    const move = cli(proj, "move", proj.id, "done");
    assert.strictEqual(move.status, 0, move.stderr);
    assert.strictEqual(move.json.to, "done");
  });

  test("the reviewer's fields are left exactly as they were", () => {
    const proj = project();
    const before = JSON.stringify(fm(proj).codex);
    assert.strictEqual(cli(proj, "adjudicate", proj.id, ...GOOD).status, 0);
    const after = fm(proj).codex;
    assert.strictEqual(JSON.stringify(after), before);
    assert.strictEqual(after.last_verdict, "partial-success");
    assert.strictEqual(after.unresolved_findings, 3);
  });

  test("--at is used when given; several --obligation flags are kept in order", () => {
    const proj = project();
    const r = cli(proj, "adjudicate", proj.id, ...GOOD,
      "--obligation", "Second obligation", "--at", "2026-12-06T09:30:00Z");
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.json.human_adjudication.at, "2026-12-06T09:30:00Z");
    assert.deepStrictEqual(r.json.human_adjudication.accepted_obligations,
      ["Track the two low findings in M-0099", "Second obligation"]);
  });

  test("zero is a valid count (three medium, no low)", () => {
    const proj = project();
    const r = cli(proj, "adjudicate", proj.id, ...withValue("--low", "0").filter((x, i, a) => !(a[i - 1] === "--medium" || x === "--medium")),
      "--medium", "3");
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.json.human_adjudication.remaining_low, 0);
    assert.strictEqual(r.json.human_adjudication.remaining_medium, 3);
  });

  test("--help lists the verb", () => {
    const r = spawnSync(process.execPath, [CLI, "--help"], { encoding: "utf8" });
    assert.ok(/adjudicate <id>/.test(r.stderr), r.stderr);
  });
});

// ─── Exit 1: bad input ──────────────────────────────────────────────────────

group("adjudicate — exit 1 on missing or invalid input", () => {
  const proj = project();
  const before = missionText(proj);

  function assertInvalid(args, pattern) {
    const r = cli(proj, "adjudicate", ...args);
    assert.strictEqual(r.status, 1, `exit ${r.status}: ${r.stdout}${r.stderr}`);
    assert.strictEqual(r.stdout, "", "something was printed on stdout");
    assert.ok(/^mission-cli: adjudicate: /.test(r.stderr), r.stderr);
    if (pattern) assert.ok(pattern.test(r.stderr), r.stderr);
  }

  test("no mission id, or one that is not M-NNNN", () => {
    assertInvalid([...GOOD], /mission ID/);
    assertInvalid(["M-17", ...GOOD], /M-NNNN/);
    assertInvalid(["0017", ...GOOD], /M-NNNN/);
  });

  test("each required flag, when missing", () => {
    assertInvalid([proj.id, ...without("--actor")], /--actor/);
    assertInvalid([proj.id, ...without("--low")], /--low/);
    assertInvalid([proj.id, ...without("--medium")], /--medium/);
    assertInvalid([proj.id, ...without("--obligation")], /--obligation/);
    assertInvalid([proj.id, ...without("--rationale")], /--rationale/);
  });

  test("a flag with no value, or an empty one", () => {
    assertInvalid([proj.id, ...without("--actor"), "--actor"], /--actor/);
    assertInvalid([proj.id, ...withValue("--actor", "  ")], /--actor/);
    assertInvalid([proj.id, ...withValue("--rationale", "")], /--rationale/);
    assertInvalid([proj.id, ...withValue("--obligation", "")], /--obligation/);
    assertInvalid([proj.id, ...GOOD, "--obligation", " "], /--obligation/);
  });

  test("--low and --medium must be non-negative integers", () => {
    for (const bad of ["two", "1.5", "-1", "1e1", "0x2", " 2", ""]) {
      assertInvalid([proj.id, ...withValue("--low", bad)], /--low/);
      assertInvalid([proj.id, ...withValue("--medium", bad)], /--medium/);
    }
  });

  test("--at must be an ISO 8601 datetime", () => {
    for (const bad of ["yesterday", "2026-12-06", "12/06/2026 09:30", "2026-13-45T99:00:00Z"]) {
      assertInvalid([proj.id, ...GOOD, "--at", bad], /--at/);
    }
  });

  test("a flag given twice (other than --obligation), an unknown flag, a stray argument", () => {
    assertInvalid([proj.id, ...GOOD, "--actor", "Someone Else"], /--actor/);
    assertInvalid([proj.id, ...GOOD, "--low", "2"], /--low/);
    assertInvalid([proj.id, ...GOOD, "--verdict", "accepted"], /--verdict/);
    assertInvalid([proj.id, ...GOOD, "--high", "0"], /--high/);
    assertInvalid([proj.id, "extra", ...GOOD], /extra/);
  });

  test("none of the refused calls wrote anything", () => {
    assert.strictEqual(missionText(proj), before);
  });
});

// ─── Exit 2: not found ──────────────────────────────────────────────────────

group("adjudicate — exit 2 when the mission does not exist", () => {
  test("a well-formed id with no mission", () => {
    const proj = project();
    const r = cli(proj, "adjudicate", "M-9999", ...GOOD);
    assert.strictEqual(r.status, 2, r.stdout + r.stderr);
    assert.ok(/M-9999 not found/.test(r.stderr), r.stderr);
  });
});

// ─── Exit 3: precondition ───────────────────────────────────────────────────

group("adjudicate — exit 3 when the review cannot be adjudicated", () => {
  function assertRefused(proj, pattern, args = GOOD) {
    const before = missionText(proj);
    const r = cli(proj, "adjudicate", proj.id, ...args);
    assert.strictEqual(r.status, 3, `exit ${r.status}: ${r.stdout}${r.stderr}`);
    assert.strictEqual(r.stdout, "");
    assert.ok(pattern.test(r.stderr), r.stderr);
    assert.strictEqual(missionText(proj), before, "a refused adjudication changed the mission file");
    assert.strictEqual(fm(proj).human_adjudication, undefined);
  }

  test("the verdict is not partial-success (accepted, exhausted, no-progress, skipped, findings-reported)", () => {
    assertRefused(project({ codex: { last_verdict: "accepted", unresolved_findings: 0 } }), /already has an accepted review/);
    for (const verdict of ["exhausted", "no-progress", "skipped", "findings-reported"]) {
      assertRefused(project({ codex: { last_verdict: verdict } }), /only "partial-success" is adjudicable/);
    }
  });

  test("low + medium is not the reviewer's unresolved count", () => {
    assertRefused(project(), /severity distribution|remaining/, withValue("--low", "1"));
    assertRefused(project(), /severity distribution|remaining/, withValue("--low", "5"));
  });

  test("no codex.last_run_at, no codex.last_review_path, no codex block", () => {
    assertRefused(project({ codex: { last_run_at: undefined } }), /last_run_at/);
    assertRefused(project({ codex: { last_review_path: undefined } }), /last_review_path/);
    assertRefused(project({ noCodex: true }), /no codex block/);
  });
});

// ─── update refuses the two blocks ──────────────────────────────────────────

group("update — refuses human_adjudication and codex", () => {
  const proj = project();
  const before = missionText(proj);

  function assertUpdateRefused(field, pattern) {
    const r = cli(proj, "update", proj.id, "--field", field);
    assert.strictEqual(r.status, 1, `exit ${r.status}: ${r.stdout}${r.stderr}`);
    assert.strictEqual(r.stdout, "");
    assert.ok(pattern.test(r.stderr), r.stderr);
    assert.strictEqual(missionText(proj), before, `update --field ${field} changed the mission file`);
  }

  test("--field human_adjudication=… exits 1 and points to adjudicate", () => {
    assertUpdateRefused('human_adjudication={"actor":"x"}', /adjudicate/);
    assertUpdateRefused("human_adjudication=null", /adjudicate/);
    assertUpdateRefused("human_adjudication.actor=x", /adjudicate/);
  });

  test("--field codex=… exits 1 and points to the L8 scripts", () => {
    assertUpdateRefused('codex={"last_verdict":"accepted"}', /codex-review/);
    assertUpdateRefused("codex=null", /codex-review/);
    assertUpdateRefused("codex.last_verdict=accepted", /codex-review/);
  });

  test("a refused field refuses the whole call, whatever else is in it", () => {
    const r = cli(proj, "update", proj.id, "--field", "priority=1", "--field", "codex=null");
    assert.strictEqual(r.status, 1, r.stdout + r.stderr);
    assert.strictEqual(missionText(proj), before);
  });

  test("--field merge=… is still refused, as before", () => {
    const r = cli(proj, "update", proj.id, "--field", "merge=null");
    assert.notStrictEqual(r.status, 0);
    assert.ok(/record-merge/.test(r.stderr), r.stderr);
    assert.strictEqual(missionText(proj), before);
  });

  test("other fields still update (priority; codex_findings_unresolved is not the codex block)", () => {
    const r = cli(proj, "update", proj.id, "--field", "priority=2");
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(fm(proj).priority, 2);
    const other = cli(proj, "update", proj.id, "--field", "codex_findings_unresolved=true");
    assert.notStrictEqual(other.status, 1, other.stderr);
    assert.ok(!/adjudicate|codex-review/.test(other.stderr), other.stderr);
  });
});

// ─── Cleanup + summary ──────────────────────────────────────────────────────

for (const root of roots) {
  try {
    fs.rmSync(root, { recursive: true, force: true });
  } catch (_) { /* a leaked tmpdir is not a failure */ }
}

process.stdout.write(`\nmission-cli-adjudicate: ${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  for (const f of failures) {
    process.stdout.write(`\n✗ ${f.name}\n  ${f.err && f.err.message}\n`);
  }
  process.exit(1);
}
