"use strict";
//
// harness.js — shared fixtures for the L8 runner tests (M-0012):
// codex-review-hardening.test.js and codex-review-providers.test.js.
//
// Builds a throwaway git project with a non-empty diff vs main, installs
// fake-reviewer.js on PATH under a real binary's name, and runs the real
// framework/scripts/codex-review.js against it. Nothing here calls a real
// reviewer CLI: PATH entries holding a real one are dropped.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

const REVIEW_SCRIPT = path.join(__dirname, "..", "..", "codex-review.js");
const FAKE_REVIEWER = path.join(__dirname, "fake-reviewer.js");
const IS_WINDOWS = process.platform === "win32";
const REVIEWER_NAMES = ["codex", "copilot"];

const cleanups = [];

function mkdtemp(prefix) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  cleanups.push(() => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  });
  return dir;
}

function cleanup() {
  for (const c of cleanups.splice(0)) c();
}

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

// Install a fake reviewer named `name` ("codex" | "copilot"). Returns the
// directory to put on PATH and the invocation log path.
function installFakeReviewer(name, dirPrefix) {
  const dir = mkdtemp(dirPrefix || `fake-${name}-`);
  if (IS_WINDOWS) {
    fs.writeFileSync(
      path.join(dir, `${name}.cmd`),
      `@echo off\r\nnode "${FAKE_REVIEWER}" %*\r\n`
    );
  } else {
    const shim = path.join(dir, name);
    fs.writeFileSync(shim, `#!/bin/sh\nexec node "${FAKE_REVIEWER}" "$@"\n`);
    fs.chmodSync(shim, 0o755);
  }
  return { dir, log: path.join(dir, "invocations.jsonl") };
}

function readLog(logPath) {
  if (!fs.existsSync(logPath)) return [];
  return fs.readFileSync(logPath, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

// PATH with every directory that holds a real reviewer CLI removed, so a test
// can never reach one — and so "binary missing" is a state a test can create.
function pathWithoutRealReviewers() {
  const exts = IS_WINDOWS ? ["", ".exe", ".cmd", ".bat", ".com", ".ps1"] : [""];
  return (process.env.PATH || "")
    .split(path.delimiter)
    .filter(Boolean)
    .filter((dir) => !REVIEWER_NAMES.some((n) =>
      exts.some((e) => fs.existsSync(path.join(dir, n + e)))))
    .join(path.delimiter);
}

const DEFAULT_SCHEMA = fs.readFileSync(
  path.join(__dirname, "..", "..", "..", "templates", "codex-review-schema.json"), "utf8");

// Build a project:
//   main:    initial.txt (+ committed .dos-apes/codex-review-config.json when
//            `baseConfig` is given)
//   feat/x:  feature.txt holding `featureText`; HEAD is left on feat/x
//   .dos-apes/: config (working tree), prompt, schema, capability cache
//
// options:
//   config        working-tree config object (enabled:true is added)
//   baseConfig    config object committed on main (omit = untracked config)
//   baseConfigRaw raw text committed on main as the config (for broken JSON)
//   dirPrefix     prefix of the project directory name
//   featureText   content of the file the branch adds (the diff body)
//   cache         capability-cache object, or false for none
//   mission       { id, state, codex } — writes .planning/missions/<state>/…
//   baseContract  { prompt, schema } — text committed on main as the prompt
//                 template and/or the review schema (M-0013 C2). Omit a key
//                 to leave that file untracked at the base
//   contract      { prompt, schema } — working-tree text of the two files
//                 (defaults: a one-line prompt and the shipped schema);
//                 `false` for a key leaves no working-tree copy
const CONTRACT_FILES = { prompt: "codex-review-prompt.md", schema: "codex-review-schema.json" };

function makeProject(options = {}) {
  const root = mkdtemp(options.dirPrefix || "l8-runner-test-");
  git(root, "init", "-q", "--initial-branch=main");
  git(root, "config", "user.email", "test@test.local");
  git(root, "config", "user.name", "test");
  git(root, "config", "core.autocrlf", "false");

  const dosApes = path.join(root, ".dos-apes");
  const configPath = path.join(dosApes, "codex-review-config.json");
  fs.mkdirSync(dosApes, { recursive: true });

  fs.writeFileSync(path.join(root, "initial.txt"), "initial\n");
  git(root, "add", "initial.txt");
  const tracked = Boolean(options.baseConfig) || options.baseConfigRaw !== undefined;
  if (tracked) {
    fs.writeFileSync(
      configPath,
      options.baseConfigRaw !== undefined
        ? options.baseConfigRaw
        : JSON.stringify({ enabled: true, ...options.baseConfig }, null, 2)
    );
    git(root, "add", "-f", ".dos-apes/codex-review-config.json");
  }
  const baseContract = options.baseContract || {};
  for (const key of Object.keys(CONTRACT_FILES)) {
    if (baseContract[key] === undefined) continue;
    fs.writeFileSync(path.join(dosApes, CONTRACT_FILES[key]), baseContract[key]);
    git(root, "add", "-f", `.dos-apes/${CONTRACT_FILES[key]}`);
  }
  git(root, "commit", "-q", "-m", "initial");
  const baseSha = git(root, "rev-parse", "HEAD");

  git(root, "checkout", "-q", "-b", "feat/x");
  fs.writeFileSync(
    path.join(root, "feature.txt"),
    options.featureText !== undefined ? options.featureText : "added by branch\n"
  );
  git(root, "add", "feature.txt");
  const config = { enabled: true, timeout_seconds: 60, ...(options.config || {}) };
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
  if (tracked) git(root, "add", "-f", ".dos-apes/codex-review-config.json");
  git(root, "commit", "-q", "-m", "feature change");

  const contract = {
    prompt: "Review this diff.\n{{DIFF}}\n",
    schema: DEFAULT_SCHEMA,
    ...(options.contract || {}),
  };
  for (const key of Object.keys(CONTRACT_FILES)) {
    const file = path.join(dosApes, CONTRACT_FILES[key]);
    if (contract[key] === false) {
      try { fs.unlinkSync(file); } catch (_) { /* never written */ }
    } else {
      fs.writeFileSync(file, contract[key]);
    }
  }
  if (options.cache !== false) {
    fs.writeFileSync(
      path.join(dosApes, "codex-capabilities.json"),
      JSON.stringify(options.cache || {
        provider: config.provider || "codex",
        model: config.model || "gpt-6.1-sol",
        supports_output_schema: true,
        verified_at: new Date().toISOString(),
      })
    );
  }

  if (options.mission) {
    const m = options.mission;
    const state = m.state || "doing";
    const dir = path.join(root, ".planning", "missions", state);
    fs.mkdirSync(dir, { recursive: true });
    const lines = [
      "---",
      `id: ${m.id}`,
      "schema_version: 2",
      "title: runner test mission",
      `state: ${state}`,
      "created: 2026-12-04",
      "updated: 2026-12-04",
      "workspace:",
      "  branch: feat/x",
      `  worktree: .worktrees/${m.id}`,
    ];
    if (m.codex) {
      lines.push("codex:");
      for (const [k, v] of Object.entries(m.codex)) lines.push(`  ${k}: ${v}`);
    }
    lines.push("---", "", "## Workpad", "");
    fs.writeFileSync(path.join(dir, `${m.id}-runner-test.md`), lines.join("\n"));
  }

  return { root, baseSha, configPath, dosApes };
}

// Run the real codex-review.js in `proj`. `fakes` is a list of
// installFakeReviewer() results to put on PATH; `env` adds FAKE_REVIEWER_*.
// Returns the spawnSync result plus `json` (last stdout line parsed, or null)
// and `elapsedMs`.
//
// `base` is the --base value; null omits the flag so the runner resolves the
// base itself (M-0014 A3). `cwd` runs the review from another directory, e.g.
// a mission worktree of `proj` (M-0014 Part B).
function runReview(proj, { fakes = [], env = {}, args = [], base = "main", cwd } = {}) {
  const outPath = path.join(proj.root, "review-out.json");
  try { fs.unlinkSync(outPath); } catch (_) {}
  const PATH = [...fakes.map((f) => f.dir), pathWithoutRealReviewers()].join(path.delimiter);
  const childEnv = { ...process.env, ...env, PATH };
  if (fakes[0] && !("FAKE_REVIEWER_LOG" in env)) childEnv.FAKE_REVIEWER_LOG = fakes[0].log;
  const t0 = Date.now();
  const res = spawnSync(
    process.execPath,
    [REVIEW_SCRIPT, ...(base === null ? [] : ["--base", base]), "--out", outPath, ...args],
    { cwd: cwd || proj.root, env: childEnv, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }
  );
  res.elapsedMs = Date.now() - t0;
  res.outPath = outPath;
  res.json = null;
  try {
    res.json = JSON.parse((res.stdout || "").trim().split(/\r?\n/).pop());
  } catch (_) { /* no envelope */ }
  res.record = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, "utf8")) : null;
  return res;
}

function describe(res) {
  return `exit ${res.status}\nstdout: ${res.stdout}\nstderr: ${res.stderr}`;
}

module.exports = {
  REVIEW_SCRIPT,
  IS_WINDOWS,
  DEFAULT_SCHEMA,
  mkdtemp,
  cleanup,
  git,
  installFakeReviewer,
  readLog,
  pathWithoutRealReviewers,
  makeProject,
  runReview,
  describe,
};
