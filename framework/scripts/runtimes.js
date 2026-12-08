"use strict";
//
// runtimes.js — the registry of agent runtimes the framework can run under
// (M-0017 A1).
//
// Two runtimes: `claude` (Claude Code, the default) and `agy` (Google
// Antigravity's CLI). A runtime is the agent at the builder seat: the one
// that executes missions and, in the L8 loop, applies fixes. It is not an L8
// reviewer — reviewers are the providers in codex-providers.js.
//
// This file holds data and small pure helpers only. It reads no files and
// runs nothing. The installer's per-runtime logic (the skill emitter, the
// hooks.json builder, the brain-file generator) lives in bin/cli.js, keyed by
// the ids here.
//
// Where the agy values come from. The directories, the brain file name and
// the hooks.json schema are from Antigravity's published documentation. The
// rest was measured with tools/agy-contract-probe.js (repository only, not in
// the package): the hook process cwd, the argument key names and the Stop
// reason. Those measurements hold for the OS and agy version the probe ran
// on: Windows (agy 1.5.25) and macOS (agy 1.5.26), where enforcement is
// measured for the agy CLI. Linux, the Antigravity IDE and the desktop app
// are unverified.
//
// Zero dependencies: Node built-ins only.
//

const path = require("path");

function deepFreeze(value) {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

const RUNTIMES = deepFreeze({
  claude: {
    id: "claude",
    label: "Claude Code",
    binaryNames: ["claude"],
    // Customization directory, as path segments under the project (local
    // install) or under the home directory (global install).
    localDir: [".claude"],
    globalDir: [".claude"],
    brainFile: "CLAUDE.md",
    // claude -p <prompt> [--model <id>]
    fixerArgv(prompt, model) {
      return ["-p", prompt, ...(model ? ["--model", model] : [])];
    },
  },
  agy: {
    id: "agy",
    label: "Antigravity (agy CLI)",
    binaryNames: ["agy"],
    localDir: [".agents"],
    globalDir: [".gemini", "config"],
    brainFile: "GEMINI.md",
    hooksFile: "hooks.json",
    // Tool-call argument keys, in lookup order. CommandLine and Path are the
    // names the probe saw (run_command; write_file, read_file, edit_file).
    // TargetFile and file_path are checked as well, unobserved.
    commandArgKeys: ["CommandLine"],
    pathArgKeys: ["Path", "TargetFile", "file_path"],
    // Stop's terminationReason at a normal end of turn.
    stopNormalReason: "NO_TOOL_CALL",
    // agy -p <prompt> --dangerously-skip-permissions [--model <id>]
    // Headless agy without --dangerously-skip-permissions waits on prompts
    // nobody can answer. A PreToolUse hook that prints a deny decision still
    // blocks under that flag (probe run 2), which is why the loop checks the
    // guards are live before every spawn (codex-review-loop.js).
    // No --mode: the probe passed "--mode auto" and agy fell back to the
    // default mode with a warning every time, so a deny was never measured
    // under a real auto mode. The argv is the one that was measured.
    // With permissions skipped and no allowlist, the denylist guards are the
    // only control on this fixer. There is no isolation boundary.
    fixerArgv(prompt, model) {
      return [
        "-p", prompt, "--dangerously-skip-permissions",
        ...(model ? ["--model", model] : []),
      ];
    },
  },
});

const RUNTIME_IDS = Object.freeze(Object.keys(RUNTIMES));
const DEFAULT_RUNTIME = "claude";

// The registry entry for `id`, or null. Only own keys count: "constructor"
// and "__proto__" are not runtimes.
function getRuntime(id) {
  return typeof id === "string" && Object.prototype.hasOwnProperty.call(RUNTIMES, id)
    ? RUNTIMES[id]
    : null;
}

function requireRuntime(id) {
  const runtime = getRuntime(id);
  if (!runtime) {
    throw new Error(`unknown runtime ${JSON.stringify(id)} — expected one of: ${RUNTIME_IDS.join(", ")}`);
  }
  return runtime;
}

// customizationDir(id, { scope, base, home }) → absolute or base-relative path
//   scope "local":  <base>/<localDir>     (base = the project root)
//   scope "global": <home>/<globalDir>    (home = the user's home directory)
function customizationDir(id, { scope, base, home } = {}) {
  const runtime = requireRuntime(id);
  if (scope === "local") return path.join(base, ...runtime.localDir);
  if (scope === "global") return path.join(home, ...runtime.globalDir);
  throw new Error(`customizationDir: scope must be "local" or "global", got ${JSON.stringify(scope)}`);
}

// The argv (without the binary) that runs `id` headless on `prompt`.
function fixerArgv(id, prompt, model) {
  return requireRuntime(id).fixerArgv(prompt, model || null);
}

// The working directory Antigravity gives a hook process, for a hook
// declared in the hooks.json at `hooksJsonPath`: the directory that holds
// that file. Measured (see the header), and stated the same way in agy's
// built-in documentation. Both the installer (which writes the hook command
// relative to this directory) and the loop's preflight (which runs the
// command from it) go through this one function.
function hookCwdFor(hooksJsonPath) {
  return path.dirname(path.resolve(hooksJsonPath));
}

module.exports = {
  RUNTIMES,
  RUNTIME_IDS,
  DEFAULT_RUNTIME,
  getRuntime,
  customizationDir,
  fixerArgv,
  hookCwdFor,
};
