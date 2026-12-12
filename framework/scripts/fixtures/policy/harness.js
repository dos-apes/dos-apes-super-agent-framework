"use strict";
//
// Shared fixture for the M-0020 tests (findings visibility, review policy,
// escalation, delegated adjudication, delivery, evidence caps).
//
// A real git repository in a temp directory, laid out the way an install is:
// scripts/ and lib/ at the project root, .planning/missions/, .dos-apes/.
// The reviewer is a stub `codex` on PATH. No real CLI is called.
//

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

const SCRIPTS = path.join(__dirname, "..", "..");
const LIB_DIR = path.join(SCRIPTS, "..", "lib");
const TEMPLATES = path.join(SCRIPTS, "..", "templates");
const IS_WINDOWS = process.platform === "win32";

const cleanups = [];

function mkdtemp(prefix) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  cleanups.push(() => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* best-effort */ }
  });
  return dir;
}

function cleanup() {
  for (const fn of cleanups.splice(0)) fn();
}

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function finding(severity, category = "correctness", file = "a.txt", explanation = `${severity} ${category} finding`) {
  return {
    severity, category, file, line_range: { start: 1, end: 1 },
    explanation, suggested_fix: null,
  };
}

function review(verdict, findings = []) {
  return { verdict, confidence: 0.8, summary: `${verdict} with ${findings.length} finding(s)`, findings };
}

// A stub on PATH under `name` that answers every call with `response`. The
// stub also appends its argv and stdin to <dir>/calls.jsonl.
function installStub(name, response) {
  const stubDir = mkdtemp(`policy-stub-${name}-`);
  fs.writeFileSync(
    path.join(stubDir, "stub.js"),
    `"use strict";
const fs = require("fs");
const path = require("path");
const argv = process.argv.slice(2);
let stdin = "";
try { stdin = fs.readFileSync(0, "utf8"); } catch (_) {}
fs.appendFileSync(path.join(__dirname, "calls.jsonl"), JSON.stringify({ argv, stdin }) + "\\n");
let payload = fs.readFileSync(path.join(__dirname, "response.json"), "utf8");
// { "__sequence": [a, b, ...] } answers the Nth call with the Nth entry (the
// last one from then on); { "__exit": n, "__stderr": "..." } fails the call.
try {
  let obj = JSON.parse(payload);
  if (obj && Array.isArray(obj.__sequence)) {
    const n = fs.readFileSync(path.join(__dirname, "calls.jsonl"), "utf8").split("\\n").filter(Boolean).length;
    obj = obj.__sequence[Math.min(n, obj.__sequence.length) - 1];
    payload = JSON.stringify(obj);
  }
  if (obj && Number.isInteger(obj.__exit)) {
    process.stderr.write(String(obj.__stderr || "") + "\\n");
    process.exit(obj.__exit);
  }
} catch (_) {}
const i = argv.indexOf("--output-last-message");
if (i >= 0) { try { fs.writeFileSync(argv[i + 1], payload); } catch (_) {} }
process.stdout.write(payload + "\\n");
`
  );
  fs.writeFileSync(path.join(stubDir, "response.json"), JSON.stringify(response));
  if (IS_WINDOWS) {
    fs.writeFileSync(path.join(stubDir, `${name}.cmd`), `@echo off\r\nnode "%~dp0stub.js" %*\r\n`);
  } else {
    const shim = path.join(stubDir, name);
    fs.writeFileSync(shim, `#!/bin/sh\nexec node "$(dirname "$0")/stub.js" "$@"\n`);
    fs.chmodSync(shim, 0o755);
  }
  return {
    dir: stubDir,
    setResponse(next) { fs.writeFileSync(path.join(stubDir, "response.json"), JSON.stringify(next)); },
    calls() {
      try {
        return fs.readFileSync(path.join(stubDir, "calls.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
      } catch (_) {
        return [];
      }
    },
  };
}

const ID = "M-0201";
const BRANCH = "feat/m-0201-policy";

function missionText({ id = ID, state = "doing", branch = BRANCH, extra = [], acceptance = ["The widget saves"] } = {}) {
  return [
    "---",
    `id: ${id}`,
    "schema_version: 2",
    "title: policy fixture",
    `state: ${state}`,
    "created: 2026-12-12",
    "updated: 2026-12-12",
    ...(acceptance.length ? ["acceptance:", ...acceptance.map((a) => `  - ${a}`)] : []),
    "workspace:",
    `  branch: ${branch}`,
    `  worktree: .worktrees/${id}`,
    ...extra,
    "---",
    "",
    "## Context",
    "",
    "Fixture mission.",
    "",
    "## Workpad",
    "",
  ].join("\n");
}

// options:
//   policy        object written to .dos-apes/review-policy.json on main
//                 (committed), or null for none
//   state         mission state directory (default "doing")
//   extra         extra frontmatter lines
//   branchFiles   { relPath: text } committed on the mission branch
//                 (default { "a.txt": "added\n" })
//   projectConfig object for .dos-apes/project-config.json (committed)
//   checkout      "branch" (default: the checkout sits on the mission
//                 branch) | "main"
//   remote        true: a bare repository is added as `origin` and main is
//                 pushed to it (the mission branch is not)
function makeProject(options = {}) {
  const root = mkdtemp("policy-test-");
  const state = options.state || "doing";
  git(root, "init", "-q", "--initial-branch=main");
  git(root, "config", "user.email", "test@test.local");
  git(root, "config", "user.name", "test");
  git(root, "config", "core.autocrlf", "false");
  fs.writeFileSync(path.join(root, "initial.txt"), "initial\n");
  fs.writeFileSync(path.join(root, ".gitignore"),
    ".dos-apes/codex-reviews/\n.dos-apes/codex-capabilities.json\n.planning/active-mission\n.planning/adjudication/\n");

  const dosApes = path.join(root, ".dos-apes");
  fs.mkdirSync(dosApes, { recursive: true });
  fs.writeFileSync(path.join(dosApes, "codex-review-config.json"),
    JSON.stringify({ enabled: true, model: "gpt-6.1-sol", diff_base: "main", timeout_seconds: 60 }));
  fs.copyFileSync(path.join(TEMPLATES, "codex-review-prompt.md"), path.join(dosApes, "codex-review-prompt.md"));
  fs.copyFileSync(path.join(TEMPLATES, "codex-review-schema.json"), path.join(dosApes, "codex-review-schema.json"));
  fs.writeFileSync(path.join(dosApes, "codex-capabilities.json"),
    JSON.stringify({ provider: "codex", model: "gpt-6.1-sol", supports_output_schema: true, verified_at: new Date().toISOString() }));
  if (options.policy) {
    fs.writeFileSync(path.join(dosApes, "review-policy.json"), JSON.stringify(options.policy, null, 2) + "\n");
  }
  if (options.projectConfig) {
    fs.writeFileSync(path.join(dosApes, "project-config.json"), JSON.stringify(options.projectConfig, null, 2) + "\n");
  }

  const scriptsDir = path.join(root, "scripts");
  const libDir = path.join(root, "lib");
  fs.mkdirSync(scriptsDir);
  fs.mkdirSync(libDir);
  for (const f of fs.readdirSync(SCRIPTS)) {
    if ((f.endsWith(".js") && !f.endsWith(".test.js")) || f.endsWith(".sh")) {
      fs.copyFileSync(path.join(SCRIPTS, f), path.join(scriptsDir, f));
    }
  }
  for (const f of fs.readdirSync(LIB_DIR)) {
    if (f.endsWith(".js") && !f.endsWith(".test.js")) fs.copyFileSync(path.join(LIB_DIR, f), path.join(libDir, f));
  }
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "initial");
  const baseSha = git(root, "rev-parse", "HEAD");

  git(root, "checkout", "-q", "-b", BRANCH);
  const missionDir = path.join(root, ".planning", "missions", state);
  fs.mkdirSync(missionDir, { recursive: true });
  const missionFile = path.join(missionDir, `${ID}-policy.md`);
  fs.writeFileSync(missionFile, missionText({ state, extra: options.extra || [] }));
  const files = options.branchFiles || { "a.txt": "added\n" };
  for (const rel of Object.keys(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), files[rel]);
  }
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "mission work");
  let remote = null;
  if (options.remote) {
    remote = mkdtemp("policy-remote-");
    git(remote, "init", "-q", "--bare", "--initial-branch=main");
    git(root, "remote", "add", "origin", remote);
    git(root, "push", "-q", "origin", "main");
  }
  if (options.checkout === "main") git(root, "checkout", "-q", "main");
  return { root, id: ID, branch: BRANCH, baseSha, missionFile, state, remote };
}

function commitAll(root, message) {
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", message);
  return git(root, "rev-parse", "HEAD");
}

// Run an installed script. `stubs` are installStub() results put on PATH.
function run(proj, script, args = [], { stubs = [], env = {}, cwd } = {}) {
  const root = proj.root || proj;
  const dirs = stubs.map((s) => s.dir);
  const res = spawnSync(process.execPath, [path.join(root, "scripts", script), ...args], {
    cwd: cwd || root,
    env: { ...process.env, PATH: [...dirs, process.env.PATH].join(path.delimiter), ...env },
    encoding: "utf8",
  });
  res.json = null;
  try {
    res.json = JSON.parse((res.stdout || "").trim().split("\n").pop());
  } catch (_) { /* asserted by the caller */ }
  return res;
}

function describe(res) {
  return `exit ${res.status}\nstdout: ${res.stdout}\nstderr: ${res.stderr}`;
}

// A tiny test runner, the same shape every suite here uses.
function suite() {
  let passed = 0;
  let failed = 0;
  const failures = [];
  return {
    test(name, fn) {
      try {
        fn();
        passed++;
        process.stdout.write(`  ✓ ${name}\n`);
      } catch (err) {
        failed++;
        failures.push({ name, err });
        process.stdout.write(`  ✗ ${name}\n`);
      }
    },
    group(name, fn) {
      process.stdout.write(`\n${name}\n`);
      fn();
    },
    finish() {
      cleanup();
      process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
      if (failed > 0) {
        for (const { name, err } of failures) {
          process.stdout.write(`\n✗ ${name}\n${(err && err.stack) || err}\n`);
        }
        process.exit(1);
      }
    },
  };
}

module.exports = {
  ID, BRANCH, IS_WINDOWS, SCRIPTS, LIB_DIR, TEMPLATES,
  mkdtemp, cleanup, git, finding, review, installStub, missionText, makeProject, commitAll, run, describe, suite,
};
