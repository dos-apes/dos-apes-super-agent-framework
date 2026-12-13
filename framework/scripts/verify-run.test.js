"use strict";
//
// verify-run.test.js — the verification runner (M-0019 Part A).
//
// A verification entry is written by the thing that ran the check. These
// tests cover verify-run.js (named checks only, outcome from the exit code,
// one output file per attempt, sha256 of that file) and the entry sources
// log-verification.js stamps (manual, script, and the hand-off that keeps a
// check script run through the runner at one entry).
//
// Run: node framework/scripts/verify-run.test.js
//

const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

const RUNNER = path.join(__dirname, "verify-run.js");
const LOGGER = path.join(__dirname, "log-verification.js");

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

const ID = "M-0077";

// Commands are `node <file>` so they read the same under cmd.exe and sh.
const HELPERS = {
  "ok.js": "console.log('hello from ok'); console.error('and stderr');\n",
  "fail3.js": "console.log('about to fail'); process.exit(3);\n",
  "marker.js": "require('fs').writeFileSync('marker.txt', 'ran'); process.exit(4);\n",
  // Stands in for a check-*.sh script: it reports its own result through
  // log-verification.js, the way the shipped check scripts do.
  "selflog.js":
    "const r = require('child_process').spawnSync(process.execPath, [process.env.LOGGER, 'L2.5', 'pass', 'Coverage 91% (threshold 80%)', JSON.stringify({ pct: 91 })], { stdio: 'inherit' });\n" +
    "process.exit(r.status === 0 ? 0 : 9);\n",
};

const CHECKS = {
  ok: { level: "L0", command: "node ok.js" },
  fail3: { level: "L2", command: "node fail3.js" },
  marker: { level: "L1", command: "node marker.js" },
  selflog: { level: "L2.5", command: "node selflog.js" },
};

function makeProject({ mission = true, config = { checks: CHECKS } } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "verify-run-test-")));
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));

  git(root, "init", "-q", "--initial-branch=main");
  git(root, "config", "user.email", "test@test.local");
  git(root, "config", "user.name", "test");
  git(root, "config", "core.autocrlf", "false");
  for (const [name, text] of Object.entries(HELPERS)) {
    fs.writeFileSync(path.join(root, name), text);
  }
  if (config !== null) {
    fs.mkdirSync(path.join(root, ".dos-apes"), { recursive: true });
    fs.writeFileSync(
      path.join(root, ".dos-apes", "verification.json"),
      typeof config === "string" ? config : JSON.stringify(config, null, 2) + "\n"
    );
  }
  const doing = path.join(root, ".planning", "missions", "doing");
  fs.mkdirSync(doing, { recursive: true });
  fs.writeFileSync(
    path.join(doing, `${ID}-runner.md`),
    [
      "---",
      `id: ${ID}`,
      "schema_version: 2",
      "title: runner",
      "state: doing",
      "created: 2026-12-10",
      "updated: 2026-12-10",
      "---",
      "",
      "## Workpad",
      "",
    ].join("\n")
  );
  if (mission) {
    fs.writeFileSync(path.join(root, ".planning", "active-mission"), `${ID}\n`);
  }
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "initial");
  return {
    root,
    missionDir: path.join(doing, ID),
    logFile: path.join(doing, ID, "verification.jsonl"),
  };
}

function run(proj, args, env = {}) {
  return spawnSync(process.execPath, [RUNNER, ...args], {
    cwd: proj.root,
    encoding: "utf8",
    env: { ...process.env, LOGGER, ...env },
  });
}

function entries(proj) {
  if (!fs.existsSync(proj.logFile)) return [];
  return fs
    .readFileSync(proj.logFile, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

function outputFiles(proj) {
  const dir = path.join(proj.missionDir, "verification");
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
}

group("outcome comes from the exit code", () => {
  test("exit 0: one entry, outcome pass, source runner, every runner field", () => {
    const proj = makeProject();
    const res = run(proj, ["ok"]);
    assert.strictEqual(res.status, 0, res.stderr);
    assert.ok(res.stdout.includes("hello from ok"), "the command's stdout is not streamed: " + res.stdout);
    assert.ok(res.stderr.includes("and stderr"), "the command's stderr is not streamed: " + res.stderr);
    const list = entries(proj);
    assert.strictEqual(list.length, 1);
    const e = list[0];
    assert.strictEqual(e.source, "runner");
    assert.strictEqual(e.outcome, "pass");
    assert.strictEqual(e.level, "L0");
    assert.strictEqual(e.level_name, "Build");
    assert.strictEqual(e.check, "ok");
    assert.strictEqual(e.command, "node ok.js");
    assert.strictEqual(e.exit_code, 0);
    assert.ok(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(e.started_at), "started_at: " + e.started_at);
    assert.ok(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(e.ended_at), "ended_at: " + e.ended_at);
    assert.ok(Number.isInteger(e.duration_ms) && e.duration_ms >= 0);
    assert.ok(typeof e.timestamp === "string" && typeof e.summary === "string" && e.summary.length > 0);
    assert.ok(e.details && typeof e.details === "object");
    assert.ok(/^[0-9a-f]{64}$/.test(e.output_sha256));
    assert.ok(/^verification\/L0-ok-\d{8}T\d{9}Z(-\d+)?\.log$/.test(e.output_path), "output_path: " + e.output_path);
  });

  test("exit 3: outcome fail, exit_code 3, the runner exits 3, the entry stays", () => {
    const proj = makeProject();
    const res = run(proj, ["fail3"]);
    assert.strictEqual(res.status, 3);
    const list = entries(proj);
    assert.strictEqual(list.length, 1);
    assert.strictEqual(list[0].outcome, "fail");
    assert.strictEqual(list[0].exit_code, 3);
    assert.strictEqual(list[0].source, "runner");
  });

  test("no argument sets the outcome: extra arguments are refused", () => {
    const proj = makeProject();
    for (const extra of [["fail3", "pass"], ["fail3", "--outcome", "pass"], ["fail3", "--outcome=pass"]]) {
      const res = run(proj, extra);
      assert.strictEqual(res.status, 2, `${extra.join(" ")} was not refused`);
    }
    assert.strictEqual(entries(proj).length, 0);
  });

  test("a failed attempt stays in the log when a later attempt passes", () => {
    const proj = makeProject();
    run(proj, ["fail3"]);
    run(proj, ["ok"]);
    assert.deepStrictEqual(entries(proj).map((e) => e.outcome), ["fail", "pass"]);
  });
});

group("named checks only", () => {
  test("an unknown check is refused: exit 2, nothing run, no entry", () => {
    const proj = makeProject();
    const res = run(proj, ["nope"]);
    assert.strictEqual(res.status, 2);
    assert.ok(/unknown check "nope"/.test(res.stderr), res.stderr);
    assert.ok(res.stderr.includes("fail3") && res.stderr.includes("ok"), "the defined checks are not listed: " + res.stderr);
    assert.strictEqual(entries(proj).length, 0);
  });

  test("a command on the command line is refused, as words and as one string", () => {
    const proj = makeProject();
    for (const args of [["node", "marker.js"], ["node marker.js"], ["marker", "&&", "node", "marker.js"], ["--", "node", "marker.js"]]) {
      const res = run(proj, args);
      assert.strictEqual(res.status, 2, `${JSON.stringify(args)} was not refused`);
    }
    assert.ok(!fs.existsSync(path.join(proj.root, "marker.txt")), "a command from the command line was run");
    assert.strictEqual(entries(proj).length, 0);
  });

  test("no argument at all is a usage error", () => {
    const proj = makeProject();
    assert.strictEqual(run(proj, []).status, 2);
  });

  test("a missing verification.json is refused and names the file", () => {
    const proj = makeProject({ config: null });
    const res = run(proj, ["ok"]);
    assert.strictEqual(res.status, 2);
    assert.ok(res.stderr.includes(".dos-apes/verification.json"), res.stderr);
  });

  test("an invalid verification.json is refused: bad JSON, unknown level, empty command, bad name", () => {
    const bad = [
      "{ not json",
      { checks: { ok: { level: "L99", command: "node ok.js" } } },
      { checks: { ok: { level: "L0", command: "" } } },
      { checks: { "bad name": { level: "L0", command: "node ok.js" } } },
      { checks: [] },
      {},
    ];
    for (const config of bad) {
      const proj = makeProject({ config });
      const res = run(proj, ["ok"]);
      assert.strictEqual(res.status, 2, `accepted: ${JSON.stringify(config)}`);
      assert.strictEqual(entries(proj).length, 0);
    }
  });

  test("--list prints the defined checks and runs nothing", () => {
    const proj = makeProject();
    const res = run(proj, ["--list"]);
    assert.strictEqual(res.status, 0, res.stderr);
    for (const name of Object.keys(CHECKS)) assert.ok(res.stdout.includes(name));
    assert.ok(!fs.existsSync(path.join(proj.root, "marker.txt")));
    assert.strictEqual(entries(proj).length, 0);
  });
});

group("output files", () => {
  test("the output file holds what the command printed and its sha256 matches the entry", () => {
    const proj = makeProject();
    run(proj, ["ok"]);
    const e = entries(proj)[0];
    const file = path.join(proj.missionDir, e.output_path);
    const bytes = fs.readFileSync(file);
    assert.ok(bytes.toString("utf8").includes("hello from ok"));
    assert.ok(bytes.toString("utf8").includes("and stderr"));
    assert.strictEqual(crypto.createHash("sha256").update(bytes).digest("hex"), e.output_sha256);
  });

  test("two runs of one check keep two output files, each matching its own entry", () => {
    const proj = makeProject();
    run(proj, ["ok"]);
    run(proj, ["ok"]);
    const list = entries(proj);
    assert.strictEqual(list.length, 2);
    assert.notStrictEqual(list[0].output_path, list[1].output_path);
    assert.strictEqual(outputFiles(proj).length, 2);
    for (const e of list) {
      const bytes = fs.readFileSync(path.join(proj.missionDir, e.output_path));
      assert.strictEqual(crypto.createHash("sha256").update(bytes).digest("hex"), e.output_sha256);
    }
  });

  test("an output file that already exists is never overwritten", () => {
    const proj = makeProject();
    run(proj, ["ok"]);
    const first = entries(proj)[0];
    const file = path.join(proj.missionDir, first.output_path);
    const before = fs.readFileSync(file);
    for (let i = 0; i < 3; i++) run(proj, ["ok"]);
    assert.ok(before.equals(fs.readFileSync(file)), "an earlier attempt's output changed");
    assert.strictEqual(outputFiles(proj).length, 4);
  });
});

group("no resolvable mission", () => {
  test("the command still runs, its exit code is kept, a warning is printed, no entry is written", () => {
    const proj = makeProject({ mission: false });
    const res = run(proj, ["marker"]);
    assert.strictEqual(res.status, 4);
    assert.ok(fs.existsSync(path.join(proj.root, "marker.txt")), "the command did not run");
    assert.ok(/no active mission/.test(res.stderr), res.stderr);
    assert.strictEqual(entries(proj).length, 0);
    assert.strictEqual(outputFiles(proj).length, 0);
  });

  test("an active mission that cannot be found is the same: run, warn, no entry", () => {
    const proj = makeProject({ mission: false });
    fs.writeFileSync(path.join(proj.root, ".planning", "active-mission"), "M-0999\n");
    const res = run(proj, ["ok"]);
    assert.strictEqual(res.status, 0);
    assert.ok(/M-0999/.test(res.stderr), res.stderr);
    assert.strictEqual(entries(proj).length, 0);
  });
});

group("entry sources (A3)", () => {
  function logDirect(proj, args, env = {}) {
    return spawnSync(process.execPath, [LOGGER, ...args], {
      cwd: proj.root,
      encoding: "utf8",
      env: { ...process.env, ...env },
    });
  }

  test("log-verification.js called directly writes source manual", () => {
    const proj = makeProject();
    const res = logDirect(proj, ["L4", "skip", "no UI in this mission"]);
    assert.strictEqual(res.status, 0, res.stderr);
    const list = entries(proj);
    assert.strictEqual(list.length, 1);
    assert.strictEqual(list[0].source, "manual");
    assert.strictEqual(list[0].outcome, "skip");
  });

  test("a manual pass is recorded as manual and says it will not count as verified", () => {
    const proj = makeProject();
    const res = logDirect(proj, ["L0", "pass", "build ok"]);
    assert.strictEqual(res.status, 0);
    assert.strictEqual(entries(proj)[0].source, "manual");
    assert.ok(/verify-run\.js/.test(res.stderr), "no pointer to the runner: " + res.stderr);
  });

  // CPO ruling F1: nothing a caller sets makes log-verification.js write any
  // source but "manual".
  test("log-verification.js outside the runner always writes source manual, whatever the environment says", () => {
    for (const value of ["script", "runner", "legacy"]) {
      const proj = makeProject();
      logDirect(proj, ["L2.5", "pass", "Coverage 91%"], { DOS_APES_VERIFICATION_SOURCE: value });
      assert.strictEqual(entries(proj)[0].source, "manual", value);
    }
  });

  test("no shipped script or doc names DOS_APES_VERIFICATION_SOURCE", () => {
    const frameworkDir = path.join(__dirname, "..");
    const hits = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (!/\.test\.js$/.test(e.name) && fs.readFileSync(full, "utf8").includes("DOS_APES_VERIFICATION_SOURCE")) hits.push(full);
      }
    };
    walk(frameworkDir);
    assert.deepStrictEqual(hits, []);
  });

  test("a check script run through the runner yields exactly one entry, the runner's, carrying the script's summary and details", () => {
    const proj = makeProject();
    const res = run(proj, ["selflog"]);
    assert.strictEqual(res.status, 0, res.stderr);
    const list = entries(proj);
    assert.strictEqual(list.length, 1, "expected one entry, got: " + JSON.stringify(list));
    const e = list[0];
    assert.strictEqual(e.source, "runner");
    assert.strictEqual(e.check, "selflog");
    assert.strictEqual(e.outcome, "pass");
    assert.strictEqual(e.summary, "Coverage 91% (threshold 80%)");
    assert.strictEqual(e.details.pct, 91);
    assert.strictEqual(e.details.reported_outcome, "pass");
    assert.ok(/^[0-9a-f]{64}$/.test(e.output_sha256));
  });
});

// ─── Declared retries (M-0021 F) ────────────────────────────────────────────

group("declared retries (M-0021 F)", () => {
  // Fails until it has been run `passOn` times: a counter file beside it.
  const flaky = (passOn) =>
    "const fs=require('fs');const f='count.txt';const n=(fs.existsSync(f)?Number(fs.readFileSync(f,'utf8')):0)+1;" +
    `fs.writeFileSync(f,String(n));console.log('run '+n);process.exit(n>=${passOn}?0:7);\n`;
  function project(retries, passOn) {
    const def = { level: "L6", command: "node flaky.js" };
    if (retries !== undefined) def.retries = retries;
    const proj = makeProject({ config: { checks: { ...CHECKS, sim: def } } });
    fs.writeFileSync(path.join(proj.root, "flaky.js"), flaky(passOn));
    return proj;
  }
  const runs = (proj) => Number(fs.readFileSync(path.join(proj.root, "count.txt"), "utf8"));

  test("no retries declared: one failed run is one failed entry and the exit code", () => {
    const proj = project(undefined, 2);
    const res = run(proj, ["sim"]);
    assert.strictEqual(res.status, 7, res.stderr);
    assert.strictEqual(runs(proj), 1);
    const list = entries(proj);
    assert.strictEqual(list.length, 1);
    assert.strictEqual(list[0].outcome, "fail");
    assert.ok(!("attempt" in list[0]), "a check without retries records no attempt");
  });

  test("retries 0 is the same as none", () => {
    const proj = project(0, 2);
    assert.strictEqual(run(proj, ["sim"]).status, 7);
    assert.strictEqual(runs(proj), 1);
    assert.strictEqual(entries(proj).length, 1);
    assert.ok(!("attempt" in entries(proj)[0]));
  });

  test("retries 1, passes on the second run: two entries, two output files, exit 0", () => {
    const proj = project(1, 2);
    const res = run(proj, ["sim"]);
    assert.strictEqual(res.status, 0, res.stderr);
    assert.strictEqual(runs(proj), 2);
    const list = entries(proj);
    assert.strictEqual(list.length, 2);
    assert.deepStrictEqual(list.map((e) => [e.outcome, e.exit_code, e.attempt, e.attempts_allowed]), [["fail", 7, 1, 2], ["pass", 0, 2, 2]]);
    assert.strictEqual(outputFiles(proj).length, 2);
    assert.notStrictEqual(list[0].output_path, list[1].output_path);
    for (const e of list) {
      const text = fs.readFileSync(path.join(proj.missionDir, e.output_path));
      assert.strictEqual(crypto.createHash("sha256").update(text).digest("hex"), e.output_sha256);
    }
    assert.ok(/run 1/.test(fs.readFileSync(path.join(proj.missionDir, list[0].output_path), "utf8")));
    assert.ok(/run 2/.test(fs.readFileSync(path.join(proj.missionDir, list[1].output_path), "utf8")));
    assert.ok(/attempt 1 of 2/.test(list[0].summary) && /attempt 2 of 2/.test(list[1].summary), list.map((e) => e.summary).join(" | "));
    assert.ok(/attempt 1 of 2 failed/.test(res.stderr) && /passed on attempt 2 of 2/.test(res.stderr), res.stderr);
  });

  test("retries 1, passes first time: one entry, attempt 1 of 2, no second run", () => {
    const proj = project(1, 1);
    assert.strictEqual(run(proj, ["sim"]).status, 0);
    assert.strictEqual(runs(proj), 1);
    const list = entries(proj);
    assert.deepStrictEqual(list.map((e) => [e.outcome, e.attempt, e.attempts_allowed]), [["pass", 1, 2]]);
  });

  test("retries 1, fails twice: two failed entries, the last exit code, no third run", () => {
    const proj = project(1, 5);
    const res = run(proj, ["sim"]);
    assert.strictEqual(res.status, 7);
    assert.strictEqual(runs(proj), 2);
    assert.deepStrictEqual(entries(proj).map((e) => [e.outcome, e.attempt, e.attempts_allowed]), [["fail", 1, 2], ["fail", 2, 2]]);
  });

  test("retries 2, passes on the third run: three entries, three output files", () => {
    const proj = project(2, 3);
    assert.strictEqual(run(proj, ["sim"]).status, 0);
    assert.strictEqual(runs(proj), 3);
    assert.deepStrictEqual(entries(proj).map((e) => [e.outcome, e.attempt, e.attempts_allowed]),
      [["fail", 1, 3], ["fail", 2, 3], ["pass", 3, 3]]);
    assert.strictEqual(outputFiles(proj).length, 3);
  });

  for (const bad of [3, -1, 1.5, "1", true, null]) {
    test(`retries ${JSON.stringify(bad)} is refused: only 0, 1 or 2`, () => {
      const proj = project(bad, 1);
      const res = run(proj, ["sim"]);
      assert.strictEqual(res.status, 2, res.stderr);
      assert.ok(/retries/.test(res.stderr) && /0, 1 or 2/.test(res.stderr), res.stderr);
      assert.ok(!fs.existsSync(path.join(proj.root, "count.txt")), "the command ran");
    });
  }

  test("--list shows the retries of a check that declares them, and nothing for one that does not", () => {
    const proj = project(2, 1);
    const out = run(proj, ["--list"]).stdout.split("\n");
    assert.ok(out.includes("sim\tL6\tnode flaky.js\tretries=2"), out.join("|"));
    assert.ok(out.includes("ok\tL0\tnode ok.js"), out.join("|"));
  });

  test("without an active mission the retry still runs, and nothing is written", () => {
    const def = { level: "L6", command: "node flaky.js", retries: 1 };
    const proj = makeProject({ mission: false, config: { checks: { sim: def } } });
    fs.writeFileSync(path.join(proj.root, "flaky.js"), flaky(2));
    const res = run(proj, ["sim"]);
    assert.strictEqual(res.status, 0, res.stderr);
    assert.strictEqual(runs(proj), 2);
    assert.strictEqual(entries(proj).length, 0);
  });

  test("no check the installer writes by default declares retries", () => {
    const cli = require("../../bin/cli.js");
    for (const pm of ["npm", "pnpm", "yarn", "bun"]) {
      const cfg = cli.defaultVerificationConfig(pm);
      for (const [name, def] of Object.entries(cfg.checks)) {
        assert.ok(!("retries" in def), `${pm}: default check ${name} declares retries`);
      }
    }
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
