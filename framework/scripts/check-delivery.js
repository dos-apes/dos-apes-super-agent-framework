#!/usr/bin/env node
//
// check-delivery.js — is the mission's work delivered? (M-0020 C1)
//
//   node scripts/check-delivery.js [mission-id] [--wait <seconds>]
//
// A LIVE check. It asks git, the remote and GitHub (through the `gh` CLI)
// every time, writes no verification log entry and changes nothing. With a
// mission ID it checks that mission's branch (workspace.branch); without one,
// the branch the current checkout is on.
//
// It reports whether the work tree is clean, the branch has an upstream, the
// branch tip is the remote's, a pull request exists, and every CI check on
// the tip finished green. stdout is one JSON object:
//
//   { "id": "M-0042", "result": "delivered", "delivered": true,
//     "branch": "...", "head": "<sha>", "checkout": "<path>",
//     "tree_clean": true, "upstream": "origin/...", "remote": "origin",
//     "remote_head": "<sha>", "pushed": true,
//     "pull_request": { "number": 7, "url": "...", "state": "OPEN", "head": "<sha>" },
//     "ci": { "state": "green", "total": 5, "failed": [], "pending": [] },
//     "reasons": [] }
//
// result is one of (lib/delivery.js decides, in this order):
//   no-remote      the repository has no remote: delivery does not apply
//   not-pushed     uncommitted work, an unpushed tip, or no pull request
//   cannot-verify  the remote could not be reached, or gh is missing, not
//                  signed in or failed
//   ci-failed      a check on the tip failed, was cancelled or timed out
//   ci-pending     a check has not finished
//   delivered      clean, pushed, a pull request, every check green
//
// --wait <seconds> polls while the result is ci-pending (and, briefly, while
// a new pull request has no check reported yet), up to the cap, then reports
// what it last saw. No other result is waited on. The cap is at most 3600.
//
// Exit codes:
//   0  delivered, or no-remote (not applicable)
//   1  usage error
//   2  mission not found
//   3  not delivered: not-pushed, ci-pending or ci-failed
//   4  cannot-verify
//

"use strict";

const reviewTarget = require("../lib/review-target.js");
const delivery = require("../lib/delivery.js");

const PREFIX = "check-delivery:";
const MISSION_ID_REGEX = /^M-\d{4}$/;
const MAX_WAIT_SECONDS = 3600;
const USAGE = "usage: node scripts/check-delivery.js [mission-id] [--wait <seconds>]\n";

function usage(message) {
  if (message) process.stderr.write(`${PREFIX} ${message}\n`);
  process.stderr.write(USAGE);
  process.exit(1);
}

function parseArgs(argv) {
  const out = { id: null, wait: 0 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") {
      process.stderr.write(USAGE +
        "exit codes: 0 delivered or no remote, 3 not delivered, 4 cannot verify, 1 usage, 2 mission not found\n");
      process.exit(0);
    } else if (a === "--wait" || a.startsWith("--wait=")) {
      const value = a === "--wait" ? argv[++i] : a.slice("--wait=".length);
      if (value === undefined || !/^\d{1,5}$/.test(value)) usage("--wait takes a whole number of seconds");
      out.wait = Math.min(parseInt(value, 10), MAX_WAIT_SECONDS);
    } else if (a.startsWith("-")) {
      usage(`unknown flag ${a}`);
    } else if (out.id === null) {
      if (!MISSION_ID_REGEX.test(a)) usage(`invalid mission ID "${a}" — must match M-NNNN`);
      out.id = a;
    } else {
      usage(`unexpected argument "${a}"`);
    }
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));

  let projectRoot;
  let invokingRoot;
  try {
    projectRoot = reviewTarget.findProjectRoot(process.cwd());
    invokingRoot = reviewTarget.findInvokingRoot(process.cwd(), projectRoot);
  } catch (err) {
    usage(`not inside a git repository (${err.message})`);
  }

  let frontmatter;
  let cwd = invokingRoot;
  if (args.id) {
    const { mission } = reviewTarget.findMission({ id: args.id, invokingRoot, projectRoot });
    if (!mission || !mission.frontmatter) {
      process.stderr.write(`${PREFIX} mission ${args.id} not found\n`);
      process.exit(2);
    }
    frontmatter = mission.frontmatter;
    cwd = mission.root || invokingRoot;
  }

  const pollMs = /^\d+$/.test(process.env.DOS_APES_DELIVERY_POLL_MS || "")
    ? Math.max(50, parseInt(process.env.DOS_APES_DELIVERY_POLL_MS, 10))
    : 10000;
  const options = { cwd, projectRoot, frontmatter, env: process.env };
  const check = args.wait > 0
    ? delivery.waitForDelivery(options, { waitSeconds: args.wait, pollMs })
    : delivery.checkDelivery(options);

  process.stdout.write(JSON.stringify({ id: args.id, ...check }) + "\n");
  for (const reason of check.reasons) process.stderr.write(`${PREFIX} ${check.result}: ${reason}\n`);
  if (check.result === "delivered" || check.result === "no-remote") process.exit(0);
  process.exit(check.result === "cannot-verify" ? 4 : 3);
}

main();
