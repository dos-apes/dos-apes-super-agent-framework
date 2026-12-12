#!/usr/bin/env node
"use strict";
//
// runtime-hook-adapter.js — run the framework's hook scripts under a runtime
// whose hook contract is not Claude Code's (M-0017 A2).
//
//   node <path>/runtime-hook-adapter.js --runtime agy --mode <mode> [script]
//                                       [--deadline-ms N]
//
// This file's name is permanent. An installed .agents/hooks.json names it,
// and the installer never overwrites a hooks.json that exists.
//
// Only `--runtime agy` (Antigravity) is implemented.
//
// Why this exists. The framework's guards speak Claude Code's hook contract:
// JSON with tool_name / tool_input on stdin, exit 2 to block. Antigravity's
// contract is different in the three ways that matter:
//   - a hook blocks only by exiting 0 and printing {"decision":"deny"}. A
//     non-zero exit, a timeout, a missing binary and non-JSON output are all
//     logged and the tool call goes ahead;
//   - the tool call arrives as toolCall { name, args } with other key names;
//   - the hook process starts in the directory that holds hooks.json, not in
//     the project root.
// Measured with tools/agy-contract-probe.js on Windows (agy 1.5.25) and on
// macOS (agy 1.5.26), and stated the same way in agy's built-in
// documentation. It has not been measured on Linux.
//
// Rules for every mode:
//   - Exit code 0, always. stdout carries exactly one JSON object and
//     nothing else. What the script prints, and any diagnostics, go to
//     stderr.
//   - Workspace root: stdin.cwd, else stdin.workspacePaths[0], else the
//     parent of this file's directory. Scripts run with that as their cwd.
//   - [script] is resolved against this file's own directory, so hooks.json
//     passes a bare file name (guard-main-branch.sh).
//   - Scripts run through the bash run-hook.js finds (findBash).
//   - A deadline, shorter than the hook's timeout in hooks.json. When it
//     passes, the script is killed: pre-guard prints deny, every other mode
//     prints {}. Default 8000 ms.
//
// Modes:
//   pre-guard <script.sh>      fail closed. {"decision":"allow"} only when
//                              the script exits 0 — for every path the call
//                              names, when it names more than one. Anything
//                              else — a non-zero
//                              exit, a kill, a missing script, unparseable
//                              stdin, no working bash, the deadline — prints
//                              {"decision":"deny","reason":"..."}.
//   post-advisory <script.sh>  best effort. Always {}.
//   session-start              runs metrics-init.sh best effort and injects
//                              one system message naming the branch; {} on
//                              any error.
//   stop-review                the L0.5 auto-review trigger. On a normal end
//                              of turn with files listed in
//                              .planning/.modified-files.txt it clears the
//                              list and prints {"decision":"continue"} with
//                              the files; otherwise {}. Before that it asks
//                              the delivery gate (lib/delivery.js stopGate):
//                              a mission in review on this branch whose
//                              delivery is incomplete also answers
//                              {"decision":"continue"}, at most three times
//                              per mission.
//
// An unknown runtime prints deny in pre-guard and {} elsewhere. An unknown or
// missing mode prints deny: the adapter cannot tell which event it is wired
// to, and only PreToolUse acts on a deny.
//
// How the deadline is kept. The process hooks.json starts is a supervisor:
// it reads stdin, starts a second copy of this file as a worker, and waits
// for either the worker's answer or the deadline. The worker does the
// blocking work (finding a bash, running the script). The supervisor never
// blocks, so its timer always fires — a worker stuck on a hanging bash
// launcher cannot make the hook run into Antigravity's own timeout, where
// the tool call would go ahead.
//
// Zero dependencies: Node built-ins only.
//

const fs = require("fs");
const path = require("path");
const { spawn, spawnSync } = require("child_process");

const { getRuntime } = require("./runtimes.js");

const MODES = Object.freeze(["pre-guard", "post-advisory", "session-start", "stop-review"]);
const DEFAULT_DEADLINE_MS = 8000;
const TASKKILL_TIMEOUT_MS = 800;
const REASON_MAX = 1500;
const MODIFIED_FILES = path.join(".planning", ".modified-files.txt");

// Antigravity tool name → the Claude Code tool name the scripts expect.
const TOOL_NAMES = Object.freeze({
  run_command: "Bash",
  edit_file: "Write",
  write_file: "Write",
  write_to_file: "Write",
  read_file: "Read",
  view_file: "Read",
});

// ─── Arguments ──────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const out = { worker: false, runtime: null, mode: null, script: null, deadlineRaw: null, extra: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--worker") out.worker = true;
    else if (a === "--runtime") out.runtime = argv[++i] === undefined ? null : argv[i];
    else if (a === "--mode") out.mode = argv[++i] === undefined ? null : argv[i];
    else if (a === "--deadline-ms") out.deadlineRaw = argv[++i] === undefined ? "" : argv[i];
    else if (out.script === null) out.script = a;
    else out.extra.push(a);
  }
  return out;
}

function oneLine(text) {
  const flat = String(text === undefined || text === null ? "" : text).replace(/\s+/g, " ").trim();
  return flat.length > REASON_MAX ? flat.slice(0, REASON_MAX) + "..." : flat;
}

function deny(reason) {
  return { decision: "deny", reason: oneLine(reason) || "the guard could not run" };
}

// What a mode prints when it could not do its job.
function failure(mode, reason) {
  return mode === "pre-guard" || !MODES.includes(mode) ? deny(reason) : {};
}

function diag(message) {
  try {
    process.stderr.write(`runtime-hook-adapter: ${oneLine(message)}\n`);
  } catch (_) {
    /* stderr closed: nothing to do */
  }
}

// ─── Payload ────────────────────────────────────────────────────────────────

function parsePayload(raw) {
  try {
    const parsed = JSON.parse(raw);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch (_) {
    return null;
  }
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch (_) {
    return false;
  }
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch (_) {
    return false;
  }
}

function workspaceRoot(payload) {
  if (payload) {
    if (typeof payload.cwd === "string" && payload.cwd && isDir(payload.cwd)) return payload.cwd;
    const first = Array.isArray(payload.workspacePaths) ? payload.workspacePaths[0] : null;
    if (typeof first === "string" && first && isDir(first)) return first;
  }
  return path.resolve(__dirname, "..");
}

function firstString(args, keys) {
  for (const key of keys) {
    if (typeof args[key] === "string" && args[key] !== "") return args[key];
  }
  return "";
}

// translate(runtime, toolCall) → the Claude Code hook stdin for that call.
function translate(runtime, toolCall) {
  const name = String(toolCall.name);
  const args = toolCall.args !== null && typeof toolCall.args === "object" ? toolCall.args : {};
  const mapped = Object.prototype.hasOwnProperty.call(TOOL_NAMES, name) ? TOOL_NAMES[name] : null;
  if (mapped === "Bash") {
    return { tool_name: "Bash", tool_input: { command: firstString(args, runtime.commandArgKeys) } };
  }
  if (mapped === "Write" || mapped === "Read") {
    return { tool_name: mapped, tool_input: { file_path: firstString(args, runtime.pathArgKeys) } };
  }
  // A tool this file has no name for: keep its name, and carry whichever of
  // the two things a guard reads that the call has.
  const input = {};
  const command = firstString(args, runtime.commandArgKeys);
  const filePath = firstString(args, runtime.pathArgKeys);
  if (command) input.command = command;
  if (filePath) input.file_path = filePath;
  return { tool_name: name, tool_input: input };
}

// Every payload a guard has to pass for one tool call. Normally one. A call
// that carries more than one path key with different values gets one payload
// per value: this file cannot know which key the tool itself will read (only
// Path has been observed), so a guard that looked at one of them could be
// shown a harmless path while the tool writes to another. The caller allows
// the call only when the guard allows every payload.
function guardPayloads(runtime, toolCall) {
  const first = translate(runtime, toolCall);
  const args = toolCall.args !== null && typeof toolCall.args === "object" ? toolCall.args : {};
  if (!Object.prototype.hasOwnProperty.call(first.tool_input, "file_path")) return [first];
  const values = [];
  for (const key of runtime.pathArgKeys) {
    const v = args[key];
    if (typeof v === "string" && v !== "" && !values.includes(v)) values.push(v);
  }
  if (values.length <= 1) return [first];
  return values.map((v) => ({ tool_name: first.tool_name, tool_input: { ...first.tool_input, file_path: v } }));
}

// ─── Running a script (worker only) ─────────────────────────────────────────

// runScript(script, root, input) → { ok, why, stderr }
//   ok   the script ran and exited 0
//   why  one line saying what went wrong, when it did not
function runScript(script, root, input) {
  if (!script) return { ok: false, why: "no script given to the adapter", stderr: "" };
  const scriptPath = path.resolve(__dirname, script);
  if (!isFile(scriptPath)) return { ok: false, why: `hook script not found: ${script}`, stderr: "" };

  const { findBash } = require("./run-hook.js");
  const bash = findBash();
  if (!bash.path) return { ok: false, why: `no working POSIX bash to run ${script}: ${bash.reason}`, stderr: "" };

  let r;
  try {
    r = spawnSync(bash.path, [scriptPath.split(path.sep).join("/")], {
      cwd: root,
      input,
      encoding: "utf8",
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
    });
  } catch (err) {
    return { ok: false, why: `${script} could not be started (${(err && err.code) || "error"})`, stderr: "" };
  }
  // Everything the script printed goes to stderr: stdout is the answer's.
  if (r.stdout) process.stderr.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.error) return { ok: false, why: `${script} could not be run (${r.error.code || r.error.message})`, stderr: r.stderr || "" };
  if (r.status === null) return { ok: false, why: `${script} was killed (${r.signal})`, stderr: r.stderr || "" };
  if (r.status !== 0) return { ok: false, why: `${script} exited ${r.status}`, stderr: r.stderr || "" };
  return { ok: true, why: null, stderr: r.stderr || "" };
}

// The reason shown to the agent when a guard blocks: the guard's own message
// when it gave one (guard-main-branch.sh prints {"block":true,"message":..}),
// else what it wrote to stderr, else what went wrong.
function guardReason(result) {
  const text = String(result.stderr || "").trim();
  if (text) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed.message === "string" && parsed.message.trim()) return parsed.message;
    } catch (_) {
      /* not JSON: use the text */
    }
    return text;
  }
  return result.why;
}

// ─── Modes (worker only) ────────────────────────────────────────────────────

function modePreGuard(runtime, script, raw) {
  const payload = parsePayload(raw);
  if (!payload) return deny("the hook's stdin is not a JSON object — the guard could not read the tool call");
  const toolCall = payload.toolCall;
  if (toolCall === null || typeof toolCall !== "object" || typeof toolCall.name !== "string") {
    return deny("the hook's stdin has no toolCall — the guard could not read the tool call");
  }
  const root = workspaceRoot(payload);
  for (const guardInput of guardPayloads(runtime, toolCall)) {
    const result = runScript(script, root, JSON.stringify(guardInput));
    if (!result.ok) return deny(guardReason(result));
  }
  return { decision: "allow" };
}

function modePostAdvisory(runtime, script, raw) {
  const payload = parsePayload(raw);
  const toolCall = payload && payload.toolCall;
  if (!payload || toolCall === null || typeof toolCall !== "object" || typeof toolCall.name !== "string") {
    diag(`post-advisory ${script || ""}: stdin carries no tool call; nothing run`);
    return {};
  }
  const result = runScript(script, workspaceRoot(payload), JSON.stringify(translate(runtime, toolCall)));
  if (!result.ok) diag(`post-advisory: ${result.why}`);
  return {};
}

function modeSessionStart(raw) {
  const root = workspaceRoot(parsePayload(raw));
  const metrics = runScript("metrics-init.sh", root, "");
  if (!metrics.ok) diag(`session-start: ${metrics.why}`);
  const r = spawnSync("git", ["-C", root, "branch", "--show-current"], { encoding: "utf8", windowsHide: true });
  const branch = r.status === 0 ? String(r.stdout).trim() : "";
  if (!branch) return {};
  return {
    injectSteps: [{ systemMessage: { systemMessage: `Dos Apes session started on branch ${branch}.` } }],
  };
}

// The delivery gate (M-0020 C4): lib/delivery.js decides. Asked first, on a
// normal end of turn only. It keeps its own count of reminders per mission
// and does not read continuationActive: agy 1.5.25 on Windows reported
// continuationActive false on the stop that followed a "continue" (M-0020
// G0), so that field cannot bound anything. Any error lets the stop through.
function deliveryStop(payload, deadlineMs) {
  try {
    const { stopGate } = require("../lib/delivery.js");
    const timeoutMs = Math.max(1500, Math.floor((Number(deadlineMs) || 8000) / 3));
    const answer = stopGate({ cwd: workspaceRoot(payload), timeoutMs });
    if (answer.fire) return { decision: "continue", reason: answer.message };
    if (answer.capped) diag(answer.message);
  } catch (err) {
    diag(`stop-review: delivery gate: ${(err && err.message) || err}`);
  }
  return null;
}

function modeStopReview(runtime, raw, deadlineMs) {
  const payload = parsePayload(raw);
  if (!payload) return {};
  if (payload.terminationReason === runtime.stopNormalReason) {
    const held = deliveryStop(payload, deadlineMs);
    if (held) return held;
  }
  // A stop this hook already asked to continue, or one that is not a normal
  // end of turn: let it stop. Asking again would loop.
  if (payload.continuationActive === true) return {};
  if (payload.terminationReason !== runtime.stopNormalReason) return {};

  const file = path.join(workspaceRoot(payload), MODIFIED_FILES);
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (_) {
    return {};
  }
  const files = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (files.length === 0) return {};
  // Cleared before the answer is printed, so a second stop passes when
  // nothing else has been edited.
  fs.writeFileSync(file, "");
  return {
    decision: "continue",
    reason:
      "L0.5 auto-review: inspect the files listed below against the review skill " +
      "(.agents/skills/review/SKILL.md or .claude/skills/review.md), fix any issue with " +
      "confidence >= 80, then finish:\n" + files.join("\n"),
  };
}

function workerAnswer(args, raw) {
  const runtime = getRuntime(args.runtime);
  // Only Antigravity's contract is implemented.
  if (!runtime || runtime.id !== "agy") {
    return failure(args.mode, `unknown runtime ${JSON.stringify(args.runtime)} — this adapter implements "agy" only`);
  }
  switch (args.mode) {
    case "pre-guard": return modePreGuard(runtime, args.script, raw);
    case "post-advisory": return modePostAdvisory(runtime, args.script, raw);
    case "session-start": return modeSessionStart(raw);
    case "stop-review": return modeStopReview(runtime, raw, args.deadlineRaw);
    default: return deny(`unknown adapter mode ${JSON.stringify(args.mode)}`);
  }
}

function workerMain(args) {
  const chunks = [];
  process.stdin.on("data", (d) => chunks.push(d));
  process.stdin.on("error", () => {});
  process.stdin.on("end", () => {
    let answer;
    try {
      answer = workerAnswer(args, Buffer.concat(chunks).toString("utf8"));
    } catch (err) {
      answer = failure(args.mode, `adapter error: ${(err && err.message) || err}`);
    }
    // No process.exit here: the write to the supervisor's pipe finishes
    // first, then the process ends on its own.
    process.exitCode = 0;
    process.stdout.write(JSON.stringify(answer));
  });
}

// ─── Supervisor ─────────────────────────────────────────────────────────────

function killTree(child) {
  if (!child || child.pid === undefined || child.exitCode !== null) return;
  try {
    if (process.platform === "win32") {
      // Synchronous on purpose: a taskkill started and left behind does not
      // outlive this process reliably, and the script would run on. The
      // answer is already written. taskkill takes a fraction of a second;
      // the cap keeps this process inside Antigravity's own timeout.
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore", windowsHide: true, timeout: TASKKILL_TIMEOUT_MS,
      });
    } else {
      // The worker was started as a process-group leader.
      process.kill(-child.pid, "SIGKILL");
    }
  } catch (_) {
    try {
      child.kill("SIGKILL");
    } catch (__) {
      /* already gone */
    }
  }
}

function supervisorMain(args) {
  let finished = false;
  let worker = null;

  // Print the one answer, clean up, exit 0. First call wins.
  const finish = (answer) => {
    if (finished) return;
    finished = true;
    const text = JSON.stringify(answer);
    let written = false;
    for (let attempt = 0; attempt < 50 && !written; attempt++) {
      try {
        fs.writeSync(1, text);
        written = true;
      } catch (err) {
        if (!err || err.code !== "EAGAIN") break;
      }
    }
    killTree(worker);
    if (written) process.exit(0);
    process.stdout.write(text, () => process.exit(0));
  };

  if (!MODES.includes(args.mode)) {
    return finish(deny(`unknown adapter mode ${JSON.stringify(args.mode)} — expected one of: ${MODES.join(", ")}`));
  }
  let deadlineMs = DEFAULT_DEADLINE_MS;
  if (args.deadlineRaw !== null) {
    if (!/^[1-9]\d{0,8}$/.test(args.deadlineRaw)) {
      return finish(failure(args.mode, `--deadline-ms must be a positive integer, got ${JSON.stringify(args.deadlineRaw)}`));
    }
    deadlineMs = parseInt(args.deadlineRaw, 10);
  }

  // Counted from the start of this process, so Node's own start-up time is
  // inside the deadline.
  const remaining = Math.max(1, deadlineMs - Math.round(process.uptime() * 1000));
  setTimeout(() => {
    diag(`${args.mode} ${args.script || ""}: no answer within the ${deadlineMs} ms deadline`);
    finish(failure(args.mode, `the guard did not answer within the ${deadlineMs} ms deadline`));
  }, remaining);

  const chunks = [];
  process.stdin.on("data", (d) => chunks.push(d));
  process.stdin.on("error", () => finish(failure(args.mode, "the hook's stdin could not be read")));
  process.stdin.on("end", () => {
    if (finished) return;
    const workerArgs = [__filename, "--worker", "--mode", args.mode];
    if (args.runtime !== null) workerArgs.push("--runtime", args.runtime);
    if (args.script !== null) workerArgs.push(args.script);
    try {
      worker = spawn(process.execPath, workerArgs, {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        detached: process.platform !== "win32",
      });
    } catch (err) {
      return finish(failure(args.mode, `the adapter could not start its worker (${(err && err.code) || "error"})`));
    }
    let out = "";
    worker.stdout.setEncoding("utf8");
    worker.stdout.on("data", (d) => {
      out += d;
    });
    worker.stderr.on("data", (d) => {
      try {
        process.stderr.write(d);
      } catch (_) {
        /* stderr closed */
      }
    });
    worker.on("error", (err) => {
      finish(failure(args.mode, `the adapter could not start its worker (${(err && err.code) || "error"})`));
    });
    worker.on("close", (code) => {
      const answer = parsePayload(out);
      if (answer) return finish(answer);
      finish(failure(args.mode, `the adapter's worker gave no answer (exit ${code})`));
    });
    worker.stdin.on("error", () => {});
    worker.stdin.end(Buffer.concat(chunks));
  });
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  if (args.worker) workerMain(args);
  else supervisorMain(args);
}

module.exports = { translate, guardPayloads, workspaceRoot, MODES, TOOL_NAMES };
