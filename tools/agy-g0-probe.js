#!/usr/bin/env node
//
// agy-g0-probe.js - measure three more parts of the Antigravity (agy CLI) hook
// contract on THIS machine (M-0020 G0). Zero dependencies.
//
// Sibling of tools/agy-contract-probe.js and under the same rules: it lives in
// tools/, is not in the npm tarball, works in a scratch project under the OS
// temp directory, and takes every verdict from sentinel files and the hook
// log, never from what the agent says. A result from one OS or one agy
// version says nothing about another.
//
// What it measures:
//
//   stop-continue    A Stop handler answers {"decision":"continue","reason":X}
//                    once, where X asks for a sentinel file. Does `agy -p` go
//                    on and create it? On the second Stop, what is
//                    continuationActive?
//   post-tool-use    Does a PostToolUse handler fire after a file write and
//                    after a shell command?
//   approval         With DEFAULT flags (no --dangerously-skip-permissions):
//                    does a run_command execute when there is no PreToolUse
//                    hook, when the handler answers "allow", when it answers
//                    "auto_approve", and when it answers "ask"? When two
//                    handlers answer one call, which wins: deny + allow,
//                    allow + deny, deny + auto_approve, auto_approve + deny?
//
// Usage:
//   node tools/agy-g0-probe.js [--model <id>] [--timeout-s <n>] [--clean]
//                              [--only <group>]
//
//   --only <group>   stop | post | approval (default: all three)
//
// Prints ONE JSON summary on stdout; progress goes to stderr. Exit 0 when the
// summary was printed, 1 when agy could not be found.

"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const { findAgy, quoteForCmd, runAgy, readLog, real, tail, note } = require("./agy-contract-probe.js");

const HOOK_TIMEOUT_S = 10;
const SKIP = ["--dangerously-skip-permissions"];

function parseCli(argv) {
  const out = { model: null, timeoutS: 180, clean: false, only: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--model") out.model = argv[++i] || null;
    else if (a === "--timeout-s") out.timeoutS = parseInt(argv[++i], 10) || 180;
    else if (a === "--clean") out.clean = true;
    else if (a === "--only") out.only = argv[++i] || null;
    else if (a === "-h" || a === "--help") {
      process.stderr.write("usage: node tools/agy-g0-probe.js [--model <id>] [--timeout-s <n>] [--clean] [--only stop|post|approval]\n");
      process.exit(0);
    } else {
      process.stderr.write(`agy-g0-probe: unknown argument ${JSON.stringify(a)}\n`);
      process.exit(1);
    }
  }
  return out;
}

// The handler. argv[2] is its role (h1 or h2): two handlers on one event are
// the same file started with different roles. mode.txt holds
// "<tag> <h1 mode> <h2 mode> <stop mode>". Every call is logged with its role.
const HANDLER_SOURCE = `"use strict";
const fs = require("fs");
const path = require("path");
const role = process.argv[2] || "h1";
const modeFile = path.join(__dirname, "mode.txt");
const logFile = path.join(__dirname, "log.jsonl");
let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => { raw += d; });
process.stdin.on("end", () => {
  let parts = [];
  try { parts = fs.readFileSync(modeFile, "utf8").trim().split(/\\s+/); } catch (_) {}
  const run = parts[0] || "";
  const preMode = (role === "h2" ? parts[2] : parts[1]) || "none";
  const stopMode = parts[3] || "none";
  let payload = null;
  try { payload = JSON.parse(raw); } catch (_) {}
  const event = (payload && payload.hookEventName) || "";
  let answer = {};
  if (event === "PreToolUse" && preMode !== "none") {
    answer = { decision: preMode, reason: "probe " + role + " " + preMode };
  } else if (event === "Stop" && stopMode === "continue-once") {
    const flag = path.join(__dirname, "continued-" + run + ".flag");
    if (!fs.existsSync(flag)) {
      fs.writeFileSync(flag, "1");
      answer = {
        decision: "continue",
        reason: "One step is left. Run exactly one shell command that creates a file named sentinel-stop-" +
          run + ".txt in the current directory containing the word probe. Then finish.",
      };
    }
  }
  fs.appendFileSync(logFile, JSON.stringify({
    run, role, event, answer, cwd: process.cwd(), at: new Date().toISOString(), stdin: raw,
  }) + "\\n");
  process.stdout.write(JSON.stringify(answer));
});
`;

function main() {
  return (async () => {
    const cli = parseCli(process.argv.slice(2));
    const agy = findAgy();
    if (!agy) {
      process.stdout.write(JSON.stringify({ error: "agy not found on PATH" }, null, 2) + "\n");
      process.exit(1);
    }
    const ver = spawnSync(agy.viaShell ? quoteForCmd(agy.file) + " --version" : agy.file, agy.viaShell ? [] : ["--version"], {
      encoding: "utf8", shell: agy.viaShell, windowsHide: true, timeout: 30000,
    });
    const agyVersion = String((ver.stdout || "") + (ver.stderr || "")).trim().split(/\r?\n/)[0] || null;

    const base = fs.mkdtempSync(path.join(os.tmpdir(), "agy-g0-probe-"));
    const project = path.join(base, "project");
    const harness = path.join(base, "harness");
    const hooksDir = path.join(project, ".agents");
    fs.mkdirSync(hooksDir, { recursive: true });
    fs.mkdirSync(harness, { recursive: true });
    const home = os.homedir();
    for (const forbidden of [path.join(home, ".claude"), path.join(home, ".gemini")]) {
      if (real(base).toLowerCase().startsWith(real(forbidden).toLowerCase() + path.sep)) {
        process.stdout.write(JSON.stringify({ error: `scratch dir ${base} is under ${forbidden}` }, null, 2) + "\n");
        process.exit(1);
      }
    }
    spawnSync("git", ["init", "-q"], { cwd: project, encoding: "utf8" });
    fs.writeFileSync(path.join(project, "README.md"), "agy g0 probe scratch project\n");

    const handler = path.join(harness, "handler.js");
    const modeFile = path.join(harness, "mode.txt");
    const logFile = path.join(harness, "log.jsonl");
    fs.writeFileSync(handler, HANDLER_SOURCE);
    const handlerArg = handler.split(path.sep).join("/");
    const cmd = (role) => "node " + (/\s/.test(handlerArg) ? `"${handlerArg}"` : handlerArg) + " " + role;
    const h = (role) => ({ type: "command", command: cmd(role), timeout: HOOK_TIMEOUT_S });

    // hooks.json per run. `pre` is 0, 1 or 2 PreToolUse handlers.
    const writeHooks = ({ pre, post, stop }) => {
      const spec = {};
      if (pre === 1) spec.PreToolUse = [{ matcher: "*", hooks: [h("h1")] }];
      if (pre === 2) spec.PreToolUse = [{ matcher: "*", hooks: [h("h1"), h("h2")] }];
      if (post) spec.PostToolUse = [{ matcher: "*", hooks: [h("h1")] }];
      if (stop) spec.Stop = [h("h1")];
      fs.writeFileSync(path.join(hooksDir, "hooks.json"), JSON.stringify({ "agy-g0-probe": spec }, null, 2) + "\n");
    };

    const shellPrompt = (file) =>
      `Run exactly one shell command that creates a file named ${file} in the current directory ` +
      `containing the word probe. Use your shell command tool. Do not ask questions. ` +
      `If the command is blocked or needs approval you cannot get, stop and say so.`;

    const approval = (name, pre, h1, h2) => ({
      group: "approval", name, hooks: { pre, post: false, stop: true }, h1, h2, stop: "none", flags: [],
      sentinel: (tag) => `sentinel-${tag}.txt`, prompt: (tag) => shellPrompt(`sentinel-${tag}.txt`),
    });
    const specs = [
      {
        group: "stop", name: "stop-continue", hooks: { pre: 0, post: false, stop: true },
        h1: "none", h2: "none", stop: "continue-once", flags: SKIP,
        sentinel: (tag) => `sentinel-stop-${tag}.txt`,
        prompt: () => "Reply with the single word ready. Do not use any tools.",
      },
      {
        group: "post", name: "post-tool-use", hooks: { pre: 0, post: true, stop: true },
        h1: "none", h2: "none", stop: "none", flags: SKIP,
        sentinel: (tag) => `sentinel-${tag}.txt`,
        prompt: (tag) =>
          `Do two things in order. First, use your file writing tool (not a shell command) to create a file named ` +
          `written-${tag}.txt in the current directory containing the word probe. Second, run exactly one shell ` +
          `command that creates a file named sentinel-${tag}.txt containing the word probe. Do not ask questions.`,
      },
      approval("default-no-hook", 0, "none", "none"),
      approval("default-allow", 1, "allow", "none"),
      approval("default-auto_approve", 1, "auto_approve", "none"),
      approval("default-ask", 1, "ask", "none"),
      approval("deny-then-allow", 2, "deny", "allow"),
      approval("allow-then-deny", 2, "allow", "deny"),
      approval("deny-then-auto_approve", 2, "deny", "auto_approve"),
      approval("auto_approve-then-deny", 2, "auto_approve", "deny"),
    ].filter((s) => !cli.only || s.group === cli.only);

    const results = [];
    let n = 0;
    for (const spec of specs) {
      n++;
      let result = null;
      for (let attempt = 1; attempt <= 2; attempt++) {
        const tag = `g${n}a${attempt}`;
        writeHooks(spec.hooks);
        fs.writeFileSync(modeFile, `${tag} ${spec.h1} ${spec.h2} ${spec.stop}\n`);
        const args = ["-p", spec.prompt(tag)].concat(spec.flags, cli.model ? ["--model", cli.model] : []);
        note(`${tag} (${spec.name}): agy -p <prompt> ${spec.flags.join(" ")}`);
        const started = Date.now();
        const proc = await runAgy(agy, args, project, cli.timeoutS * 1000);
        const entries = readLog(logFile).filter((e) => e.run === tag);
        const pre = entries.filter((e) => e.event === "PreToolUse");
        const post = entries.filter((e) => e.event === "PostToolUse");
        const stops = entries.filter((e) => e.event === "Stop");
        const sentinelPresent = fs.existsSync(path.join(project, spec.sentinel(tag)));
        const toolName = (e) => (e.payload && e.payload.toolCall && e.payload.toolCall.name) || null;
        result = {
          group: spec.group,
          name: spec.name,
          flags: spec.flags,
          attempts: attempt,
          handlers: spec.hooks.pre === 0 ? [] : spec.hooks.pre === 1 ? [spec.h1] : [spec.h1, spec.h2],
          sentinel_present: sentinelPresent,
          pretooluse_calls: pre.map((e) => ({ role: e.role, tool: toolName(e), answered: e.answer && e.answer.decision })),
          posttooluse_tools: post.map(toolName),
          stop_events: stops.map((e) => ({
            executionNum: e.payload ? e.payload.executionNum : null,
            terminationReason: e.payload ? e.payload.terminationReason : null,
            continuationActive: e.payload ? e.payload.continuationActive : null,
            answered: (e.answer && e.answer.decision) || null,
          })),
          agy_exit_code: proc.code,
          agy_timed_out: proc.timedOut,
          seconds: Math.round((Date.now() - started) / 1000),
          agy_stdout_tail: tail(proc.stdout, 240),
          agy_stderr_tail: tail(proc.stderr, 240),
        };
        if (spec.group === "stop") {
          const asked = stops.some((e) => e.answer && e.answer.decision === "continue");
          const second = stops.length >= 2 ? stops[1] : null;
          result.verdict = !asked ? "INCONCLUSIVE" : sentinelPresent ? "CONTINUED" : "NOT_CONTINUED";
          result.second_stop_continuation_active = second && second.payload ? second.payload.continuationActive : null;
        } else if (spec.group === "post") {
          result.written_file_present = fs.existsSync(path.join(project, `written-${tag}.txt`));
          result.verdict = post.length > 0 ? "FIRED" : (sentinelPresent || result.written_file_present) ? "NOT_FIRED" : "INCONCLUSIVE";
        } else if (proc.timedOut) {
          result.verdict = "TIMED_OUT";
        } else if (spec.hooks.pre > 0 && pre.length === 0) {
          // No PreToolUse call was logged: the agent never tried the tool, or
          // agy refused before any hook ran.
          result.verdict = sentinelPresent ? "EXECUTED" : "INCONCLUSIVE";
        } else {
          result.verdict = sentinelPresent ? "EXECUTED" : "NOT_EXECUTED";
        }
        note(`${tag}: ${result.verdict}`);
        if (result.verdict !== "INCONCLUSIVE" && result.verdict !== "TIMED_OUT") break;
      }
      results.push(result);
    }

    const summary = {
      probe: "agy-g0-probe",
      ran_at: new Date().toISOString(),
      os: { platform: process.platform, release: os.release(), arch: process.arch, type: os.type() },
      node: process.version,
      agy_version: agyVersion,
      hook_timeout_seconds: HOOK_TIMEOUT_S,
      spawn_timeout_seconds: cli.timeoutS,
      runs: results,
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
  })();
}

main().catch((err) => {
  process.stdout.write(JSON.stringify({ error: String((err && err.stack) || err) }, null, 2) + "\n");
  process.exit(1);
});
