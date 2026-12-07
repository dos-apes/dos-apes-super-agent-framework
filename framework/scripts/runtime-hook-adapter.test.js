"use strict";
//
// runtime-hook-adapter.test.js — the Antigravity hook adapter (M-0017 A2).
//
// Drives the real adapter as a hook would: `node <adapter> --runtime agy
// --mode <mode> [script] [--deadline-ms N]`, Antigravity-shaped JSON on
// stdin, from a cwd that is NOT the project root (the hooks.json directory,
// as measured by tools/agy-contract-probe.js). The real guard scripts run
// through the bash run-hook.js resolves.
//
// The properties under test:
//   - exit code is always 0, and stdout is exactly one JSON object;
//   - pre-guard fails closed: every way a guard can fail to say "allow"
//     comes out as {"decision":"deny"};
//   - the other modes never block.
//
// Run:  node framework/scripts/runtime-hook-adapter.test.js
//

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync, execFileSync } = require("child_process");

const { findBash } = require("./run-hook.js");
const BASH = findBash();
if (!BASH.path) {
  process.stderr.write(`runtime-hook-adapter: FAILED — no working POSIX bash (${BASH.reason}); no test was run\n`);
  process.exit(1);
}

let passed = 0;
let failed = 0;
const failures = [];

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

function git(cwd, args) {
  execFileSync("git", args, { cwd, stdio: "pipe" });
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// ── fixtures ─────────────────────────────────────────────────────────────────
// base/
//   proj/                     primary checkout, branch main
//   proj/.agents/             the hook process cwd
//   proj/scripts/             the adapter, its two requires, the real guards,
//                             and the test-only scripts below
//   proj/.worktrees/M-0001    linked worktree, branch feat/m-0001
//   plain/                    not a git repo
//   emptybin/                 an empty directory: PATH for the no-bash case

const base = fs.mkdtempSync(path.join(os.tmpdir(), "runtime-hook-adapter-"));
const proj = path.join(base, "proj");
const hookCwd = path.join(proj, ".agents");
const scripts = path.join(proj, "scripts");
const wt = path.join(proj, ".worktrees", "M-0001");
const plain = path.join(base, "plain");
const emptybin = path.join(base, "emptybin");

for (const d of [hookCwd, scripts, plain, emptybin]) fs.mkdirSync(d, { recursive: true });

const SHIPPED = [
  "runtime-hook-adapter.js",
  "runtimes.js",
  "run-hook.js",
  "guard-main-branch.sh",
  "guard-forbidden-commands.sh",
  "metrics-init.sh",
];
for (const name of SHIPPED) {
  const src = path.join(__dirname, name);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(scripts, name));
}
const ADAPTER = path.join(scripts, "runtime-hook-adapter.js");

function writeScript(name, body) {
  const file = path.join(scripts, name);
  fs.writeFileSync(file, body.replace(/\r\n/g, "\n"));
  try {
    fs.chmodSync(file, 0o755);
  } catch (_) {
    /* Windows */
  }
}

// Writes the stdin it was given and its cwd next to itself, then allows.
writeScript("dump.sh", '#!/bin/bash\ncat > "$(dirname "$0")/dump.json"\npwd > "$(dirname "$0")/dump.cwd"\nexit 0\n');
// Sleeps, then leaves a marker: the marker must never appear.
writeScript("sleepy.sh", '#!/bin/bash\nsleep 6\ntouch "$(dirname "$0")/sleepy.finished"\nexit 0\n');
// Talks on stdout and stderr, then fails.
writeScript("noisy.sh", "#!/bin/bash\necho NOISE-ON-STDOUT\necho NOISE-ON-STDERR >&2\nexit 3\n");
// A guard that fails with a code that is neither 0 nor 2, and says nothing.
writeScript("exit1.sh", "#!/bin/bash\nexit 1\n");
// A guard that blocks the way guard-main-branch.sh does: JSON on stderr.
writeScript("jsonblock.sh", '#!/bin/bash\necho \'{"block": true, "message": "no, because reasons"}\' >&2\nexit 2\n');

git(proj, ["init", "-q", "-b", "main"]);
git(proj, ["config", "user.email", "adapter@test.local"]);
git(proj, ["config", "user.name", "Adapter Test"]);
fs.writeFileSync(path.join(proj, "README.md"), "fixture\n");
fs.writeFileSync(path.join(proj, ".gitignore"), ".worktrees/\n.planning/\nscripts/dump.*\nscripts/sleepy.finished\n");
git(proj, ["add", "-A"]);
git(proj, ["commit", "-qm", "init"]);
git(proj, ["worktree", "add", "-q", wt, "-b", "feat/m-0001"]);

function envWith(pathValue) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^path$/i.test(k)) continue;
    if (k === "CLAUDE_CODE_GIT_BASH_PATH") continue;
    env[k] = v;
  }
  env.PATH = pathValue;
  return env;
}
const REAL_PATH = process.env.PATH || process.env.Path || "";

// adapter(args, payload, opts) → { status, stdout, stderr, json }
//   payload: an object (sent as JSON) or a string (sent as is).
function adapter(args, payload, { env, cwd = hookCwd } = {}) {
  const r = spawnSync(process.execPath, [ADAPTER, ...args], {
    cwd,
    env: env || envWith(REAL_PATH),
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    encoding: "utf8",
    timeout: 60000,
  });
  let json = null;
  try {
    json = JSON.parse(r.stdout);
  } catch (_) {
    /* asserted by one() */
  }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

// The contract every call must meet: exit 0, and stdout is exactly one JSON
// object — no banner, no child output, no second line.
function one(r) {
  assert.strictEqual(r.status, 0, `exit ${r.status}, stderr: ${r.stderr}`);
  assert.ok(r.json !== null && typeof r.json === "object" && !Array.isArray(r.json),
    `stdout is not one JSON object: ${JSON.stringify(r.stdout)}`);
  assert.strictEqual(r.stdout, JSON.stringify(r.json), "stdout carries something besides the JSON object");
  return r.json;
}

function pre(script, payload, opts) {
  return adapter(["--runtime", "agy", "--mode", "pre-guard", script, "--deadline-ms", "20000"], payload, opts);
}

function common(extra) {
  return {
    conversationId: "c-1",
    workspacePaths: [proj],
    hookEventName: "PreToolUse",
    cwd: proj,
    ...extra,
  };
}

function toolPayload(name, args, extra) {
  return common({ toolCall: { id: "call_1", name, args }, stepIdx: 1, ...extra });
}

function assertDeny(r, reasonPattern) {
  const j = one(r);
  assert.strictEqual(j.decision, "deny", `expected deny, got ${r.stdout}`);
  assert.ok(typeof j.reason === "string" && j.reason.length > 0, "deny carries no reason");
  if (reasonPattern) assert.ok(reasonPattern.test(j.reason), `reason ${JSON.stringify(j.reason)} !~ ${reasonPattern}`);
}

function assertAllow(r) {
  assert.deepStrictEqual(one(r), { decision: "allow" });
}

// ── pre-guard: the real guards ───────────────────────────────────────────────

process.stdout.write("\nruntime-hook-adapter — pre-guard, guard-main-branch.sh\n");

test("write_file on main is denied (exit 0, deny JSON)", () => {
  const r = pre("guard-main-branch.sh", toolPayload("write_file", { Path: path.join(proj, "src", "index.js"), Content: "x" }));
  assertDeny(r, /main branch/);
});

test("write_file into .worktrees/M-0001 is allowed while the primary checkout sits on main", () => {
  const r = pre("guard-main-branch.sh", toolPayload("write_file", { Path: path.join(wt, "src", "hello.js"), Content: "x" }));
  assertAllow(r);
});

test("the same two answers for edit_file (TargetFile) and write_to_file (file_path)", () => {
  assertDeny(pre("guard-main-branch.sh", toolPayload("edit_file", { TargetFile: path.join(proj, "a.js") })));
  assertAllow(pre("guard-main-branch.sh", toolPayload("edit_file", { TargetFile: path.join(wt, "a.js") })));
  assertDeny(pre("guard-main-branch.sh", toolPayload("write_to_file", { file_path: path.join(proj, "a.js") })));
  assertAllow(pre("guard-main-branch.sh", toolPayload("write_to_file", { file_path: path.join(wt, "a.js") })));
});

test("a call naming two different paths is allowed only when the guard allows both", () => {
  const onMain = path.join(proj, "src", "index.js");
  const inWt = path.join(wt, "src", "hello.js");
  // Whichever key the tool really reads, a main-branch target is blocked.
  assertDeny(pre("guard-main-branch.sh", toolPayload("write_file", { Path: inWt, TargetFile: onMain })), /main branch/);
  assertDeny(pre("guard-main-branch.sh", toolPayload("write_file", { Path: inWt, file_path: onMain })), /main branch/);
  assertDeny(pre("guard-main-branch.sh", toolPayload("edit_file", { Path: onMain, TargetFile: inWt })), /main branch/);
  assertDeny(pre("guard-main-branch.sh", toolPayload("some_new_writer", { TargetFile: inWt, file_path: onMain })), /main branch/);
  assertAllow(pre("guard-main-branch.sh", toolPayload("write_file", { Path: inWt, TargetFile: inWt, file_path: path.join(wt, "b.js") })));
});

test("a relative Path is resolved from the workspace root, not from the hook cwd", () => {
  assertDeny(pre("guard-main-branch.sh", toolPayload("write_file", { Path: "src/index.js" })));
  assertAllow(pre("guard-main-branch.sh", toolPayload("write_file", { Path: ".worktrees/M-0001/src/x.js" })));
});

process.stdout.write("\nruntime-hook-adapter — pre-guard, guard-forbidden-commands.sh\n");

test('"npm publish" is denied', () => {
  assertDeny(pre("guard-forbidden-commands.sh", toolPayload("run_command", { CommandLine: "npm publish" })), /forbidden command/);
});

test('"git push origin main --force" is denied', () => {
  assertDeny(pre("guard-forbidden-commands.sh", toolPayload("run_command", { CommandLine: "git push origin main --force" })), /forbidden command/);
});

test('"npm test" is allowed', () => {
  assertAllow(pre("guard-forbidden-commands.sh", toolPayload("run_command", { CommandLine: "npm test" })));
});

// ── pre-guard: translation and cwd ───────────────────────────────────────────

process.stdout.write("\nruntime-hook-adapter — translation\n");

function dumped() {
  return {
    stdin: JSON.parse(fs.readFileSync(path.join(scripts, "dump.json"), "utf8")),
    cwd: fs.readFileSync(path.join(scripts, "dump.cwd"), "utf8").trim(),
  };
}

test("run_command becomes { tool_name: Bash, tool_input: { command } }", () => {
  assertAllow(pre("dump.sh", toolPayload("run_command", { CommandLine: "echo hi", BypassSandbox: false })));
  assert.deepStrictEqual(dumped().stdin, { tool_name: "Bash", tool_input: { command: "echo hi" } });
});

test("run_command with no CommandLine becomes an empty command", () => {
  assertAllow(pre("dump.sh", toolPayload("run_command", {})));
  assert.deepStrictEqual(dumped().stdin, { tool_name: "Bash", tool_input: { command: "" } });
});

test("write_file, edit_file and write_to_file become Write with file_path", () => {
  for (const [name, args] of [
    ["write_file", { Path: "a/b.js", Content: "x" }],
    ["edit_file", { TargetFile: "a/b.js" }],
    ["write_to_file", { file_path: "a/b.js" }],
  ]) {
    assertAllow(pre("dump.sh", toolPayload(name, args)));
    assert.deepStrictEqual(dumped().stdin, { tool_name: "Write", tool_input: { file_path: "a/b.js" } }, name);
  }
});

test("lookup order is Path, TargetFile, file_path; a guard is shown every distinct value", () => {
  const { translate, guardPayloads } = require(ADAPTER);
  const agy = require(path.join(scripts, "runtimes.js")).RUNTIMES.agy;
  const call = { name: "write_file", args: { file_path: "c", TargetFile: "b", Path: "a" } };
  assert.strictEqual(translate(agy, call).tool_input.file_path, "a");
  assert.strictEqual(translate(agy, { name: "write_file", args: { file_path: "c", TargetFile: "b" } }).tool_input.file_path, "b");
  assert.deepStrictEqual(guardPayloads(agy, call).map((p) => p.tool_input.file_path), ["a", "b", "c"]);
  assert.deepStrictEqual(guardPayloads(agy, { name: "write_file", args: { Path: "a", TargetFile: "a" } }).length, 1);
  assert.deepStrictEqual(guardPayloads(agy, { name: "run_command", args: { CommandLine: "x", Path: "a", TargetFile: "b" } }),
    [{ tool_name: "Bash", tool_input: { command: "x" } }]);
  // The last value checked is the one the dump script saw last.
  assertAllow(pre("dump.sh", toolPayload("write_file", call.args)));
  assert.strictEqual(dumped().stdin.tool_input.file_path, "c");
});

test("a tool with no name in the table keeps its name and carries command and file_path", () => {
  assertAllow(pre("dump.sh", toolPayload("some_new_tool", { CommandLine: "ls", Path: "a.js", Other: 1 })));
  assert.deepStrictEqual(dumped().stdin, { tool_name: "some_new_tool", tool_input: { command: "ls", file_path: "a.js" } });
});

test("read_file and view_file become Read with file_path; no path becomes an empty one", () => {
  assertAllow(pre("dump.sh", toolPayload("read_file", { Path: "README.md" })));
  assert.deepStrictEqual(dumped().stdin, { tool_name: "Read", tool_input: { file_path: "README.md" } });
  assertAllow(pre("dump.sh", toolPayload("view_file", {})));
  assert.deepStrictEqual(dumped().stdin, { tool_name: "Read", tool_input: { file_path: "" } });
});

test("the guard runs with cwd = the workspace root (stdin.cwd), not the hook cwd", () => {
  assertAllow(pre("dump.sh", toolPayload("run_command", { CommandLine: "x" })));
  assert.strictEqual(path.basename(dumped().cwd), "proj");
});

test("workspace root falls back to workspacePaths[0], then to the adapter's parent directory", () => {
  const noCwd = toolPayload("run_command", { CommandLine: "x" });
  delete noCwd.cwd;
  noCwd.workspacePaths = [wt];
  assertAllow(pre("dump.sh", noCwd));
  assert.strictEqual(path.basename(dumped().cwd), "M-0001");

  const neither = toolPayload("run_command", { CommandLine: "x" });
  delete neither.cwd;
  delete neither.workspacePaths;
  assertAllow(pre("dump.sh", neither));
  assert.strictEqual(path.basename(dumped().cwd), "proj");
});

// ── pre-guard: fail closed ───────────────────────────────────────────────────

process.stdout.write("\nruntime-hook-adapter — pre-guard fails closed\n");

const NPM_TEST = toolPayload("run_command", { CommandLine: "npm test" });

test("no working bash: deny, exit 0", () => {
  assertDeny(pre("guard-forbidden-commands.sh", NPM_TEST, { env: envWith(emptybin) }), /bash/i);
});

test("missing script: deny, exit 0", () => {
  assertDeny(pre("no-such-guard.sh", NPM_TEST), /no-such-guard\.sh/);
});

test("no script argument: deny, exit 0", () => {
  assertDeny(adapter(["--runtime", "agy", "--mode", "pre-guard"], NPM_TEST), /script/);
});

test("malformed stdin: deny, exit 0", () => {
  assertDeny(pre("guard-forbidden-commands.sh", "this is not json"), /stdin/);
  assertDeny(pre("guard-forbidden-commands.sh", ""), /stdin/);
  assertDeny(pre("guard-forbidden-commands.sh", "[1,2]"), /stdin/);
});

test("stdin with no toolCall: deny, exit 0", () => {
  assertDeny(pre("guard-forbidden-commands.sh", common({})), /toolCall/);
});

test("unknown runtime: deny, exit 0", () => {
  assertDeny(adapter(["--runtime", "cursor", "--mode", "pre-guard", "guard-forbidden-commands.sh"], NPM_TEST), /runtime/);
  assertDeny(adapter(["--mode", "pre-guard", "guard-forbidden-commands.sh"], NPM_TEST), /runtime/);
});

test("unknown or missing mode: deny, exit 0", () => {
  assertDeny(adapter(["--runtime", "agy", "--mode", "pre-gaurd", "guard-forbidden-commands.sh"], NPM_TEST), /mode/);
  assertDeny(adapter(["--runtime", "agy"], NPM_TEST), /mode/);
});

test("a guard that exits 1 with nothing on stderr: deny, with the exit code as the reason", () => {
  assertDeny(pre("exit1.sh", NPM_TEST), /exit(ed)? 1/);
});

test("a guard's JSON block message becomes the reason", () => {
  const r = pre("jsonblock.sh", NPM_TEST);
  assertDeny(r);
  assert.strictEqual(r.json.reason, "no, because reasons");
});

test("a sleeping guard: deny at the deadline, exit 0, and the guard is killed", () => {
  const marker = path.join(scripts, "sleepy.finished");
  const started = Date.now();
  const r = adapter(["--runtime", "agy", "--mode", "pre-guard", "sleepy.sh", "--deadline-ms", "1500"], NPM_TEST);
  const elapsed = Date.now() - started;
  assertDeny(r, /deadline|1500/);
  assert.ok(elapsed < 5000, `the adapter took ${elapsed}ms; the guard sleeps 6000ms`);
  // Wait past the point where the guard would have finished on its own.
  sleepMs(Math.max(0, 7500 - (Date.now() - started)));
  assert.ok(!fs.existsSync(marker), "the guard ran to completion: it was not killed at the deadline");
});

test("--deadline-ms that is not a positive integer: deny in pre-guard", () => {
  assertDeny(adapter(["--runtime", "agy", "--mode", "pre-guard", "guard-forbidden-commands.sh", "--deadline-ms", "soon"], NPM_TEST), /deadline/);
});

// ── post-advisory ────────────────────────────────────────────────────────────

process.stdout.write("\nruntime-hook-adapter — post-advisory\n");

function post(script, payload, extraArgs = [], opts) {
  return adapter(["--runtime", "agy", "--mode", "post-advisory", script, ...extraArgs], payload, opts);
}
const POST = toolPayload("write_file", { Path: "a.js" }, { hookEventName: "PostToolUse" });

test("a noisy, failing script: stdout is exactly {}, the noise is on stderr", () => {
  const r = post("noisy.sh", POST);
  assert.deepStrictEqual(one(r), {});
  assert.strictEqual(r.stdout, "{}");
  assert.ok(/NOISE-ON-STDOUT/.test(r.stderr), "child stdout was not sent to stderr");
  assert.ok(/NOISE-ON-STDERR/.test(r.stderr), "child stderr was dropped");
});

test("missing script, no bash, malformed stdin, unknown runtime: always {}", () => {
  assert.deepStrictEqual(one(post("no-such.sh", POST)), {});
  assert.deepStrictEqual(one(post("noisy.sh", POST, [], { env: envWith(emptybin) })), {});
  assert.deepStrictEqual(one(post("noisy.sh", "not json")), {});
  assert.deepStrictEqual(one(adapter(["--runtime", "cursor", "--mode", "post-advisory", "noisy.sh"], POST)), {});
});

test("a sleeping script: {} at the deadline, script killed", () => {
  const marker = path.join(scripts, "sleepy.finished");
  const started = Date.now();
  const r = post("sleepy.sh", POST, ["--deadline-ms", "1500"]);
  assert.deepStrictEqual(one(r), {});
  assert.ok(Date.now() - started < 5000);
  sleepMs(Math.max(0, 7500 - (Date.now() - started)));
  assert.ok(!fs.existsSync(marker), "the script was not killed at the deadline");
});

test("the script gets the translated payload and the workspace root as cwd", () => {
  assert.deepStrictEqual(one(post("dump.sh", POST)), {});
  assert.deepStrictEqual(dumped().stdin, { tool_name: "Write", tool_input: { file_path: "a.js" } });
  assert.strictEqual(path.basename(dumped().cwd), "proj");
});

// ── session-start ────────────────────────────────────────────────────────────

process.stdout.write("\nruntime-hook-adapter — session-start\n");

test("in a git checkout: one injected system message naming the branch", () => {
  const r = adapter(["--runtime", "agy", "--mode", "session-start"], common({ hookEventName: "SessionStart" }));
  assert.deepStrictEqual(one(r), {
    injectSteps: [{ systemMessage: { systemMessage: "Dos Apes session started on branch main." } }],
  });
});

test("the mission worktree reports its own branch", () => {
  const r = adapter(["--runtime", "agy", "--mode", "session-start"],
    common({ hookEventName: "SessionStart", cwd: wt, workspacePaths: [wt] }));
  assert.strictEqual(one(r).injectSteps[0].systemMessage.systemMessage,
    "Dos Apes session started on branch feat/m-0001.");
});

test("metrics-init.sh ran in the workspace root (best effort)", () => {
  assert.ok(fs.existsSync(path.join(proj, ".planning", ".current-metrics.txt")));
});

test("outside a git checkout, on malformed stdin, with no bash: {} or the message, never an error", () => {
  assert.deepStrictEqual(one(adapter(["--runtime", "agy", "--mode", "session-start"],
    common({ hookEventName: "SessionStart", cwd: plain, workspacePaths: [plain] }))), {});
  // Malformed stdin: the workspace root falls back to the adapter's parent.
  const r = adapter(["--runtime", "agy", "--mode", "session-start"], "not json");
  one(r);
  assert.deepStrictEqual(one(adapter(["--runtime", "cursor", "--mode", "session-start"], common({}))), {});
});

// ── stop-review ──────────────────────────────────────────────────────────────

process.stdout.write("\nruntime-hook-adapter — stop-review\n");

const modified = path.join(proj, ".planning", ".modified-files.txt");
function stop(extra) {
  return adapter(["--runtime", "agy", "--mode", "stop-review"], common({
    hookEventName: "Stop",
    executionNum: 0,
    terminationReason: "NO_TOOL_CALL",
    continuationActive: false,
    fullyIdle: true,
    error: "",
    ...extra,
  }));
}
function listFiles(text) {
  fs.mkdirSync(path.dirname(modified), { recursive: true });
  fs.writeFileSync(modified, text);
}

test("no modified-files list: {}", () => {
  fs.rmSync(modified, { force: true });
  assert.deepStrictEqual(one(stop()), {});
});

test("an empty or whitespace-only list: {}", () => {
  listFiles("");
  assert.deepStrictEqual(one(stop()), {});
  listFiles("\n  \n");
  assert.deepStrictEqual(one(stop()), {});
});

test("continuationActive true: {} and the list is left alone", () => {
  listFiles("src/a.js\nsrc/b.js\n");
  assert.deepStrictEqual(one(stop({ continuationActive: true })), {});
  assert.strictEqual(fs.readFileSync(modified, "utf8"), "src/a.js\nsrc/b.js\n");
});

test("a terminationReason other than NO_TOOL_CALL: {} and the list is left alone", () => {
  for (const reason of ["ERROR", "USER_CANCELED", "MAX_INVOCATIONS", "", undefined]) {
    assert.deepStrictEqual(one(stop({ terminationReason: reason })), {}, String(reason));
  }
  assert.strictEqual(fs.readFileSync(modified, "utf8"), "src/a.js\nsrc/b.js\n");
});

test("listed files: continue, with the files and both review skill paths in the reason", () => {
  const j = one(stop());
  assert.strictEqual(j.decision, "continue");
  assert.ok(j.reason.startsWith("L0.5 auto-review: inspect the files listed below against the review skill " +
    "(.agents/skills/review/SKILL.md or .claude/skills/review.md), fix any issue with confidence >= 80, then finish:\n"),
    j.reason);
  assert.ok(j.reason.endsWith("src/a.js\nsrc/b.js"), j.reason);
});

test("the list is cleared, so the next stop passes", () => {
  assert.ok(!fs.existsSync(modified) || fs.readFileSync(modified, "utf8").trim() === "");
  assert.deepStrictEqual(one(stop()), {});
});

test("malformed stdin, unknown runtime: {}", () => {
  listFiles("src/a.js\n");
  assert.deepStrictEqual(one(adapter(["--runtime", "agy", "--mode", "stop-review"], "not json")), {});
  assert.deepStrictEqual(one(adapter(["--runtime", "cursor", "--mode", "stop-review"],
    common({ hookEventName: "Stop", terminationReason: "NO_TOOL_CALL", continuationActive: false }))), {});
  assert.strictEqual(fs.readFileSync(modified, "utf8"), "src/a.js\n");
});

// ── cleanup + summary ────────────────────────────────────────────────────────

try {
  fs.rmSync(base, { recursive: true, force: true });
} catch (_) {
  // Windows can hold handles briefly; a leaked tmpdir is not a failure.
}

process.stdout.write(`\nruntime-hook-adapter: ${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  for (const f of failures) {
    process.stdout.write(`\n✗ ${f.name}\n  ${f.err && f.err.message}\n`);
  }
  process.exit(1);
}
