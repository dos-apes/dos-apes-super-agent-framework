"use strict";
//
// fake-agy.js — stand-in for the `agy` CLI in the review-loop tests
// (M-0017 B3). Never the real CLI.
//
// Unlike fake-claude.js this cannot be a copy of node named agy.exe: the
// fixer argv carries --mode and --dangerously-skip-permissions, which node
// itself rejects as unknown options before any preload runs. The harness
// installs a shim instead (agy.cmd on Windows, a shell script elsewhere)
// that runs this file with the fixer's arguments.
//
// Behaviour, from the environment:
//   FAKE_AGY_LOG        append one JSON line { cwd, argv } per invocation
//   FAKE_AGY_COMMIT_IN  a checkout to commit a new file in (the "fix");
//                       "@cwd" commits in the directory it was started in
//   FAKE_AGY_EXIT       exit code (default 0)
//

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const argv = process.argv.slice(2);
if (process.env.FAKE_AGY_LOG) {
  try {
    fs.appendFileSync(process.env.FAKE_AGY_LOG, JSON.stringify({ cwd: process.cwd(), argv }) + "\n");
  } catch (_) { /* best-effort */ }
}
const dir = process.env.FAKE_AGY_COMMIT_IN === "@cwd" ? process.cwd() : process.env.FAKE_AGY_COMMIT_IN;
if (dir) {
  const name = `fix-${Date.now()}-${process.pid}.txt`;
  fs.writeFileSync(path.join(dir, name), "fixed by fake agy\n");
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  execFileSync("git", ["-C", dir, "add", "--", name], { env, stdio: "ignore" });
  execFileSync("git", ["-C", dir, "commit", "-q", "-m", "fix: address review findings"], { env, stdio: "ignore" });
}
process.exit(Number(process.env.FAKE_AGY_EXIT) || 0);
