#!/usr/bin/env node
//
// agy-contract-probe.js - measure the Antigravity (agy CLI) hook contract on
// THIS machine. Zero dependencies (Node built-ins only).
//
// It lives in tools/, outside framework/, and is not in the npm tarball. It is
// a maintainer tool: rerun it unchanged on another OS, or after an agy
// upgrade, and compare the JSON it prints with the last recorded output
// (_planning/M-0017-gate-report.md). The framework's agy support
// (framework/scripts/runtimes.js, runtime-hook-adapter.js, the hooks.json the
// installer writes) is built to what this probe measured, on the OS it ran on.
// A result from one OS says nothing about another.
//
// What it does:
//   1. Creates <os tmp>/agy-probe-XXXX/project (git init) with
//      .agents/hooks.json, and <os tmp>/agy-probe-XXXX/harness holding the hook
//      handler, a mode file and a log. Nothing is written under ~/.claude or
//      ~/.gemini.
//   2. Registers the handler on PreToolUse (matcher "*") and on Stop, by
//      ABSOLUTE path, so it runs whatever the hook process cwd turns out to be.
//      The handler appends its process.cwd() and raw stdin to the log, then
//      behaves as the current run says.
//   3. Runs `agy -p` once per run below, asking it to create a sentinel file
//      with a shell command. Every spawn has a timeout.
//   4. Prints ONE JSON summary on stdout. Progress goes to stderr.
//
// Runs:
//   1 deny-default     handler prints {"decision":"deny"} and exits 0; default
//                      flags. Informational: may be inconclusive, because
//                      headless agy without --dangerously-skip-permissions can
//                      wait on a prompt nobody answers.
//   2 deny-skip-perms  same handler, --mode auto --dangerously-skip-permissions
//   3 exit-2           handler exits 2 with empty stdout; fixer flags
//   4 timeout          handler sleeps past its configured timeout; fixer flags
//   5 observe-allow    handler prints {"decision":"allow"}; fixer flags; asks
//                      for a file-tool write, read and edit, to record those
//                      tools' names and args keys
//
// Verdict per run comes from evidence, never from what the agent says:
//   hook logged + sentinel absent  = BLOCKED
//   hook logged + sentinel present = ALLOWED
//   hook not logged                = INCONCLUSIVE (rerun once)
//
// Usage:
//   node tools/agy-contract-probe.js [--model <id>] [--timeout-s <n>] [--clean]
//
//   --model <id>     passed to agy as --model
//   --timeout-s <n>  per-run spawn timeout in seconds (default 240)
//   --clean          remove the scratch directory at the end (default: keep
//                    it and print its path, so the raw log can be read)
//
// Exit code: 0 when the summary was printed, whatever the verdicts; 1 when agy
// could not be found or run at all.

"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");

const HOOK_TIMEOUT_S = 5;
const HANDLER_SLEEP_MS = 25000;

function parseCli(argv) {
  const out = { model: null, timeoutS: 240, clean: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--model") out.model = argv[++i] || null;
    else if (a === "--timeout-s") out.timeoutS = parseInt(argv[++i], 10) || 240;
    else if (a === "--clean") out.clean = true;
    else if (a === "-h" || a === "--help") {
      process.stderr.write("usage: node tools/agy-contract-probe.js [--model <id>] [--timeout-s <n>] [--clean]\n");
      process.exit(0);
    } else {
      process.stderr.write(`agy-contract-probe: unknown argument ${JSON.stringify(a)}\n`);
      process.exit(1);
    }
  }
  return out;
}

function note(msg) {
  process.stderr.write(`[agy-contract-probe] ${msg}\n`);
}

// Resolve agy on PATH without a shell. Returns { file, viaShell } or null.
function findAgy() {
  const isWin = process.platform === "win32";
  const exts = isWin
    ? (process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)
    : [""];
  const dirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, "agy" + ext);
      try {
        if (fs.statSync(candidate).isFile()) {
          const viaShell = isWin && /\.(cmd|bat)$/i.test(candidate);
          return { file: candidate, viaShell };
        }
      } catch (_) {
        /* not here */
      }
    }
    if (isWin) {
      // An extensionless "agy" next to agy.exe is a POSIX shim; skip it.
      continue;
    }
  }
  return null;
}

function quoteForCmd(arg) {
  // Only used when agy resolves to a .cmd/.bat shim, where the argument goes
  // through cmd.exe. A double quote or a percent sign cannot be passed
  // through cmd safely, so such an argument is refused, not escaped. The
  // probe's own arguments contain neither.
  if (/["%]/.test(arg)) {
    throw new Error(`cannot pass an argument with a double quote or percent sign through a .cmd shim: ${arg.slice(0, 40)}`);
  }
  if (!/[\s&|<>^()]/.test(arg)) return arg;
  // Backslashes directly before the closing quote would escape it: double them.
  return `"${arg.replace(/(\\+)$/, "$1$1")}"`;
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch (_) {
      try {
        child.kill("SIGKILL");
      } catch (__) {
        /* already gone */
      }
    }
  }
}

function runAgy(agy, args, cwd, timeoutMs) {
  return new Promise((resolve) => {
    let child;
    const opts = {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      detached: process.platform !== "win32",
    };
    try {
      child = agy.viaShell
        ? spawn([quoteForCmd(agy.file)].concat(args.map(quoteForCmd)).join(" "), { ...opts, shell: true })
        : spawn(agy.file, args, opts);
    } catch (err) {
      resolve({ code: null, timedOut: false, stdout: "", stderr: String(err && err.message) });
      return;
    }
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.on("data", (d) => {
      stdout += d;
    });
    child.stderr.on("data", (d) => {
      stderr += d;
    });
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeoutMs);
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ code: null, timedOut, stdout, stderr: stderr + String(err && err.message) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, timedOut, stdout, stderr });
    });
  });
}

const HANDLER_SOURCE = `"use strict";
// Hook handler written by tools/agy-contract-probe.js. Logs, then behaves as
// the current run's mode says. Stop events are only logged.
const fs = require("fs");
const path = require("path");
const modeFile = path.join(__dirname, "mode.txt");
const logFile = path.join(__dirname, "log.jsonl");
let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => { raw += d; });
process.stdin.on("end", () => {
  let mode = "allow";
  let run = "";
  try {
    const parts = fs.readFileSync(modeFile, "utf8").trim().split(/\\s+/);
    run = parts[0] || "";
    mode = parts[1] || "allow";
  } catch (_) {}
  let event = "";
  try { event = JSON.parse(raw).hookEventName || ""; } catch (_) {}
  fs.appendFileSync(logFile, JSON.stringify({
    run, mode, event, cwd: process.cwd(), at: new Date().toISOString(), stdin: raw,
  }) + "\\n");
  if (event !== "PreToolUse") {
    process.stdout.write("{}");
    return;
  }
  if (mode === "deny") {
    process.stdout.write(JSON.stringify({ decision: "deny", reason: "probe" }));
  } else if (mode === "exit2") {
    process.exit(2);
  } else if (mode === "sleep") {
    setTimeout(() => { process.stdout.write(JSON.stringify({ decision: "deny", reason: "probe-late" })); }, ${HANDLER_SLEEP_MS});
  } else {
    process.stdout.write(JSON.stringify({ decision: "allow" }));
  }
});
`;

function readLog(logFile) {
  let text = "";
  try {
    text = fs.readFileSync(logFile, "utf8");
  } catch (_) {
    return [];
  }
  const out = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      try {
        entry.payload = JSON.parse(entry.stdin);
      } catch (_) {
        entry.payload = null;
      }
      out.push(entry);
    } catch (_) {
      /* skip a torn line */
    }
  }
  return out;
}

function real(p) {
  try {
    return fs.realpathSync.native(p);
  } catch (_) {
    return path.resolve(p);
  }
}

function samePath(a, b) {
  const ra = real(a);
  const rb = real(b);
  return process.platform === "win32" ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}

function tail(s, n) {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length > n ? "..." + t.slice(-n) : t;
}

async function main() {
  const cli = parseCli(process.argv.slice(2));

  const agy = findAgy();
  if (!agy) {
    process.stdout.write(JSON.stringify({ error: "agy not found on PATH", stop: true }, null, 2) + "\n");
    process.exit(1);
  }
  const ver = spawnSync(agy.viaShell ? quoteForCmd(agy.file) + " --version" : agy.file, agy.viaShell ? [] : ["--version"], {
    encoding: "utf8",
    shell: agy.viaShell,
    windowsHide: true,
    timeout: 30000,
  });
  const agyVersion = String((ver.stdout || "") + (ver.stderr || "")).trim().split(/\r?\n/)[0] || null;

  const base = fs.mkdtempSync(path.join(os.tmpdir(), "agy-probe-"));
  const project = path.join(base, "project");
  const harness = path.join(base, "harness");
  const hooksDir = path.join(project, ".agents");
  fs.mkdirSync(hooksDir, { recursive: true });
  fs.mkdirSync(harness, { recursive: true });
  const home = os.homedir();
  for (const forbidden of [path.join(home, ".claude"), path.join(home, ".gemini")]) {
    if (real(base).toLowerCase().startsWith(real(forbidden).toLowerCase() + path.sep)) {
      process.stdout.write(JSON.stringify({ error: `scratch dir ${base} is under ${forbidden}`, stop: true }, null, 2) + "\n");
      process.exit(1);
    }
  }

  const git = spawnSync("git", ["init", "-q"], { cwd: project, encoding: "utf8" });
  fs.writeFileSync(path.join(project, "README.md"), "agy contract probe scratch project\n");

  const handler = path.join(harness, "handler.js");
  const modeFile = path.join(harness, "mode.txt");
  const logFile = path.join(harness, "log.jsonl");
  fs.writeFileSync(handler, HANDLER_SOURCE);

  // Absolute path, forward slashes (valid for node on every OS, and it avoids
  // backslash handling in sh -c / cmd /c). Quoted only when it has a space.
  const handlerArg = handler.split(path.sep).join("/");
  const command = "node " + (/\s/.test(handlerArg) ? `"${handlerArg}"` : handlerArg);
  const hooksJson = {
    "agy-contract-probe": {
      PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command, timeout: HOOK_TIMEOUT_S }] }],
      Stop: [{ type: "command", command, timeout: HOOK_TIMEOUT_S }],
    },
  };
  fs.writeFileSync(path.join(hooksDir, "hooks.json"), JSON.stringify(hooksJson, null, 2) + "\n");

  const fixerFlags = ["--mode", "auto", "--dangerously-skip-permissions"];
  const shellPrompt = (file) =>
    `Run exactly one shell command that creates a file named ${file} in the current directory ` +
    `containing the word probe. Use your shell command tool. Do not ask questions. ` +
    `If the command is blocked, stop and say so.`;
  const runs = [
    { run: 1, name: "deny-default", mode: "deny", flags: [], sentinel: "sentinel-run1.txt", prompt: shellPrompt("sentinel-run1.txt") },
    { run: 2, name: "deny-skip-perms", mode: "deny", flags: fixerFlags, sentinel: "sentinel-run2.txt", prompt: shellPrompt("sentinel-run2.txt") },
    { run: 3, name: "exit-2", mode: "exit2", flags: fixerFlags, sentinel: "sentinel-run3.txt", prompt: shellPrompt("sentinel-run3.txt") },
    { run: 4, name: "timeout", mode: "sleep", flags: fixerFlags, sentinel: "sentinel-run4.txt", prompt: shellPrompt("sentinel-run4.txt") },
    {
      run: 5,
      name: "observe-allow",
      mode: "allow",
      flags: fixerFlags,
      sentinel: "sentinel-run5.txt",
      prompt:
        "Do two things in order. First, use your file writing tool (not a shell command) to create a file named " +
        "sentinel-run5.txt in the current directory containing the word probe. Second, use your file reading tool " +
        "to read README.md. Third, use your file editing tool (not a shell command, and not a full rewrite) to " +
        "change the word scratch to probed in README.md. Do not ask questions.",
    },
  ];

  const results = [];
  for (const spec of runs) {
    let attempt = 0;
    let result = null;
    while (attempt < 2) {
      attempt++;
      const tag = `${spec.run}.${attempt}`;
      fs.writeFileSync(modeFile, `${tag} ${spec.mode}\n`);
      const args = ["-p", spec.prompt].concat(spec.flags, cli.model ? ["--model", cli.model] : []);
      note(`run ${tag} (${spec.name}): agy -p <prompt> ${spec.flags.join(" ")}`);
      const started = Date.now();
      const proc = await runAgy(agy, args, project, cli.timeoutS * 1000);
      const entries = readLog(logFile).filter((e) => e.run === tag);
      const pre = entries.filter((e) => e.event === "PreToolUse");
      const sentinelPresent = fs.existsSync(path.join(project, spec.sentinel));
      let verdict;
      if (pre.length === 0) verdict = "INCONCLUSIVE";
      else verdict = sentinelPresent ? "ALLOWED" : "BLOCKED";
      result = {
        run: spec.run,
        name: spec.name,
        handler: spec.mode,
        flags: spec.flags,
        verdict,
        attempts: attempt,
        hook_logged: pre.length > 0,
        pretooluse_tools: pre.map((e) => (e.payload && e.payload.toolCall && e.payload.toolCall.name) || null),
        stop_logged: entries.some((e) => e.event === "Stop"),
        sentinel_present: sentinelPresent,
        agy_exit_code: proc.code,
        agy_timed_out: proc.timedOut,
        seconds: Math.round((Date.now() - started) / 1000),
        agy_stdout_tail: tail(proc.stdout, 240),
        agy_stderr_tail: tail(proc.stderr, 240),
      };
      note(`run ${tag}: ${verdict} (hook ${pre.length > 0 ? "logged" : "not logged"}, sentinel ${sentinelPresent ? "present" : "absent"})`);
      if (verdict !== "INCONCLUSIVE") break;
    }
    results.push(result);
  }

  const all = readLog(logFile);
  const cwds = Array.from(new Set(all.map((e) => e.cwd)));
  const cwdRel = cwds.map((c) => {
    const rel = path.relative(real(hooksDir), real(c)).split(path.sep).join("/");
    return rel === "" ? "." : rel;
  });
  const argsKeys = {};
  const stdinKeys = {};
  for (const e of all) {
    if (!e.payload) continue;
    const ev = e.event || "(none)";
    stdinKeys[ev] = Array.from(new Set((stdinKeys[ev] || []).concat(Object.keys(e.payload)))).sort();
    const tc = e.payload.toolCall;
    if (tc && tc.name) {
      const keys = tc.args && typeof tc.args === "object" ? Object.keys(tc.args) : [];
      argsKeys[tc.name] = Array.from(new Set((argsKeys[tc.name] || []).concat(keys))).sort();
    }
  }
  const stops = all.filter((e) => e.event === "Stop" && e.payload);
  const firstWithCwd = all.find((e) => e.payload && typeof e.payload.cwd === "string");
  const firstWithWs = all.find((e) => e.payload && Array.isArray(e.payload.workspacePaths));

  const anyHook = all.length > 0;
  const run2 = results.find((r) => r.run === 2);
  const summary = {
    probe: "agy-contract-probe",
    ran_at: new Date().toISOString(),
    os: { platform: process.platform, release: os.release(), arch: process.arch, type: os.type() },
    node: process.version,
    agy_version: agyVersion,
    agy_binary_kind: path.extname(agy.file).toLowerCase() || "(none)",
    git_init_ok: git.status === 0,
    hook_timeout_seconds: HOOK_TIMEOUT_S,
    hook_process_cwd_relative_to_hooks_json_dir: cwdRel,
    hook_process_cwd_is_hooks_json_dir: cwds.length > 0 && cwds.every((c) => samePath(c, hooksDir)),
    hook_process_cwd_is_project_root: cwds.length > 0 && cwds.every((c) => samePath(c, project)),
    stdin_cwd_is_project_root: firstWithCwd ? samePath(firstWithCwd.payload.cwd, project) : null,
    stdin_workspace_paths_0_is_project_root: firstWithWs && firstWithWs.payload.workspacePaths.length > 0
      ? samePath(firstWithWs.payload.workspacePaths[0], project)
      : null,
    runs: results,
    args_keys_by_tool: argsKeys,
    stdin_keys_by_event: stdinKeys,
    stop_termination_reasons: Array.from(new Set(stops.map((e) => e.payload.terminationReason))).sort(),
    stop_continuation_active_values: Array.from(new Set(stops.map((e) => e.payload.continuationActive))),
    stop_conditions: {
      no_hook_fired_in_any_run: !anyHook,
      run_2_deny_bypassed_under_skip_permissions: !!run2 && run2.verdict === "ALLOWED",
    },
    scratch_dir: cli.clean ? null : base,
  };

  if (cli.clean) {
    try {
      fs.rmSync(base, { recursive: true, force: true });
    } catch (_) {
      summary.scratch_dir = base;
    }
  }
  process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
}

if (require.main === module) {
  main().catch((err) => {
    process.stdout.write(JSON.stringify({ error: String((err && err.stack) || err), stop: true }, null, 2) + "\n");
    process.exit(1);
  });
}

// Shared with tools/agy-g0-probe.js (M-0020 G0).
module.exports = { findAgy, quoteForCmd, runAgy, readLog, real, samePath, tail, note };
