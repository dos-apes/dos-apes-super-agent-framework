#!/usr/bin/env node
//
// verify-run.js — run one named verification check and record the result
// (M-0019 Part A).
//
// Usage:
//   node scripts/verify-run.js <check>
//   node scripts/verify-run.js --list
//
// The entry in the mission's verification log is written by this runner,
// from the command's exit code. The caller supplies a name and nothing else.
//
// Named checks, not commands. <check> must be a name defined in
// .dos-apes/verification.json:
//
//   { "checks": { "build": { "level": "L0", "command": "npm run build" },
//                 "lint":  { "level": "L1", "command": "npm run lint" } } }
//
// The runner does not take a command on its own command line, and it takes no
// second argument of any kind. `node scripts/verify-run.js *` is on Claude
// Code's permission allowlist, and under Antigravity the PreToolUse guard
// sees only the outer command: a runner that ran whatever followed its name
// would be a way around both. A project changes its checks by editing
// verification.json, which is a reviewed diff.
//
// What a run does:
//   1. Resolves the active mission the way log-verification.js does
//      (lib/review-target.js): the invoking checkout's
//      .planning/active-mission, then the project root's.
//   2. Runs the check's command from the root of the invoking checkout,
//      through the platform shell, streaming stdout and stderr to the console
//      and to a new file
//        <mission dir>/verification/<level>-<check>-<UTC stamp>.log
//      The file is opened exclusively: an existing file is never overwritten,
//      so every attempt keeps its own output.
//   3. Appends one JSONL entry to <mission dir>/verification.jsonl: the
//      fields every entry has (timestamp, level, level_name, outcome,
//      duration_ms, details, summary) plus
//        source "runner", check, command, exit_code, started_at, ended_at,
//        output_path (relative to the mission dir, forward slashes) and
//        output_sha256 (of the output file's bytes).
//      outcome is "pass" when the exit code is 0 and "fail" otherwise. No
//      argument, option or environment variable sets it.
//   4. Exits with the command's exit code.
//
// A failed attempt stays in the log. Nothing here rewrites or removes an
// earlier entry or an earlier output file.
//
// One entry per run. A check script (check-coverage.sh and the like) reports
// its own result through log-verification.js. Under the runner that call is
// redirected: the runner sets DOS_APES_VERIFY_HANDOFF to a temporary file,
// log-verification.js writes its record there instead of to the mission log,
// and the runner copies that record's summary and details into its own
// entry (details.reported_outcome and details.reported_level keep what the
// script said). The outcome still comes from the exit code.
//
// No resolvable mission (no .planning/active-mission, or the mission file is
// not found): the command still runs, a warning goes to stderr, no entry and
// no output file are written, and the exit code is the command's.
//
// Exit codes: the command's own; 2 for a usage or configuration error
// (nothing was run).
//
// Limits. This records what ran; it does not stop someone with a shell from
// appending to the log. The independent controls are L8 and a clean-clone
// re-run.
//
// Zero dependencies: Node built-ins only.
//
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const reviewTarget = require("../lib/review-target.js");

const PREFIX = "verify-run:";
const CONFIG_REL = ".dos-apes/verification.json";
const CHECK_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const OUTPUT_DIR = "verification";

function say(msg) {
  process.stderr.write(`${PREFIX} ${msg}\n`);
}

function refuse(msg) {
  say(msg);
  process.exit(2);
}

// ─── Configuration ──────────────────────────────────────────────────────────

// → { file, checks: Map<name, { level, command }> }. Throws with a message
// that names the file.
function loadChecks(invokingRoot, projectRoot) {
  const file = reviewTarget.preferInvoking(CONFIG_REL, invokingRoot, projectRoot);
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (_) {
    throw new Error(
      `${CONFIG_REL} not found (looked at ${file}). It maps check names to a level and a command; ` +
        "the installer writes a default one"
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(text.replace(/^﻿/, ""));
  } catch (err) {
    throw new Error(`${CONFIG_REL} is not valid JSON: ${err.message}`);
  }
  const raw = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed.checks : null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`${CONFIG_REL}: "checks" must be an object of name -> { level, command }`);
  }
  const checks = new Map();
  for (const name of Object.keys(raw)) {
    const def = raw[name];
    if (!CHECK_NAME_RE.test(name)) {
      throw new Error(
        `${CONFIG_REL}: check name ${JSON.stringify(name)} is not allowed (lowercase letters, digits, ".", "_" and "-", starting with a letter or digit)`
      );
    }
    if (!def || typeof def !== "object" || Array.isArray(def)) {
      throw new Error(`${CONFIG_REL}: check "${name}" must be an object with level and command`);
    }
    if (!Object.prototype.hasOwnProperty.call(reviewTarget.LEVEL_NAMES, def.level)) {
      throw new Error(
        `${CONFIG_REL}: check "${name}" has unknown level ${JSON.stringify(def.level)} (known: ${Object.keys(reviewTarget.LEVEL_NAMES).join(", ")})`
      );
    }
    if (typeof def.command !== "string" || def.command.trim() === "") {
      throw new Error(`${CONFIG_REL}: check "${name}" needs a non-empty command string`);
    }
    // Declared retries (M-0021 F): 0, 1 or 2 extra attempts after a failure.
    // For a check whose environment can fail to start (a simulator, an
    // emulator), not for a test that sometimes fails.
    let retries = 0;
    if (Object.prototype.hasOwnProperty.call(def, "retries")) {
      if (!Number.isInteger(def.retries) || def.retries < 0 || def.retries > MAX_RETRIES) {
        throw new Error(
          `${CONFIG_REL}: check "${name}" has retries ${JSON.stringify(def.retries)}; it must be 0, 1 or 2 (the number of extra attempts after a failure)`
        );
      }
      retries = def.retries;
    }
    checks.set(name, { level: def.level, command: def.command, retries });
  }
  if (checks.size === 0) {
    throw new Error(`${CONFIG_REL}: no checks defined`);
  }
  return { file, checks };
}

const MAX_RETRIES = 2;

// ─── Output file ────────────────────────────────────────────────────────────

// 2026-12-10T19:02:28.123Z → 20261210T190228123Z
function fileStamp(date) {
  return date.toISOString().replace(/[-:.]/g, "");
}

// Opens a new output file. "wx" fails on an existing file, so nothing is
// ever overwritten; a name already taken gets a numeric suffix.
function openOutputFile(missionDir, level, check, startedAt) {
  const dir = path.join(missionDir, OUTPUT_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const base = `${level}-${check}-${fileStamp(startedAt)}`;
  for (let n = 1; n <= 1000; n++) {
    const name = n === 1 ? `${base}.log` : `${base}-${n}.log`;
    try {
      const fd = fs.openSync(path.join(dir, name), "wx");
      return { fd, abs: path.join(dir, name), rel: `${OUTPUT_DIR}/${name}` };
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
    }
  }
  throw new Error(`could not create a new output file for ${base} in ${dir}`);
}

function sha256File(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

// ─── Hand-off from a check script ───────────────────────────────────────────

// The last record a check script handed over, or null.
function readHandoff(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (_) {
    return null;
  }
  const lines = text.split("\n").filter((l) => l.trim() !== "");
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const rec = JSON.parse(lines[i]);
      if (rec && typeof rec === "object" && !Array.isArray(rec)) return rec;
    } catch (_) {
      /* not a record: try the one before */
    }
  }
  return null;
}

// ─── Run ────────────────────────────────────────────────────────────────────

// Runs `command` through the shell. With `fd`, stdout and stderr are copied
// to it as they arrive. Resolves with the exit code (never rejects).
function runCommand(command, cwd, env, fd) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(command, {
        cwd,
        env,
        shell: true,
        windowsHide: true,
        stdio: fd === null ? "inherit" : ["inherit", "pipe", "pipe"],
      });
    } catch (err) {
      say(`could not start the command: ${err.message}`);
      resolve(127);
      return;
    }
    if (fd !== null) {
      const tee = (stream) => (chunk) => {
        try {
          fs.writeSync(fd, chunk);
        } catch (_) {
          /* the console copy still goes out */
        }
        stream.write(chunk);
      };
      child.stdout.on("data", tee(process.stdout));
      child.stderr.on("data", tee(process.stderr));
    }
    child.on("error", (err) => {
      say(`could not start the command: ${err.message}`);
      resolve(127);
    });
    child.on("close", (code, signal) => {
      if (typeof code === "number") resolve(code);
      else {
        say(`the command was ended by ${signal || "a signal"}`);
        resolve(1);
      }
    });
  });
}

async function main() {
  const argv = process.argv.slice(2);
  const usage =
    "Usage: node scripts/verify-run.js <check>\n" +
    "       node scripts/verify-run.js --list\n" +
    `  <check> is a name defined in ${CONFIG_REL}. A command is never taken from the command line.`;

  if (argv.length === 0) refuse(`no check named.\n${usage}`);
  if (argv.length > 1) {
    refuse(
      `expected exactly one argument, a check name; got ${argv.length}. ` +
        `This runner does not run a command given on its command line and nothing sets the outcome.\n${usage}`
    );
  }
  const arg = argv[0];

  const cwd = process.cwd();
  const projectRoot = reviewTarget.findProjectRoot(cwd);
  const invokingRoot = reviewTarget.findInvokingRoot(cwd, projectRoot);

  let config;
  try {
    config = loadChecks(invokingRoot, projectRoot);
  } catch (err) {
    refuse(err.message);
  }
  const names = [...config.checks.keys()];

  if (arg === "--list") {
    for (const name of names) {
      const c = config.checks.get(name);
      process.stdout.write(`${name}\t${c.level}\t${c.command}${c.retries > 0 ? `\tretries=${c.retries}` : ""}\n`);
    }
    return 0;
  }

  if (!config.checks.has(arg)) {
    refuse(
      `unknown check ${JSON.stringify(arg)}. Defined in ${CONFIG_REL}: ${names.join(", ")}. ` +
        "To run something else, add a check to that file"
    );
  }
  const check = config.checks.get(arg);

  const active = reviewTarget.resolveActiveMission({ invokingRoot, projectRoot, warn: say });
  const mission = active.mission || null;
  if (!active.id) {
    say("no active mission — running the check, writing no entry");
  } else if (!mission) {
    say(`active mission ${active.id} not found in .planning/missions/ — running the check, writing no entry`);
  }

  const env = { ...process.env };
  delete env.DOS_APES_VERIFY_HANDOFF;

  // One run, or with declared retries up to `allowed` runs: each attempt is
  // a run of its own, with its own output file and its own entry. The first
  // pass ends it; a failed attempt stays in the log.
  const allowed = check.retries + 1;
  let exitCode = 1;
  for (let attempt = 1; attempt <= allowed; attempt++) {
    exitCode = await runAttempt({ arg, check, mission, invokingRoot, env, attempt, allowed });
    if (allowed === 1) break;
    if (exitCode === 0) {
      say(`${arg}: passed on attempt ${attempt} of ${allowed}`);
      break;
    }
    say(
      `${arg}: attempt ${attempt} of ${allowed} failed (exit ${exitCode})` +
        (attempt < allowed ? ` — running it again (${CONFIG_REL} declares retries: ${check.retries})` : " — no attempts left")
    );
  }
  return exitCode;
}

// One run of the check. With a mission: output file and entry. → exit code.
async function runAttempt({ arg, check, mission, invokingRoot, env: baseEnv, attempt, allowed }) {
  const env = { ...baseEnv };
  const nth = allowed > 1 ? ` (attempt ${attempt} of ${allowed})` : "";
  if (!mission) {
    return runCommand(check.command, invokingRoot, env, null);
  }

  const missionDir = path.dirname(reviewTarget.verificationLogPath(mission));
  const startedAt = new Date();
  let out;
  try {
    out = openOutputFile(missionDir, check.level, arg, startedAt);
  } catch (err) {
    say(`could not create the output file: ${err.message} — running the check, writing no entry`);
    return runCommand(check.command, invokingRoot, env, null);
  }

  const handoff = path.join(
    os.tmpdir(),
    `dos-apes-verify-handoff-${process.pid}-${crypto.randomBytes(6).toString("hex")}.jsonl`
  );
  env.DOS_APES_VERIFY_HANDOFF = handoff;

  const exitCode = await runCommand(check.command, invokingRoot, env, out.fd);
  const endedAt = new Date();
  try {
    fs.closeSync(out.fd);
  } catch (_) {
    /* already closed */
  }

  const reported = readHandoff(handoff);
  try {
    fs.rmSync(handoff, { force: true });
  } catch (_) {
    /* a temp file left behind is harmless */
  }

  const outcome = exitCode === 0 ? "pass" : "fail";
  const details =
    reported && reported.details && typeof reported.details === "object" && !Array.isArray(reported.details)
      ? { ...reported.details }
      : {};
  if (reported) {
    if (typeof reported.outcome === "string") details.reported_outcome = reported.outcome;
    if (typeof reported.level === "string") details.reported_level = reported.level;
  }
  const summary =
    (reported && typeof reported.summary === "string" && reported.summary !== ""
      ? reported.summary
      : `${arg}: ${check.command} exited ${exitCode}`) + nth;

  let outputSha = null;
  try {
    outputSha = sha256File(out.abs);
  } catch (err) {
    say(`could not hash ${out.rel}: ${err.message}`);
  }

  const extra = {
    check: arg,
    command: check.command,
    exit_code: exitCode,
    started_at: startedAt.toISOString(),
    ended_at: endedAt.toISOString(),
    output_path: out.rel,
    output_sha256: outputSha,
  };
  // Only a check that declares retries records which attempt this was.
  if (allowed > 1) {
    extra.attempt = attempt;
    extra.attempts_allowed = allowed;
  }
  const record = reviewTarget.buildVerificationRecord({
    level: check.level,
    outcome,
    summary,
    details,
    durationMs: endedAt.getTime() - startedAt.getTime(),
    source: "runner",
    extra,
  });

  try {
    reviewTarget.appendVerificationRecord(mission, record);
    say(`${check.level} ${arg}: ${outcome} (exit ${exitCode})${nth} — entry written for ${mission.id}, output in ${out.rel}`);
  } catch (err) {
    say(`could not append to ${reviewTarget.verificationLogPath(mission)}: ${err.message}`);
  }
  return exitCode;
}

main().then(
  (code) => {
    process.exitCode = typeof code === "number" ? code : 0;
  },
  (err) => {
    say(err && err.message ? err.message : String(err));
    process.exitCode = 2;
  }
);
