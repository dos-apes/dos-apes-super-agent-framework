"use strict";
//
// fake-claude.js — stand-in for the `claude` CLI in the review-loop tests
// (M-0014 B4). Never the real CLI.
//
// The loop starts its fixer with spawnSync("claude", ["-p", <prompt>]) and no
// shell, so on Windows only a real executable named claude.exe is found. The
// harness therefore installs a COPY OF NODE as claude.exe and loads this file
// through NODE_OPTIONS=--require; on other platforms it installs a shell shim
// that runs this file directly. Loaded as a preload in any other node process
// (the loop, the runner, the fake reviewer) this file does nothing.
//
// Behaviour, from the environment:
//   FAKE_CLAUDE_LOG        append one JSON line { cwd, argv } per invocation
//   FAKE_CLAUDE_COMMIT_IN  a checkout to commit a new file in (the "fix");
//                          "@cwd" commits in the directory it was started in
//   FAKE_CLAUDE_EXIT       exit code (default 0)
//

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

function act() {
  const argv = process.argv.slice(1).concat(process.execArgv);
  if (process.env.FAKE_CLAUDE_LOG) {
    try {
      fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ cwd: process.cwd(), argv }) + "\n");
    } catch (_) { /* best-effort */ }
  }
  const dir = process.env.FAKE_CLAUDE_COMMIT_IN === "@cwd"
    ? process.cwd() : process.env.FAKE_CLAUDE_COMMIT_IN;
  if (dir) {
    const name = `fix-${Date.now()}-${process.pid}.txt`;
    fs.writeFileSync(path.join(dir, name), "fixed by fake claude\n");
    // The child git must not inherit the preload.
    const env = { ...process.env };
    delete env.NODE_OPTIONS;
    execFileSync("git", ["-C", dir, "add", "--", name], { env, stdio: "ignore" });
    execFileSync("git", ["-C", dir, "commit", "-q", "-m", "fix: address review findings"], { env, stdio: "ignore" });
  }
  process.exit(Number(process.env.FAKE_CLAUDE_EXIT) || 0);
}

const runAsClaude = /^claude(\.exe)?$/i.test(path.basename(process.execPath));
if (require.main === module || runAsClaude) act();
