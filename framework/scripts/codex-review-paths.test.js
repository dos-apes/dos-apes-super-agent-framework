"use strict";
//
// codex-review-paths.test.js — per-mission review paths (M-0019 Part B).
//
// The loop used to write every review to
// .dos-apes/codex-reviews/iteration-N/review.json whatever the mission, so a
// later mission overwrote the file an earlier mission's
// codex.last_review_path pointed at. Reviews now live under
//   .dos-apes/codex-reviews/<mission-id | adhoc>/<run stamp>/iteration-N/review.json
// and codex-review.js without --out writes
//   .dos-apes/codex-reviews/<mission-id | adhoc>/<stamp>.json
//
// A stubbed `codex` on PATH answers the reviews, so the real loop, the real
// reviewer, mission-cli adjudicate and the evidence packet all run offline.
//
// Run: node framework/scripts/codex-review-paths.test.js
//

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

const { MissionTracker } = require("../lib/mission-tracker.js");
const reviewTarget = require("../lib/review-target.js");
const loop = require("./codex-review-loop.js");

const SCRIPTS = __dirname;
const LIB_DIR = path.join(__dirname, "..", "lib");
const IS_WINDOWS = process.platform === "win32";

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

function mkdtemp(prefix) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  cleanups.push(() => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* best-effort */ }
  });
  return dir;
}

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

const ACCEPT = { verdict: "accept", confidence: 0.9, summary: "clean", findings: [] };
const ONE_LOW = {
  verdict: "revise",
  confidence: 0.7,
  summary: "one nit",
  findings: [{
    severity: "low", file: "a.txt", line_range: { start: 1, end: 1 },
    explanation: "nit", suggested_fix: "none needed", confidence: 0.6,
  }],
};

// A `codex` that answers every review with `response`.
function installCodexStub(response) {
  const stubDir = mkdtemp("codex-paths-stub-");
  fs.writeFileSync(
    path.join(stubDir, "codex-stub.js"),
    `"use strict";
const fs = require("fs");
const argv = process.argv.slice(2);
const i = argv.indexOf("--output-last-message");
const payload = ${JSON.stringify(JSON.stringify(response))};
if (i >= 0) { try { fs.writeFileSync(argv[i + 1], payload); } catch (_) {} }
process.stdout.write(payload + "\\n");
`
  );
  if (IS_WINDOWS) {
    fs.writeFileSync(path.join(stubDir, "codex.cmd"), `@echo off\r\nnode "%~dp0codex-stub.js" %*\r\n`);
  } else {
    const shim = path.join(stubDir, "codex");
    fs.writeFileSync(shim, `#!/bin/sh\nexec node "$(dirname "$0")/codex-stub.js" "$@"\n`);
    fs.chmodSync(shim, 0o755);
  }
  return stubDir;
}

const A = "M-0101";
const B = "M-0102";

// main, plus one branch per mission with one change each; both missions in
// doing/; the framework's scripts and lib staged the way an install has them.
function makeProject() {
  const root = mkdtemp("codex-paths-test-");
  git(root, "init", "-q", "--initial-branch=main");
  git(root, "config", "user.email", "test@test.local");
  git(root, "config", "user.name", "test");
  git(root, "config", "core.autocrlf", "false");
  fs.writeFileSync(path.join(root, "initial.txt"), "initial\n");
  fs.writeFileSync(path.join(root, ".gitignore"), ".dos-apes/codex-reviews/\n.dos-apes/codex-capabilities.json\n");

  const doing = path.join(root, ".planning", "missions", "doing");
  fs.mkdirSync(doing, { recursive: true });
  for (const [id, branch] of [[A, "feat/m-0101"], [B, "feat/m-0102"]]) {
    fs.writeFileSync(
      path.join(doing, `${id}-paths.md`),
      ["---", `id: ${id}`, "schema_version: 2", `title: paths ${id}`, "state: doing",
        "created: 2026-12-10", "updated: 2026-12-10", "workspace:", `  branch: ${branch}`,
        `  worktree: .worktrees/${id}`, "---", "", "## Workpad", ""].join("\n")
    );
  }

  const dosApes = path.join(root, ".dos-apes");
  fs.mkdirSync(dosApes, { recursive: true });
  fs.writeFileSync(path.join(dosApes, "codex-review-config.json"),
    JSON.stringify({ enabled: true, model: "gpt-6.1-sol", diff_base: "main", timeout_seconds: 60 }));
  fs.writeFileSync(path.join(dosApes, "codex-review-prompt.md"), "Review the following diff.\n{{DIFF}}\n");
  fs.writeFileSync(path.join(dosApes, "codex-review-schema.json"), JSON.stringify({ type: "object" }));
  fs.writeFileSync(path.join(dosApes, "codex-capabilities.json"),
    JSON.stringify({ model: "gpt-6.1-sol", supports_output_schema: true, verified_at: new Date().toISOString() }));

  const scriptsDir = path.join(root, "scripts");
  const libDir = path.join(root, "lib");
  fs.mkdirSync(scriptsDir);
  fs.mkdirSync(libDir);
  for (const f of fs.readdirSync(SCRIPTS)) {
    if (f.endsWith(".js") && !f.endsWith(".test.js")) fs.copyFileSync(path.join(SCRIPTS, f), path.join(scriptsDir, f));
  }
  for (const f of fs.readdirSync(LIB_DIR)) {
    if (f.endsWith(".js") && !f.endsWith(".test.js")) fs.copyFileSync(path.join(LIB_DIR, f), path.join(libDir, f));
  }

  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "initial");
  for (const [branch, file] of [["feat/m-0101", "a.txt"], ["feat/m-0102", "b.txt"]]) {
    git(root, "checkout", "-q", "-b", branch, "main");
    fs.writeFileSync(path.join(root, file), `added on ${branch}\n`);
    git(root, "add", file);
    git(root, "commit", "-q", "-m", `change on ${branch}`);
  }
  git(root, "checkout", "-q", "main");
  return root;
}

function run(root, script, args, stubDir) {
  const res = spawnSync(process.execPath, [path.join(root, "scripts", script), ...args], {
    cwd: root,
    env: { ...process.env, PATH: stubDir + path.delimiter + process.env.PATH },
    encoding: "utf8",
  });
  res.json = null;
  try {
    res.json = JSON.parse((res.stdout || "").trim().split("\n").pop());
  } catch (_) { /* asserted by the caller */ }
  return res;
}

function runLoop(root, mission, stubDir, extra = ["--no-fix"]) {
  const args = ["--base", "main", "--max-iterations", "1", ...extra];
  if (mission) args.push("--mission", mission);
  const res = run(root, "codex-review-loop.js", args, stubDir);
  assert.strictEqual(res.status, 0, `loop failed (exit ${res.status})\nstderr: ${res.stderr}\nstdout: ${res.stdout}`);
  return res;
}

const codexOf = (root, id) =>
  new MissionTracker({ root: path.join(root, ".planning", "missions") }).getCodexState(id);

const STAMP = "\\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d-\\d{3}Z(-\\d+)?";
const loopPath = (scope) => new RegExp(`^\\.dos-apes/codex-reviews/${scope}/${STAMP}/iteration-1/review\\.json$`);

// ─── Path helpers ───────────────────────────────────────────────────────────

group("review scope and run directory", () => {
  test("a mission id is its own scope; anything else is adhoc", () => {
    assert.strictEqual(reviewTarget.reviewScope("M-0101"), "M-0101");
    for (const v of [null, undefined, "", "m-0101", "M-101", "../M-0101", "M-0101/..", 7]) {
      assert.strictEqual(reviewTarget.reviewScope(v), "adhoc", String(v));
    }
  });

  test("the run directory is <reviews>/<scope>/<stamp>, and iteration-N sits under it", () => {
    const dir = loop.reviewRunDir({ reviewsDir: path.join("x", "codex-reviews"), mission: "M-0101", stamp: "S" });
    assert.strictEqual(dir, path.join("x", "codex-reviews", "M-0101", "S"));
    assert.strictEqual(loop.iterationDir(dir, 2), path.join(dir, "iteration-2"));
    assert.strictEqual(
      loop.reviewRunDir({ reviewsDir: "r", mission: null, stamp: "S" }), path.join("r", "adhoc", "S"));
  });
});

// ─── The loop ───────────────────────────────────────────────────────────────

group("two missions reviewed one after the other keep separate files", () => {
  const stub = installCodexStub(ACCEPT);
  const root = makeProject();
  runLoop(root, A, stub);
  const pathA = codexOf(root, A).last_review_path;
  const bytesA = fs.existsSync(path.join(root, pathA || "missing")) ? fs.readFileSync(path.join(root, pathA)) : null;
  runLoop(root, B, stub);
  const pathB = codexOf(root, B).last_review_path;

  test("each mission's last_review_path is under its own id", () => {
    assert.ok(loopPath(A).test(pathA), `M-0101: ${pathA}`);
    assert.ok(loopPath(B).test(pathB), `M-0102: ${pathB}`);
    assert.notStrictEqual(pathA, pathB);
  });

  test("last_review_path is still a relative, forward-slash path", () => {
    for (const p of [pathA, pathB]) {
      assert.ok(!path.isAbsolute(p) && !p.includes("\\") && !p.startsWith(".."), p);
    }
  });

  test("after the second mission's review, the first mission's path still resolves to its own review", () => {
    assert.ok(bytesA, "the first review was never written where last_review_path says");
    assert.strictEqual(codexOf(root, A).last_review_path, pathA);
    assert.ok(fs.readFileSync(path.join(root, pathA)).equals(bytesA), "the first mission's review changed");
    const a = JSON.parse(fs.readFileSync(path.join(root, pathA), "utf8"));
    const b = JSON.parse(fs.readFileSync(path.join(root, pathB), "utf8"));
    assert.notStrictEqual(a.head_sha, b.head_sha, "the two reviews are of different heads");
  });

  test("nothing is written to the old shared location", () => {
    assert.ok(!fs.existsSync(path.join(root, ".dos-apes", "codex-reviews", "iteration-1")));
  });

  test("a second run for the same mission gets its own run directory", () => {
    runLoop(root, A, stub);
    const again = codexOf(root, A).last_review_path;
    assert.ok(loopPath(A).test(again), again);
    assert.notStrictEqual(again, pathA);
    assert.ok(fs.readFileSync(path.join(root, pathA)).equals(bytesA), "the earlier run's review changed");
    assert.strictEqual(fs.readdirSync(path.join(root, ".dos-apes", "codex-reviews", A)).length, 2);
  });

  test("with no mission the loop writes under adhoc/", () => {
    git(root, "checkout", "-q", "feat/m-0101");
    try {
      const res = runLoop(root, null, stub);
      const rel = path.relative(root, res.json.reviews[0]).split(path.sep).join("/");
      assert.ok(loopPath("adhoc").test(rel), rel);
      assert.ok(fs.existsSync(res.json.reviews[0]));
    } finally {
      git(root, "checkout", "-q", "main");
    }
  });
});

// ─── codex-review.js without --out ──────────────────────────────────────────

group("codex-review.js default path", () => {
  const stub = installCodexStub(ACCEPT);
  const root = makeProject();

  test("with --mission: .dos-apes/codex-reviews/<mission-id>/<stamp>.json, recorded as last_review_path", () => {
    const res = run(root, "codex-review.js", ["--base", "main", "--mission", A], stub);
    assert.strictEqual(res.status, 0, res.stderr);
    const rel = path.relative(root, res.json.output_path).split(path.sep).join("/");
    assert.ok(new RegExp(`^\\.dos-apes/codex-reviews/${A}/${STAMP}\\.json$`).test(rel), rel);
    assert.ok(fs.existsSync(res.json.output_path));
    assert.strictEqual(codexOf(root, A).last_review_path, rel);
  });

  test("without --mission: .dos-apes/codex-reviews/adhoc/<stamp>.json", () => {
    git(root, "checkout", "-q", "feat/m-0102");
    try {
      const res = run(root, "codex-review.js", ["--base", "main"], stub);
      assert.strictEqual(res.status, 0, res.stderr);
      const rel = path.relative(root, res.json.output_path).split(path.sep).join("/");
      assert.ok(new RegExp(`^\\.dos-apes/codex-reviews/adhoc/${STAMP}\\.json$`).test(rel), rel);
    } finally {
      git(root, "checkout", "-q", "main");
    }
  });

  test("--out is still honored as given", () => {
    const out = path.join(root, "custom", "r.json");
    const res = run(root, "codex-review.js", ["--base", "main", "--mission", B, "--out", out], stub);
    assert.strictEqual(res.status, 0, res.stderr);
    assert.ok(fs.existsSync(out));
    assert.strictEqual(codexOf(root, B).last_review_path, "custom/r.json");
  });
});

// ─── adjudicate and the evidence packet ─────────────────────────────────────

group("adjudicate and the evidence packet with the new paths", () => {
  const stub = installCodexStub(ONE_LOW);
  const root = makeProject();
  const res = runLoop(root, A, stub, []);
  const rel = codexOf(root, A).last_review_path;

  test("a review that leaves one low finding ends partial-success at a per-mission path", () => {
    assert.strictEqual(res.json.state, "partial-success", res.stdout);
    assert.ok(loopPath(A).test(rel), rel);
  });

  test("mission-cli adjudicate still works, and leaves last_review_path alone", () => {
    const r = run(root, "mission-cli.js", [
      "adjudicate", A, "--actor", "Test Reviewer", "--low", "1", "--medium", "0",
      "--obligation", "Track the nit", "--rationale", "docs/adjudication.md",
    ], stub);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const fm = new MissionTracker({ root: path.join(root, ".planning", "missions") }).findMissionById(A).frontmatter;
    assert.strictEqual(fm.human_adjudication.remaining_low, 1);
    assert.strictEqual(fm.codex.last_review_path, rel);
    assert.ok(fs.existsSync(path.join(root, rel)));
  });

  const evidenceDir = path.join(root, ".planning", "missions", "review", A, "evidence");

  test("the packet contains the review JSON as codex-review.json", () => {
    const r = run(root, "evidence-packet.js", ["generate", A], stub);
    assert.strictEqual(r.status, 0, r.stderr);
    const copied = path.join(evidenceDir, "codex-review.json");
    assert.ok(fs.existsSync(copied), "codex-review.json is not in the packet");
    assert.ok(fs.readFileSync(copied).equals(fs.readFileSync(path.join(root, rel))));
    assert.strictEqual(JSON.parse(fs.readFileSync(copied, "utf8")).findings.length, 1);
    const summary = fs.readFileSync(path.join(evidenceDir, "summary.md"), "utf8");
    assert.ok(summary.includes(rel) && summary.includes("codex-review.json"), summary);
  });

  test("a missing review file: the packet says so plainly and holds no codex-review.json", () => {
    fs.rmSync(path.join(root, rel));
    const r = run(root, "evidence-packet.js", ["generate", A], stub);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(!fs.existsSync(path.join(evidenceDir, "codex-review.json")));
    const summary = fs.readFileSync(path.join(evidenceDir, "summary.md"), "utf8");
    assert.ok(/review is not in this packet/i.test(summary) && /the review file is missing/.test(summary) && summary.includes(rel), summary);
    assert.ok(/missing/i.test(r.stdout + r.stderr), "the run itself does not say the file is missing");
  });

  test("a mission with no codex block: the packet says no review is recorded", () => {
    const r = run(root, "evidence-packet.js", ["generate", B], stub);
    assert.strictEqual(r.status, 0, r.stderr);
    const dir = path.join(root, ".planning", "missions", "review", B, "evidence");
    assert.ok(!fs.existsSync(path.join(dir, "codex-review.json")));
    assert.ok(/No L8 review is recorded/.test(fs.readFileSync(path.join(dir, "summary.md"), "utf8")));
  });

  test("a last_review_path that leaves the project is not copied", () => {
    const outside = path.join(path.dirname(root), `outside-${path.basename(root)}.json`);
    fs.writeFileSync(outside, "{}");
    cleanups.push(() => fs.rmSync(outside, { force: true }));
    new MissionTracker({ root: path.join(root, ".planning", "missions") })
      .setCodexState(B, { last_verdict: "accepted", last_run_at: new Date().toISOString(), last_review_path: `../${path.basename(outside)}` });
    const r = run(root, "evidence-packet.js", ["generate", B], stub);
    assert.strictEqual(r.status, 0, r.stderr);
    const dir = path.join(root, ".planning", "missions", "review", B, "evidence");
    assert.ok(!fs.existsSync(path.join(dir, "codex-review.json")));
    assert.ok(/not inside the project/.test(fs.readFileSync(path.join(dir, "summary.md"), "utf8")));
  });

  function pointAt(relPath) {
    new MissionTracker({ root: path.join(root, ".planning", "missions") })
      .setCodexState(B, { last_verdict: "accepted", last_run_at: new Date().toISOString(), last_review_path: relPath });
    const r = run(root, "evidence-packet.js", ["generate", B], stub);
    assert.strictEqual(r.status, 0, r.stderr);
    const dir = path.join(root, ".planning", "missions", "review", B, "evidence");
    return { copied: path.join(dir, "codex-review.json"), summary: fs.readFileSync(path.join(dir, "summary.md"), "utf8"), r };
  }

  test("a last_review_path naming a file that is not a review (.env) is not copied", () => {
    fs.writeFileSync(path.join(root, ".env"), "API_KEY=secret-value\n");
    const out = pointAt(".env");
    assert.ok(!fs.existsSync(out.copied), "a non-review file was copied into the packet");
    assert.ok(/not a review/.test(out.summary), out.summary);
    assert.ok(!out.summary.includes("secret-value"));
  });

  test("a last_review_path naming a JSON file that is not a review (credentials) is not copied", () => {
    fs.writeFileSync(path.join(root, "service-account.json"), JSON.stringify({ type: "service_account", private_key: "secret-value" }));
    const out = pointAt("service-account.json");
    assert.ok(!fs.existsSync(out.copied), "a JSON file that is not a review was copied into the packet");
    assert.ok(/not a review/.test(out.summary), out.summary);
  });

  test("a last_review_path that is a symlink is not copied, even to a real review", () => {
    const real = path.join(root, ".dos-apes", "codex-reviews", "real.json");
    fs.mkdirSync(path.dirname(real), { recursive: true });
    fs.writeFileSync(real, JSON.stringify({ verdict: "accept", findings: [] }));
    const link = path.join(root, ".dos-apes", "codex-reviews", "link.json");
    try {
      fs.symlinkSync(real, link, "file");
    } catch (_) {
      return; // no symlink right on this machine: nothing to test
    }
    const out = pointAt(".dos-apes/codex-reviews/link.json");
    assert.ok(!fs.existsSync(out.copied), "a symlink was followed into the packet");
    assert.ok(/symlink/.test(out.summary), out.summary);
  });

  test("a last_review_path through a directory link that leaves the project is not copied", () => {
    const outsideDir = mkdtemp("codex-paths-outside-");
    fs.writeFileSync(path.join(outsideDir, "r.json"), JSON.stringify({ verdict: "accept", findings: [] }));
    try {
      fs.symlinkSync(outsideDir, path.join(root, "linked"), "junction");
    } catch (_) {
      return;
    }
    const out = pointAt("linked/r.json");
    assert.ok(!fs.existsSync(out.copied), "a file outside the project was copied into the packet");
  });

  test("a real review named by a plain relative path is still copied", () => {
    const out = pointAt(".dos-apes/codex-reviews/real.json");
    assert.ok(fs.existsSync(out.copied));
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
