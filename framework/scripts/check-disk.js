#!/usr/bin/env node
//
// check-disk.js — is there enough free disk space to start a mission? (M-0021 A1)
//
//   node scripts/check-disk.js [--json]
//
// Reports the free space on the volume that holds the project (the main
// checkout, also when run from a mission worktree) against `min_free_gb` in
// .dos-apes/project-config.json (default 5). Reads only; changes nothing.
//
// When there is not enough it prints the free space, the required space and
// the size on disk of every mission worktree under .worktrees/, so the
// reader can see what to remove. --json prints one JSON object instead:
//
//   { "result": "low", "path": "<project>", "free_bytes": 3221225472,
//     "required_bytes": 5368709120, "min_free_gb": 5, "reason": "",
//     "worktrees": [{ "path": ".worktrees/M-0007", "size_bytes": 12884901888 }] }
//
// Free space comes from Node's fs.statfsSync. On a Node without it (before
// 18.15), or when it fails, the script reports "cannot check" and exits 0:
// a check that cannot run does not block work.
//
// Exit codes:
//   0  enough space, or cannot check
//   1  usage error (an unknown argument, or an invalid min_free_gb)
//   3  not enough space
//

"use strict";

const disk = require("../lib/disk.js");

const PREFIX = "check-disk:";
const USAGE = "usage: node scripts/check-disk.js [--json]\n";

function usage(message) {
  if (message) process.stderr.write(`${PREFIX} ${message}\n`);
  process.stderr.write(USAGE);
  process.exit(1);
}

function main() {
  let json = false;
  for (const a of process.argv.slice(2)) {
    if (a === "-h" || a === "--help") {
      process.stderr.write(USAGE + "exit codes: 0 enough space or cannot check, 3 not enough space, 1 usage\n");
      process.exit(0);
    } else if (a === "--json") {
      json = true;
    } else if (a.startsWith("-")) {
      usage(`unknown flag ${a}`);
    } else {
      usage(`unexpected argument "${a}"`);
    }
  }

  const projectRoot = disk.mainCheckout(process.cwd()) || process.cwd();
  let check;
  try {
    check = disk.checkDisk({ projectRoot });
  } catch (err) {
    usage(err.message);
  }

  const low = check.result === "low";
  if (json) {
    process.stdout.write(JSON.stringify(check) + "\n");
  } else {
    const text = disk.describe(check).map((line, i) => (i === 0 ? `${PREFIX} ${line}` : line)).join("\n") + "\n";
    (low ? process.stderr : process.stdout).write(text);
  }
  process.exit(low ? 3 : 0);
}

main();
