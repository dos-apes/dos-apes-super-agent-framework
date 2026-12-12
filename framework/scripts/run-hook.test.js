"use strict";
//
// run-hook.test.js — the hook runner (M-0015 Part A).
//
// The defect: the two PreToolUse guards were launched as
// `bash scripts/<guard>.sh`. When the `bash` first on PATH is not a working
// POSIX bash (on Windows: the WSL launcher with no usable distribution) the
// hook command exits 1, which Claude Code treats as a non-blocking error —
// the guarded tool call goes ahead. Only exit 2 blocks.
//
// Three groups:
//   - the resolver (candidate order, the `bash -c "echo ok"` probe);
//   - the runner (stdin, arguments, exit code, --blocking);
//   - the two guard hook lines read from framework/settings.json and run the
//     way a hook is run — through a shell, in a project that has scripts/ —
//     with a broken bash first on PATH, and with no working bash at all;
//   - the guard suites themselves with no working bash (A4).
//
// A "broken bash" here is a real executable named bash that exits 1 for
// everything. PATH for the no-bash cases holds that directory only, so the
// machine's real bash, git and WSL launcher are all out of reach.
//
// Run:  node framework/scripts/run-hook.test.js
//

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync, execFileSync } = require("child_process");

const WIN = process.platform === "win32";
const RUNNER = path.join(__dirname, "run-hook.js");
const SETTINGS = path.join(__dirname, "..", "settings.json");
const GUARDS = ["guard-main-branch.sh", "guard-forbidden-commands.sh"];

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

function group(name, fn) {
  process.stdout.write(`\n${name}\n`);
  fn();
}

// Loaded lazily so that, before the runner exists, each test fails on its
// own instead of the file dying on the first line.
function lib() {
  return require(RUNNER);
}

// ── fixtures ─────────────────────────────────────────────────────────────────
// base/
//   brokenbin/   bash that exits 1 for everything, plus a `node` shim
//   emptybin/    the `node` shim only: no bash of any kind
//   proj/        git repository on main with scripts/ (runner, guards, helpers)
//   plain/       not a git repository

const base = fs.mkdtempSync(path.join(os.tmpdir(), "run-hook-"));
const brokenbin = path.join(base, "brokenbin");
const emptybin = path.join(base, "emptybin");
const proj = path.join(base, "proj");
const plain = path.join(base, "plain");
for (const d of [brokenbin, emptybin, path.join(proj, "scripts"), plain]) {
  fs.mkdirSync(d, { recursive: true });
}

function linkOrCopy(src, dest) {
  try {
    fs.linkSync(src, dest);
  } catch (_) {
    fs.copyFileSync(src, dest);
  }
}

// `node` must resolve from PATH for the settings.json lines (they start with
// `node`), without putting node's own directory — which on some machines
// also holds a bash — on PATH.
function nodeShim(dir) {
  if (WIN) {
    fs.writeFileSync(path.join(dir, "node.cmd"), `@"${process.execPath}" %*\r\n`);
  } else {
    fs.symlinkSync(process.execPath, path.join(dir, "node"));
  }
}
nodeShim(brokenbin);
nodeShim(emptybin);

const BROKEN_BASH = path.join(brokenbin, WIN ? "bash.exe" : "bash");
if (WIN) {
  // node under the name bash.exe: `bash -c "echo ok"` and `bash <script.sh>`
  // both exit 1, as the WSL launcher does when it has no distribution.
  linkOrCopy(process.execPath, BROKEN_BASH);
} else {
  fs.writeFileSync(BROKEN_BASH, "#!/bin/sh\necho 'broken bash' >&2\nexit 1\n");
  fs.chmodSync(BROKEN_BASH, 0o755);
}

for (const f of GUARDS) {
  fs.copyFileSync(path.join(__dirname, f), path.join(proj, "scripts", f));
}
if (fs.existsSync(RUNNER)) fs.copyFileSync(RUNNER, path.join(proj, "scripts", "run-hook.js"));
// Helper scripts are written with LF endings whatever the checkout uses.
fs.writeFileSync(
  path.join(proj, "scripts", "echo-back.sh"),
  '#!/bin/bash\nIN=$(cat)\necho "stdin=$IN"\necho "args=$*"\nexit 7\n',
);
fs.writeFileSync(path.join(proj, "scripts", "exit-zero.sh"), "#!/bin/bash\nexit 0\n");
fs.writeFileSync(path.join(proj, "scripts", "exit-one.sh"), "#!/bin/bash\nexit 1\n");
fs.writeFileSync(path.join(proj, "scripts", "exit-two.sh"), "#!/bin/bash\necho 'own block message' >&2\nexit 2\n");
fs.writeFileSync(path.join(proj, "scripts", "kill-self.sh"), "#!/bin/bash\nkill -9 $$\nexit 0\n");

execFileSync("git", ["init", "-q", "-b", "main"], { cwd: proj, stdio: "pipe" });
execFileSync("git", ["config", "user.email", "run-hook@test.local"], { cwd: proj, stdio: "pipe" });
execFileSync("git", ["config", "user.name", "Run Hook Test"], { cwd: proj, stdio: "pipe" });
fs.writeFileSync(path.join(proj, "README.md"), "fixture\n");
execFileSync("git", ["add", "README.md"], { cwd: proj, stdio: "pipe" });
execFileSync("git", ["commit", "-qm", "init"], { cwd: proj, stdio: "pipe" });

// envWith(pathValue) → the current environment with PATH replaced and the
// Git Bash override removed. On Windows the variable is usually spelled
// "Path"; every spelling is dropped so exactly one remains.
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
const BROKEN_FIRST = envWith(brokenbin + path.delimiter + REAL_PATH);
const BROKEN_ONLY = envWith(brokenbin);
const NO_BASH = envWith(emptybin);

// The runner started directly (no shell), from the fixture project.
function runner(args, { env, input = "" } = {}) {
  return spawnSync(process.execPath, [path.join(proj, "scripts", "run-hook.js"), ...args], {
    cwd: proj,
    env: env || envWith(REAL_PATH),
    input,
    encoding: "utf8",
  });
}

// A hook command line run the way a hook is: as one string, through a shell,
// from the project root, with the hook JSON on stdin.
function runHookLine(command, env, input) {
  return spawnSync(command, {
    cwd: proj,
    env,
    input,
    shell: true,
    encoding: "utf8",
  });
}

function guardLines() {
  const settings = JSON.parse(fs.readFileSync(SETTINGS, "utf8"));
  const out = {};
  for (const grp of settings.hooks.PreToolUse) {
    for (const h of grp.hooks) {
      for (const g of GUARDS) {
        if (typeof h.command === "string" && h.command.includes(g)) out[g] = h.command;
      }
    }
  }
  return out;
}

function allHookCommands() {
  const settings = JSON.parse(fs.readFileSync(SETTINGS, "utf8"));
  const out = [];
  for (const groups of Object.values(settings.hooks)) {
    for (const grp of groups) {
      for (const h of grp.hooks) if (h.type === "command") out.push(h.command);
    }
  }
  return out;
}

const WRITE_ON_MAIN = JSON.stringify({
  tool_name: "Write",
  tool_input: { file_path: path.join(proj, "src", "index.ts"), content: "x" },
});
const WRITE_OUTSIDE = JSON.stringify({
  tool_name: "Write",
  tool_input: { file_path: path.join(plain, "notes.txt"), content: "x" },
});
const BASH_FORBIDDEN = JSON.stringify({ tool_name: "Bash", tool_input: { command: "npm publish" } });
const BASH_BENIGN = JSON.stringify({ tool_name: "Bash", tool_input: { command: "npm test" } });

const BLOCKED_INPUT = { "guard-main-branch.sh": WRITE_ON_MAIN, "guard-forbidden-commands.sh": BASH_FORBIDDEN };
const ALLOWED_INPUT = { "guard-main-branch.sh": WRITE_OUTSIDE, "guard-forbidden-commands.sh": BASH_BENIGN };

function oneLine(text) {
  return text.replace(/\r?\n$/, "").split(/\r?\n/).length === 1 && text.trim().length > 0;
}

// ── A2: the resolver ─────────────────────────────────────────────────────────

group("A2 — resolver: a candidate counts only if it runs `bash -c \"echo ok\"`", () => {
  test("the fixture's broken bash really is broken (exit 1 on the probe)", () => {
    const r = spawnSync(BROKEN_BASH, ["-c", "echo ok"], { encoding: "utf8" });
    assert.strictEqual(r.error, undefined);
    assert.notStrictEqual(r.status, 0);
  });

  test("findBash() on this machine returns a bash that passes the probe", () => {
    const found = lib().findBash();
    assert.ok(found.path, `no bash found: ${found.reason}`);
    const r = spawnSync(found.path, ["-c", "echo ok"], { encoding: "utf8" });
    assert.strictEqual(r.status, 0);
    assert.strictEqual(r.stdout.trim(), "ok");
  });

  test("a broken bash is skipped, and reported in `tried`", () => {
    const found = lib().findBash({ env: BROKEN_ONLY });
    assert.strictEqual(found.path, null);
    assert.strictEqual(found.tried.length, 1);
    assert.strictEqual(path.resolve(found.tried[0].path).toLowerCase(), path.resolve(BROKEN_BASH).toLowerCase());
    assert.ok(found.tried[0].why, "each rejected candidate says why");
    assert.ok(typeof found.reason === "string" && found.reason.length > 0);
    assert.ok(!/[\r\n]/.test(found.reason), "the reason is one line");
  });

  test("no bash of any kind on PATH: path is null, nothing tried", () => {
    const found = lib().findBash({ env: NO_BASH });
    assert.strictEqual(found.path, null);
    assert.deepStrictEqual(found.tried, []);
  });

  test("a broken bash first on PATH does not win over a working one later", () => {
    const found = lib().findBash({ env: BROKEN_FIRST });
    assert.ok(found.path, `no bash found: ${found.reason}`);
    assert.notStrictEqual(path.resolve(found.path).toLowerCase(), path.resolve(BROKEN_BASH).toLowerCase());
  });

  test("an empty or missing PATH does not throw", () => {
    assert.strictEqual(lib().findBash({ env: {} }).path, null);
    assert.strictEqual(lib().findBash({ env: { PATH: "" } }).path, null);
  });

  if (WIN) {
    test("Windows: with git on PATH, the bash chosen is Git for Windows' own", () => {
      const found = lib().findBash({ env: envWith(REAL_PATH) });
      assert.ok(found.path, `no bash found: ${found.reason}`);
      assert.strictEqual(found.source, "git-for-windows", `chosen: ${found.path}`);
    });

    test("Windows: the System32 WSL launcher is never preferred over Git's bash", () => {
      const sys32 = path.join(process.env.SystemRoot || "C:\\Windows", "System32");
      const found = lib().findBash({ env: envWith(sys32 + path.delimiter + REAL_PATH) });
      assert.ok(found.path);
      assert.ok(!path.resolve(found.path).toLowerCase().startsWith(sys32.toLowerCase()), `chosen: ${found.path}`);
    });
  }
});

group("A2 — candidate order on Windows (layout only, nothing is run)", () => {
  // A made-up Git for Windows tree plus an unrelated directory with a bash.
  const layout = path.join(base, "layout");
  const gitRoot = path.join(layout, "Git");
  const other = path.join(layout, "other");
  for (const f of [
    path.join(gitRoot, "cmd", "git.exe"),
    path.join(gitRoot, "clangarm64", "bin", "git.exe"),
    path.join(gitRoot, "bin", "bash.exe"),
    path.join(gitRoot, "usr", "bin", "bash.exe"),
    path.join(other, "bash.exe"),
  ]) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, "");
  }
  const paths = (list) => list.map((c) => c.path);

  test("Git's bash (bin, then usr/bin) comes before an earlier PATH entry", () => {
    const env = { PATH: [other, path.join(gitRoot, "cmd")].join(";") };
    const list = lib().bashCandidates({ env, platform: "win32" });
    assert.deepStrictEqual(paths(list), [
      path.join(gitRoot, "bin", "bash.exe"),
      path.join(gitRoot, "usr", "bin", "bash.exe"),
      path.join(other, "bash.exe"),
    ]);
    assert.deepStrictEqual(list.map((c) => c.source), ["git-for-windows", "git-for-windows", "path"]);
  });

  test("git found two levels down (clangarm64/bin/git.exe) still gives the Git root", () => {
    const env = { PATH: path.join(gitRoot, "clangarm64", "bin") };
    const list = lib().bashCandidates({ env, platform: "win32" });
    assert.deepStrictEqual(paths(list), [
      path.join(gitRoot, "bin", "bash.exe"),
      path.join(gitRoot, "usr", "bin", "bash.exe"),
    ]);
  });

  test("a PATH entry that is Git's own usr/bin is listed once, as Git's", () => {
    const env = { PATH: [path.join(gitRoot, "usr", "bin"), path.join(gitRoot, "cmd")].join(";") };
    const list = lib().bashCandidates({ env, platform: "win32" });
    assert.deepStrictEqual(paths(list), [
      path.join(gitRoot, "bin", "bash.exe"),
      path.join(gitRoot, "usr", "bin", "bash.exe"),
    ]);
  });

  test("the variable spelled `Path` is read", () => {
    const list = lib().bashCandidates({ env: { Path: other }, platform: "win32" });
    assert.deepStrictEqual(paths(list), [path.join(other, "bash.exe")]);
  });

  test("CLAUDE_CODE_GIT_BASH_PATH, when it names a file, is tried first", () => {
    const env = {
      PATH: path.join(gitRoot, "cmd"),
      CLAUDE_CODE_GIT_BASH_PATH: path.join(other, "bash.exe"),
    };
    const list = lib().bashCandidates({ env, platform: "win32" });
    assert.strictEqual(list[0].path, path.join(other, "bash.exe"));
    assert.strictEqual(list[0].source, "CLAUDE_CODE_GIT_BASH_PATH");
    assert.strictEqual(list[1].path, path.join(gitRoot, "bin", "bash.exe"));
  });

  test("without git on PATH there is no Git candidate; PATH order is kept", () => {
    const env = { PATH: [other, path.join(layout, "nowhere")].join(";") };
    const list = lib().bashCandidates({ env, platform: "win32" });
    assert.deepStrictEqual(paths(list), [path.join(other, "bash.exe")]);
  });

  // Needs a ":"-separated PATH, which Windows paths (C:\...) cannot be in.
  if (!WIN) test("off Windows the candidates are PATH entries named bash, in PATH order", () => {
    const a = path.join(layout, "a");
    const b = path.join(layout, "b");
    for (const d of [a, b]) {
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, "bash"), "#!/bin/sh\n");
      fs.chmodSync(path.join(d, "bash"), 0o755);
    }
    const list = lib().bashCandidates({ env: { PATH: [b, a, b].join(":") }, platform: "linux" });
    assert.deepStrictEqual(paths(list), [path.join(b, "bash"), path.join(a, "bash")]);
  });
});

// ── A2: the runner ───────────────────────────────────────────────────────────

group("A2 — runner: stdin through, arguments through, exit code back", () => {
  test("runs the script with stdin and arguments and returns its exit code", () => {
    const r = runner(["scripts/echo-back.sh", "one", "two words"], { input: '{"k":"v"}' });
    assert.strictEqual(r.status, 7, `stderr: ${r.stderr}`);
    assert.ok(r.stdout.includes('stdin={"k":"v"}'), r.stdout);
    assert.ok(r.stdout.includes("args=one two words"), r.stdout);
  });

  // --blocking: 0 only when the script exits 0; everything else is 2.
  const blockedLine = (r, script) => {
    assert.strictEqual(r.status, 2, `status ${r.status}, stderr: ${r.stderr}`);
    const mine = r.stderr.split(/\r?\n/).filter((l) => l.startsWith("run-hook: "));
    assert.strictEqual(mine.length, 1, `expected one run-hook line: ${JSON.stringify(r.stderr)}`);
    assert.ok(mine[0].includes(script), `does not name the script: ${mine[0]}`);
    assert.ok(/blocked/.test(mine[0]), mine[0]);
  };

  test("--blocking: a script that exits 0 still passes, silently", () => {
    const r = runner(["--blocking", "scripts/exit-zero.sh"]);
    assert.strictEqual(r.status, 0, `stderr: ${r.stderr}`);
    assert.strictEqual(r.stderr, "");
  });

  test("--blocking: a missing script blocks (exit 2, one line)", () => {
    blockedLine(runner(["--blocking", "scripts/not-there.sh"]), "scripts/not-there.sh");
  });

  test("--blocking: a script that exits 1 blocks (exit 2, one line)", () => {
    const r = runner(["--blocking", "scripts/exit-one.sh"]);
    blockedLine(r, "scripts/exit-one.sh");
    assert.ok(oneLine(r.stderr), `not one line: ${JSON.stringify(r.stderr)}`);
  });

  test("--blocking: a script killed by a signal blocks (exit 2, one line)", () => {
    blockedLine(runner(["--blocking", "scripts/kill-self.sh"]), "scripts/kill-self.sh");
  });

  test("--blocking: any other non-zero code blocks (7 becomes 2)", () => {
    blockedLine(runner(["--blocking", "scripts/echo-back.sh"]), "scripts/echo-back.sh");
  });

  test("--blocking: a script's own exit 2 is passed on with only its own message", () => {
    const r = runner(["--blocking", "scripts/exit-two.sh"]);
    assert.strictEqual(r.status, 2);
    assert.strictEqual(r.stderr.replace(/\r?\n$/, ""), "own block message");
  });

  test("without --blocking the script's exit code is returned unchanged", () => {
    assert.strictEqual(runner(["scripts/exit-one.sh"]).status, 1);
    assert.strictEqual(runner(["scripts/not-there.sh"]).status, 127);
  });

  test("a broken bash first on PATH: the script still runs", () => {
    const r = runner(["scripts/echo-back.sh"], { env: BROKEN_FIRST, input: "x" });
    assert.strictEqual(r.status, 7, `stderr: ${r.stderr}`);
    assert.ok(r.stdout.includes("stdin=x"));
  });

  test("--blocking, only a broken bash: exit 2, one line on stderr, nothing on stdout", () => {
    const r = runner(["--blocking", "scripts/exit-zero.sh"], { env: BROKEN_ONLY });
    assert.strictEqual(r.status, 2, `stderr: ${r.stderr}`);
    assert.strictEqual(r.stdout, "");
    assert.ok(oneLine(r.stderr), `not one line: ${JSON.stringify(r.stderr)}`);
    assert.ok(/no working POSIX bash/.test(r.stderr), r.stderr);
    assert.ok(r.stderr.includes("scripts/exit-zero.sh"), "names the script it could not run");
  });

  test("--blocking, no bash at all: exit 2, one line on stderr", () => {
    const r = runner(["--blocking", "scripts/exit-zero.sh"], { env: NO_BASH });
    assert.strictEqual(r.status, 2, `stderr: ${r.stderr}`);
    assert.ok(oneLine(r.stderr), `not one line: ${JSON.stringify(r.stderr)}`);
  });

  test("without --blocking, no working bash: exit 1, one line on stderr", () => {
    const r = runner(["scripts/exit-zero.sh"], { env: BROKEN_ONLY });
    assert.strictEqual(r.status, 1, `stderr: ${r.stderr}`);
    assert.ok(oneLine(r.stderr), `not one line: ${JSON.stringify(r.stderr)}`);
  });

  test("--blocking with no script named: exit 2, one line on stderr", () => {
    const r = runner(["--blocking"]);
    assert.strictEqual(r.status, 2);
    assert.ok(oneLine(r.stderr), `not one line: ${JSON.stringify(r.stderr)}`);
  });

  test("no script named, no --blocking: exit 1", () => {
    assert.strictEqual(runner([]).status, 1);
  });

  test("zero dependencies: only Node built-ins are required", () => {
    const src = fs.readFileSync(RUNNER, "utf8");
    const required = [...src.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]);
    assert.ok(required.length > 0);
    for (const name of required) {
      assert.ok(["fs", "path", "child_process"].includes(name), `unexpected require: ${name}`);
    }
  });
});

// ── A1 / A3: the settings.json lines, run as hooks ───────────────────────────

group("A3 — settings.json launches the two guards through the runner", () => {
  test("both guard lines are `node scripts/run-hook.js --blocking scripts/<guard>.sh`", () => {
    const lines = guardLines();
    for (const g of GUARDS) {
      assert.strictEqual(lines[g], `node scripts/run-hook.js --blocking scripts/${g}`);
    }
  });

  test("the guard lines carry no `|| true` and no stderr redirect", () => {
    for (const line of Object.values(guardLines())) {
      assert.ok(!/\|\|/.test(line) && !/2>/.test(line), line);
    }
  });

  test("every other hook command is unchanged", () => {
    const others = allHookCommands().filter((c) => !GUARDS.some((g) => c.includes(g)));
    assert.deepStrictEqual(others, [
      "echo '🦍 Dos Apes session started. Branch: '$(git branch --show-current)'. Tasks:' && cat .planning/ROADMAP.md 2>/dev/null | head -5 || echo 'No roadmap yet'",
      "bash scripts/metrics-init.sh 2>/dev/null || true",
      // M-0019 A5: a third blocking guard, launched the same way as the two above.
      "node scripts/run-hook.js --blocking scripts/guard-evidence-files.sh",
      "bash scripts/hook-format-and-stage.sh 2>/dev/null || true",
      "bash scripts/hook-typecheck.sh 2>/dev/null || true",
      "bash scripts/check-structure.sh 2>/dev/null || true",
      "bash scripts/hook-test-related.sh 2>/dev/null || true",
      "bash scripts/track-modified-files.sh 2>/dev/null || true",
      "bash scripts/metrics-update.sh 2>/dev/null || true",
      // M-0020 C4: the delivery Stop gate. It always exits 0 and holds a stop
      // back only through its JSON answer, so it needs no launcher.
      "node scripts/stop-delivery-gate.js",
    ]);
  });
});

group("A1 — the guard lines as settings.json has them, broken bash first on PATH", () => {
  for (const g of GUARDS) {
    test(`${g}: a call it must block exits 2 (was 1: fail open)`, () => {
      const r = runHookLine(guardLines()[g], BROKEN_FIRST, BLOCKED_INPUT[g]);
      assert.strictEqual(r.status, 2, `exit ${r.status}; stderr: ${r.stderr}`);
    });
    test(`${g}: a call it must allow exits 0`, () => {
      const r = runHookLine(guardLines()[g], BROKEN_FIRST, ALLOWED_INPUT[g]);
      assert.strictEqual(r.status, 0, `exit ${r.status}; stderr: ${r.stderr}`);
    });
  }
  test("guard-forbidden-commands.sh: the block message is the guard's own", () => {
    const g = "guard-forbidden-commands.sh";
    const r = runHookLine(guardLines()[g], BROKEN_FIRST, BLOCKED_INPUT[g]);
    assert.ok(/^dos-apes guard: blocked/.test(r.stderr), r.stderr);
  });
});

group("A1 — the guard lines as settings.json has them, no working bash", () => {
  for (const g of GUARDS) {
    test(`${g}: only a broken bash → exit 2, one line on stderr`, () => {
      const r = runHookLine(guardLines()[g], BROKEN_ONLY, BLOCKED_INPUT[g]);
      assert.strictEqual(r.status, 2, `exit ${r.status}; stderr: ${r.stderr}`);
      assert.ok(oneLine(r.stderr), `not one line: ${JSON.stringify(r.stderr)}`);
    });
    test(`${g}: a call the guard would allow is blocked too (nothing can be checked)`, () => {
      const r = runHookLine(guardLines()[g], BROKEN_ONLY, ALLOWED_INPUT[g]);
      assert.strictEqual(r.status, 2, `exit ${r.status}; stderr: ${r.stderr}`);
    });
    test(`${g}: no bash at all → exit 2`, () => {
      const r = runHookLine(guardLines()[g], NO_BASH, BLOCKED_INPUT[g]);
      assert.strictEqual(r.status, 2, `exit ${r.status}; stderr: ${r.stderr}`);
    });
  }
});

// ── A4: the guard suites with no working bash ────────────────────────────────

group("A4 — guard suites with no working bash: fail once, one line, never skip", () => {
  for (const suite of ["guard-main-branch.test.js", "guard-forbidden-commands.test.js"]) {
    test(`${suite}: exit 1, a single line, no per-test output, not "skipped"`, () => {
      const r = spawnSync(process.execPath, [path.join(__dirname, suite)], {
        env: BROKEN_ONLY,
        encoding: "utf8",
      });
      assert.strictEqual(r.status, 1, `exit ${r.status}`);
      const out = (r.stdout + r.stderr).trim();
      assert.strictEqual(out.split(/\r?\n/).length, 1, `more than one line:\n${out}`);
      assert.ok(/no working POSIX bash/.test(out), out);
      assert.ok(!/skipped/i.test(out), out);
      assert.ok(!/[✓✗]/.test(out), out);
    });
    test(`${suite}: with a broken bash first and a working one later, it runs and passes`, () => {
      const r = spawnSync(process.execPath, [path.join(__dirname, suite)], {
        env: BROKEN_FIRST,
        encoding: "utf8",
      });
      assert.strictEqual(r.status, 0, `exit ${r.status}\n${r.stdout.slice(-2000)}\n${r.stderr}`);
      assert.ok(/ 0 failed/.test(r.stdout));
      assert.ok(!/skipped/i.test(r.stdout));
    });
  }

  test("neither suite has a skip path left", () => {
    for (const suite of ["guard-main-branch.test.js", "guard-forbidden-commands.test.js"]) {
      const src = fs.readFileSync(path.join(__dirname, suite), "utf8");
      assert.ok(!/tests skipped/.test(src), `${suite} can still skip`);
      assert.ok(/require\(["']\.\/run-hook(\.js)?["']\)/.test(src), `${suite} does not use the runner's resolver`);
    }
  });
});

// ── cleanup + summary ────────────────────────────────────────────────────────

try {
  fs.rmSync(base, { recursive: true, force: true });
} catch (_) {
  // Windows can hold handles briefly; a leaked tmpdir is not a failure.
}

process.stdout.write(`\nrun-hook: ${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  for (const f of failures) {
    process.stdout.write(`\n✗ ${f.name}\n  ${f.err && f.err.message}\n`);
  }
  process.exit(1);
}
