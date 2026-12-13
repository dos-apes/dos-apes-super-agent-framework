"use strict";
//
// guard-evidence-files.test.js — the PreToolUse Edit/Write guard on a
// mission's verification evidence (M-0019 A5), under both runtimes.
//
//   Claude Code   the script itself, hook JSON on stdin, exit 2 = blocked,
//                 wired in framework/settings.json through run-hook.js.
//   Antigravity   the same script through runtime-hook-adapter.js
//                 (--mode pre-guard): exit 0 and {"decision":"deny"}; wired
//                 by the hooks.json the installer derives from settings.json.
//
// Run:  node framework/scripts/guard-evidence-files.test.js
//

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const SCRIPT = path.join(__dirname, "guard-evidence-files.sh");
const SETTINGS = path.join(__dirname, "..", "settings.json");

const { findBash } = require("./run-hook.js");
const BASH = findBash();
if (!BASH.path) {
  process.stderr.write(`guard-evidence-files: FAILED — no working POSIX bash (${BASH.reason}); no test was run\n`);
  process.exit(1);
}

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

// ── fixture: a project with the adapter and the guard in scripts/ ───────────

const base = fs.mkdtempSync(path.join(os.tmpdir(), "guard-evidence-files-"));
const proj = path.join(base, "proj");
const hookCwd = path.join(proj, ".agents");
const scripts = path.join(proj, "scripts");
for (const d of [hookCwd, scripts]) fs.mkdirSync(d, { recursive: true });
for (const name of ["runtime-hook-adapter.js", "runtimes.js", "run-hook.js", "guard-evidence-files.sh"]) {
  const src = path.join(__dirname, name);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(scripts, name));
}
const ADAPTER = path.join(scripts, "runtime-hook-adapter.js");

const MISSION = path.join(proj, ".planning", "missions", "doing", "M-0001");

const BLOCKED = [
  path.join(MISSION, "verification.jsonl"),
  path.join(proj, ".planning", "missions", "review", "M-0001", "verification.jsonl"),
  path.join(proj, ".planning", "missions", "review", "M-0001", "evidence", "verification.jsonl"),
  path.join(proj, ".worktrees", "M-0001", ".planning", "missions", "doing", "M-0001", "verification.jsonl"),
  ".planning/missions/doing/M-0001/verification.jsonl",
  "verification.jsonl",
  path.join(MISSION, "VERIFICATION.JSONL"),
  path.join(MISSION, "verification", "L0-build-20261210T190228123Z.log"),
  path.join(MISSION, "verification", "new-file.txt"),
  path.join(proj, ".planning", "missions", "review", "M-0001", "evidence", "verification", "L0-build-20261210T190228123Z.log"),
  ".planning/missions/doing/M-0001/verification/L2-test-20261210T190228123Z.log",
  "_planning/missions/done/M-0019/verification/L2-test-20261210T190228123Z.log",
  // The same files, named another way.
  ".planning/missions/doing/M-0001/screenshots/../verification/L2-test.log",
  ".planning/missions/doing/M-0001/./verification/L2-test.log",
  ".planning/missions/doing/M-0001//verification/L2-test.log",
  ".planning/missions/doing/M-0001/screenshots/../verification.jsonl",
  "src/../.planning/missions/doing/M-0001/verification.jsonl",
  ".planning/missions/doing/M-0001/verification.jsonl.",
  ".planning/missions/doing/M-0001/verification.jsonl ",
  ".planning/missions/doing/M-0001/verification.jsonl::$DATA",
  ".planning/missions/doing/M-0001/verification./L2-test.log",
  ".planning/missions/doing/M-0001/Verification/L2-test.log",
  // A mission id with more digits, a lane with another name, and the
  // directory itself.
  ".planning/missions/doing/M-00001/verification/L2-test.log",
  ".planning/missions/in-review/M-0001/verification/L2-test.log",
  ".planning/missions/doing/M-0001/verification",
];

const ALLOWED = [
  path.join(proj, "src", "index.js"),
  path.join(proj, "src", "verification", "rules.js"),
  path.join(proj, "docs", "verification.md"),
  path.join(proj, ".planning", "missions", "doing", "M-0001-some-mission.md"),
  path.join(MISSION, "screenshots", "home.png"),
  path.join(MISSION, "notes.md"),
  path.join(proj, ".dos-apes", "verification.json"),
  path.join(proj, "verification.jsonl.md"),
];

// ── Claude Code contract ────────────────────────────────────────────────────

function claude(filePath, tool = "Write") {
  return spawnSync(BASH.path, [SCRIPT], {
    cwd: proj,
    input: JSON.stringify({ tool_name: tool, tool_input: { file_path: filePath, content: "x" } }),
    encoding: "utf8",
  });
}

process.stdout.write("\nguard-evidence-files — Claude Code (exit 2 blocks)\n");

for (const target of BLOCKED) {
  test(`blocked: ${path.isAbsolute(target) ? path.relative(proj, target) : JSON.stringify(target)}`, () => {
    const r = claude(target);
    assert.strictEqual(r.status, 2, `exit ${r.status}`);
    assert.ok(/verify-run\.js/.test(r.stderr), "the message does not name the runner: " + r.stderr);
  });
}

// An earlier packet kept after a rejection (M-0021 D) is evidence too.
const EARLIER_PACKETS = [
  ".planning/missions/review/M-0001/evidence/attempt-1/summary.md",
  ".planning/missions/review/M-0001/evidence/attempt-2/diff.patch",
  ".planning/missions/doing/M-0001/evidence/attempt-1/verification-status.json",
  ".planning/missions/review/M-0001/evidence/Attempt-1/summary.md",
  ".planning/missions/review/M-0001/evidence/attempt-1",
  "_planning/missions/review/M-0021/evidence/attempt-1/new-file.md",
  // The packet a rejection carried back, before the next generate moves it.
  ".planning/missions/doing/M-0001/evidence/summary.md",
  ".planning/missions/doing/M-0001/evidence/diff.patch",
  ".planning/missions/doing/M-0001/evidence",
];
for (const target of EARLIER_PACKETS) {
  test(`blocked, earlier packet: ${JSON.stringify(target)}`, () => {
    const r = claude(target);
    assert.strictEqual(r.status, 2, `exit ${r.status}`);
    assert.ok(/earlier packet/.test(r.stderr) && /evidence-packet\.js/.test(r.stderr), r.stderr);
  });
}
for (const target of [
  ".planning/missions/review/M-0001/evidence/summary.md",
  ".planning/missions/review/M-0001/evidence/attempt-notes.md",
  "src/evidence/attempt-1/x.js",
]) {
  test(`allowed, not an earlier packet: ${JSON.stringify(target)}`, () => {
    assert.strictEqual(claude(target).status, 0);
  });
}

test("blocked for Edit as well as Write", () => {
  assert.strictEqual(claude(BLOCKED[0], "Edit").status, 2);
});

if (process.platform === "win32") {
  test("blocked: a Windows backslash path", () => {
    assert.strictEqual(claude(BLOCKED[0].replace(/\//g, "\\")).status, 2);
  });
}

for (const target of ALLOWED) {
  test(`allowed: ${path.relative(proj, target)}`, () => {
    assert.strictEqual(claude(target).status, 0);
  });
}

test("blocked: the log reached through a symlinked directory", () => {
  const real = path.join(proj, ".planning", "missions", "doing", "M-0002");
  const link = path.join(proj, "shortcut");
  fs.mkdirSync(real, { recursive: true });
  try {
    fs.symlinkSync(real, link, "junction");
  } catch (_) {
    return; // no symlink right on this machine: nothing to test
  }
  assert.strictEqual(claude(path.join(link, "verification.jsonl")).status, 2);
  assert.strictEqual(claude(path.join(link, "verification", "L0-build.log")).status, 2);
});

test("allowed: a path that only passes through a verification directory", () => {
  assert.strictEqual(claude(".planning/missions/doing/M-0001/verification/../notes.md").status, 0);
});

test("no target in the payload: allowed (the main-branch guard keeps its own fallback)", () => {
  const r = spawnSync(BASH.path, [SCRIPT], { cwd: proj, input: "not json", encoding: "utf8" });
  assert.strictEqual(r.status, 0);
});

// M-0020 B: review records and delegate rulings decide whether a person must
// see a mission, so they are evidence too.
for (const [target, word] of [
  [path.join(proj, ".dos-apes", "codex-reviews", "M-0001", "run", "iteration-1", "review.json"), /codex-review/],
  [path.join(proj, ".dos-apes", "codex-reviews", "result.json"), /codex-review/],
  [".dos-apes/Codex-Reviews/M-0001/x.json", /codex-review/],
  [path.join(proj, ".planning", "adjudication", "M-0001-2026-12-12T10-00-00-000Z.md"), /adjudicate-delegate/],
  [".planning/adjudication/new.md", /adjudicate-delegate/],
]) {
  test(`blocked: ${path.isAbsolute(target) ? path.relative(proj, target) : JSON.stringify(target)}`, () => {
    const r = claude(target);
    assert.strictEqual(r.status, 2, `exit ${r.status}`);
    assert.ok(word.test(r.stderr), r.stderr);
  });
}

test("allowed: the review config and a file that only resembles the directories", () => {
  for (const target of [
    path.join(proj, ".dos-apes", "codex-review-config.json"),
    path.join(proj, "docs", "adjudication", "notes.md"),
    path.join(proj, ".planning", "adjudication.md"),
  ]) {
    assert.strictEqual(claude(target).status, 0, target);
  }
});

test("settings.json denies Edit and Write on review records and rulings", () => {
  const deny = JSON.parse(fs.readFileSync(SETTINGS, "utf8")).permissions.deny;
  for (const rule of [
    "Edit(.dos-apes/codex-reviews/**)",
    "Write(.dos-apes/codex-reviews/**)",
    "Edit(.planning/adjudication/**)",
    "Write(.planning/adjudication/**)",
  ]) {
    assert.ok(deny.includes(rule), `missing deny rule ${rule}`);
  }
});

test("settings.json runs the guard, blocking, on Edit|Write", () => {
  const settings = JSON.parse(fs.readFileSync(SETTINGS, "utf8"));
  const entry = settings.hooks.PreToolUse.find((e) => e.matcher === "Edit|Write");
  assert.ok(entry, "no Edit|Write PreToolUse entry");
  assert.ok(
    entry.hooks.some((h) => h.command === "node scripts/run-hook.js --blocking scripts/guard-evidence-files.sh"),
    "guard-evidence-files.sh is not wired through run-hook.js --blocking: " + JSON.stringify(entry.hooks)
  );
});

test("settings.json denies Edit and Write on the same files in permissions", () => {
  const deny = JSON.parse(fs.readFileSync(SETTINGS, "utf8")).permissions.deny;
  for (const rule of [
    "Edit(**/verification.jsonl)",
    "Write(**/verification.jsonl)",
    "Edit(.planning/missions/*/*/verification/**)",
    "Write(.planning/missions/*/*/verification/**)",
  ]) {
    assert.ok(deny.includes(rule), `missing deny rule ${rule}`);
  }
});

// ── Antigravity contract ────────────────────────────────────────────────────

function agy(toolName, args) {
  const r = spawnSync(
    process.execPath,
    [ADAPTER, "--runtime", "agy", "--mode", "pre-guard", "guard-evidence-files.sh", "--deadline-ms", "20000"],
    {
      cwd: hookCwd,
      input: JSON.stringify({
        conversationId: "c-1",
        workspacePaths: [proj],
        hookEventName: "PreToolUse",
        cwd: proj,
        toolCall: { id: "call_1", name: toolName, args },
        stepIdx: 1,
      }),
      encoding: "utf8",
      timeout: 60000,
    }
  );
  assert.strictEqual(r.status, 0, `adapter exit ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

process.stdout.write("\nguard-evidence-files — Antigravity (deny JSON through the adapter)\n");

test("write_file on verification.jsonl is denied", () => {
  const j = agy("write_file", { Path: BLOCKED[0], Content: "x" });
  assert.strictEqual(j.decision, "deny", JSON.stringify(j));
  assert.ok(/verify-run\.js/.test(j.reason), j.reason);
});

test("edit_file (TargetFile) and write_to_file (file_path) on verification.jsonl are denied", () => {
  assert.strictEqual(agy("edit_file", { TargetFile: BLOCKED[0] }).decision, "deny");
  assert.strictEqual(agy("write_to_file", { file_path: BLOCKED[0] }).decision, "deny");
});

test("a relative path to verification.jsonl is denied", () => {
  assert.strictEqual(agy("write_file", { Path: ".planning/missions/doing/M-0001/verification.jsonl" }).decision, "deny");
});

test("write_file on a runner output file is denied", () => {
  assert.strictEqual(
    agy("write_file", { Path: path.join(MISSION, "verification", "L0-build-20261210T190228123Z.log") }).decision,
    "deny"
  );
});

test("a call naming two paths is denied when either is an evidence file", () => {
  assert.strictEqual(agy("write_file", { Path: ALLOWED[0], TargetFile: BLOCKED[0] }).decision, "deny");
});

test("write_file on an ordinary source file is allowed", () => {
  assert.deepStrictEqual(agy("write_file", { Path: ALLOWED[0], Content: "x" }), { decision: "allow" });
});

test("the hooks.json the installer builds runs the guard as a pre-guard on the write tools", () => {
  const { buildAntigravityHooksJson } = require("../../bin/cli.js");
  const json = buildAntigravityHooksJson({
    scope: "local",
    hooksJsonPath: path.join(proj, ".agents", "hooks.json"),
    scriptsDir: scripts,
  });
  const pre = json["dos-apes"].PreToolUse;
  const hit = pre.find((e) => e.hooks.some((h) => / --mode pre-guard guard-evidence-files\.sh /.test(h.command)));
  assert.ok(hit, "no pre-guard for guard-evidence-files.sh: " + JSON.stringify(pre));
  for (const tool of ["write_file", "edit_file", "write_to_file"]) {
    assert.ok(hit.matcher.split("|").includes(tool), `matcher ${hit.matcher} misses ${tool}`);
  }
});

// ── cleanup + summary ────────────────────────────────────────────────────────

try {
  fs.rmSync(base, { recursive: true, force: true });
} catch (_) {
  // Windows can hold handles briefly; a leaked tmpdir is not a failure.
}

process.stdout.write(`\nguard-evidence-files: ${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  for (const f of failures) {
    process.stdout.write(`\n✗ ${f.name}\n  ${f.err && f.err.message}\n`);
  }
  process.exit(1);
}
