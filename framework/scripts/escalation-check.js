#!/usr/bin/env node
//
// escalation-check.js — must a person see this mission? (M-0020 B2)
//
//   node scripts/escalation-check.js <mission-id>
//
// Deterministic: no model is called and nothing is written. Prints exactly
// one JSON object on stdout:
//
//   { "id": "M-0042", "must_escalate": false, "reasons": [] }
//
// A mission must be escalated to the owner when any of these holds (the
// rules live in lib/review-policy.js, which the done gate and
// adjudicate-delegate.js also use):
//
//   - the mission diff (merge-base of the integration branch..mission head)
//     touches a path the framework installs to control agents or evidence
//     (.dos-apes/, .agents/hooks.json, .claude/settings.json, the installed
//     framework scripts), or a path in escalation.always_escalate_paths;
//   - the diff changes more lines than escalation.max_diff_lines, when set;
//   - the latest review has a finding whose category is listed in
//     escalation.finding_categories, or the recorded review cannot be read;
//   - the latest review verdict is "exhausted";
//   - the policy or the base it is read from cannot be resolved.
//
// The policy is .dos-apes/review-policy.json as committed at the merge-base,
// never the branch's own copy.
//
// Exit codes:
//   0  no escalation needed
//   1  usage error
//   2  mission not found
//   3  must escalate
//

"use strict";

const reviewTarget = require("../lib/review-target.js");
const reviewPolicy = require("../lib/review-policy.js");

const PREFIX = "escalation-check:";
const MISSION_ID_REGEX = /^M-\d{4}$/;

function usage(message) {
  if (message) process.stderr.write(`${PREFIX} ${message}\n`);
  process.stderr.write("usage: node scripts/escalation-check.js <mission-id>\n");
  process.exit(1);
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && (argv[0] === "-h" || argv[0] === "--help")) {
    process.stderr.write("usage: node scripts/escalation-check.js <mission-id>\n" +
      "exit codes: 0 no escalation, 3 must escalate, 1 usage, 2 mission not found\n");
    process.exit(0);
  }
  if (argv.length !== 1) usage(argv.length === 0 ? "a mission ID is required" : `unexpected argument "${argv[1]}"`);
  const id = argv[0];
  if (!MISSION_ID_REGEX.test(id)) usage(`invalid mission ID "${id}" — must match M-NNNN`);

  let projectRoot;
  let invokingRoot;
  try {
    projectRoot = reviewTarget.findProjectRoot(process.cwd());
    invokingRoot = reviewTarget.findInvokingRoot(process.cwd(), projectRoot);
  } catch (err) {
    usage(`not inside a git repository (${err.message})`);
  }

  const { mission } = reviewTarget.findMission({ id, invokingRoot, projectRoot });
  if (!mission || !mission.frontmatter) {
    process.stderr.write(`${PREFIX} mission ${id} not found\n`);
    process.exit(2);
  }

  const result = reviewPolicy.evaluateMission({
    cwd: mission.root || invokingRoot,
    projectRoot,
    frontmatter: mission.frontmatter,
  });
  process.stdout.write(JSON.stringify({ id, must_escalate: result.must_escalate, reasons: result.reasons }) + "\n");
  process.exit(result.must_escalate ? 3 : 0);
}

main();
