#!/usr/bin/env node
"use strict";
//
// run-hook.js — run a hook's shell script with a bash that actually works.
//
//   node scripts/run-hook.js [--blocking] scripts/<name>.sh [args...]
//
// Why this exists. A hook line of the form `bash scripts/<guard>.sh` trusts
// whatever `bash` is first on PATH. On Windows that can be the WSL launcher
// (C:\Windows\System32\bash.exe) with no usable distribution: it exits 1
// without running the script. Claude Code treats exit 1 from a hook as a
// non-blocking error, so a guard launched that way fails OPEN — the tool
// call it should have blocked goes ahead. Only exit 2 blocks.
//
// What it does.
//   1. Finds a working POSIX bash. Candidates, in order:
//        Windows: CLAUDE_CODE_GIT_BASH_PATH when it names a file; then Git
//                 for Windows' own bash, derived from where git is installed
//                 (<root>\bin\bash.exe, then <root>\usr\bin\bash.exe, for
//                 each git.exe on PATH); then every bash.exe on PATH.
//        elsewhere: every executable named bash on PATH.
//      A candidate counts only if it really runs `bash -c "echo ok"` and
//      prints ok. A launcher that exists but cannot run anything is skipped.
//   2. Runs the script with that bash. stdin, stdout and stderr are passed
//      straight through.
//   3. Exit code, without --blocking: the script's own; or 1, with one line
//      on stderr, if no bash works or the script cannot be started or is
//      killed.
//   4. Exit code, with --blocking: 0 only when the script exits 0. The
//      script's own 2 is passed on with nothing added. Every other outcome
//      (no working bash, script missing, killed, any other code) → exit 2
//      with one line on stderr, so the hook blocks.
//
// Zero dependencies: Node built-ins only. Also required by the guard test
// suites, which use findBash() so they test with the bash a hook would get.
//

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const PROBE_TIMEOUT_MS = 3000;

// PATH is spelled "Path" in most Windows environments. process.env hides
// that; a plain object (a test's env, a copied env) does not.
function pathValue(env) {
  if (typeof env.PATH === "string") return env.PATH;
  for (const key of Object.keys(env)) {
    if (/^path$/i.test(key) && typeof env[key] === "string") return env[key];
  }
  return "";
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch (_) {
    return false;
  }
}

function isExecutableFile(p) {
  if (!isFile(p)) return false;
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return true;
  } catch (_) {
    return false;
  }
}

// Git for Windows' root, from a directory that holds git.exe: the nearest
// ancestor (up to three levels: cmd\, bin\, mingw64\bin\, clangarm64\bin\)
// that has a bash under bin\ or usr\bin\.
function gitRootAbove(dir) {
  let cur = dir;
  for (let i = 0; i < 3; i++) {
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
    if (isFile(path.join(cur, "bin", "bash.exe")) || isFile(path.join(cur, "usr", "bin", "bash.exe"))) {
      return cur;
    }
  }
  return null;
}

// bashCandidates({ env, platform }) → [{ path, source }], in the order they
// will be tried. Only looks at the file system; runs nothing.
function bashCandidates({ env = process.env, platform = process.platform } = {}) {
  const win = platform === "win32";
  const dirs = pathValue(env)
    .split(win ? ";" : ":")
    .map((d) => d.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean);

  const out = [];
  const seen = new Set();
  const add = (p, source) => {
    const key = win ? path.resolve(p).toLowerCase() : path.resolve(p);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ path: p, source });
  };

  if (!win) {
    for (const dir of dirs) {
      const p = path.join(dir, "bash");
      if (isExecutableFile(p)) add(p, "path");
    }
    return out;
  }

  const override = env.CLAUDE_CODE_GIT_BASH_PATH;
  if (typeof override === "string" && override.trim() && isFile(override.trim())) {
    add(override.trim(), "CLAUDE_CODE_GIT_BASH_PATH");
  }
  for (const dir of dirs) {
    if (!isFile(path.join(dir, "git.exe"))) continue;
    const root = gitRootAbove(dir);
    if (!root) continue;
    // bin\bash.exe first: it is the entry point that sets up Git's own
    // PATH (grep, tr, dirname …) when started from outside Git Bash.
    for (const rel of [["bin", "bash.exe"], ["usr", "bin", "bash.exe"]]) {
      const p = path.join(root, ...rel);
      if (isFile(p)) add(p, "git-for-windows");
    }
  }
  for (const dir of dirs) {
    const p = path.join(dir, "bash.exe");
    if (isFile(p)) add(p, "path");
  }
  return out;
}

// probeBash(file, env) → null when `file -c "echo ok"` prints ok and exits
// 0, else a short reason.
function probeBash(file, env) {
  let r;
  try {
    r = spawnSync(file, ["-c", "echo ok"], {
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: PROBE_TIMEOUT_MS,
      windowsHide: true,
    });
  } catch (err) {
    return `could not be started (${err && err.code ? err.code : "error"})`;
  }
  if (r.error) {
    return r.error.code === "ETIMEDOUT"
      ? `no answer in ${PROBE_TIMEOUT_MS / 1000}s`
      : `could not be started (${r.error.code || "error"})`;
  }
  if (r.status !== 0) return r.status === null ? `killed (${r.signal})` : `exit ${r.status}`;
  if (String(r.stdout).trim() !== "ok") return "did not print ok";
  return null;
}

// findBash({ env, platform }) → { path, source, tried, reason }
//   path    the first candidate that passes the probe, or null
//   source  where it came from ("git-for-windows", "path", …), or null
//   tried   the candidates rejected before it: [{ path, source, why }]
//   reason  one line saying why there is no bash, or null
function findBash({ env = process.env, platform = process.platform } = {}) {
  const tried = [];
  for (const cand of bashCandidates({ env, platform })) {
    const why = probeBash(cand.path, env);
    if (why === null) return { path: cand.path, source: cand.source, tried, reason: null };
    tried.push({ path: cand.path, source: cand.source, why });
  }
  const reason = tried.length === 0
    ? "no bash on PATH" + (platform === "win32" ? " and no Git for Windows found from git's location" : "")
    : "tried " + tried.map((t) => `${t.path} (${t.why})`).join("; ");
  return { path: null, source: null, tried, reason: reason.replace(/[\r\n]+/g, " ") };
}

function usage() {
  return "usage: node scripts/run-hook.js [--blocking] <script.sh> [args...]";
}

function main(argv) {
  let blocking = false;
  let i = 0;
  for (; i < argv.length; i++) {
    if (argv[i] === "--blocking") blocking = true;
    else if (argv[i] === "--") { i++; break; }
    else break;
  }
  const script = argv[i];
  const rest = argv.slice(i + 1);

  // One line, then the exit code that makes a blocking hook block.
  const fail = (message) => {
    const tail = blocking ? " — blocked: this hook is a guard and could not run." : "";
    process.stderr.write(`run-hook: ${message}${tail}\n`.replace(/[\r\n]+(?=.)/g, " "));
    return blocking ? 2 : 1;
  };

  if (!script) return fail(`no script given (${usage()})`);

  const bash = findBash();
  if (!bash.path) {
    return fail(
      `no working POSIX bash to run ${script}: ${bash.reason}. ` +
      (process.platform === "win32"
        ? "Install Git for Windows, or set CLAUDE_CODE_GIT_BASH_PATH to its bash.exe"
        : "Put a working bash on PATH"),
    );
  }

  const r = spawnSync(bash.path, [script, ...rest], { stdio: "inherit", windowsHide: true });
  if (r.error) return fail(`${bash.path} could not start ${script} (${r.error.code || r.error.message})`);
  if (r.status === null) return fail(`${script} was killed (${r.signal})`);
  if (!blocking || r.status === 0) return r.status;
  // A guard has two answers: 0 (allow) and 2 (block, with its own message).
  // Anything else means it did not finish its job: a missing script (bash
  // exits 127), an error, a kill reported as a code. Claude Code would let
  // the tool call through on those, so they become 2.
  if (r.status === 2) return 2;
  return fail(`${script} exited ${r.status}, not 0 or 2`);
}

if (require.main === module) {
  process.exit(main(process.argv.slice(2)));
}

module.exports = { findBash, bashCandidates, probeBash };
