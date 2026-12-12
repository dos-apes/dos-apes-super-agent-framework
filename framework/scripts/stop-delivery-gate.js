#!/usr/bin/env node
//
// stop-delivery-gate.js — Stop hook: do not stop with a mission's delivery
// half done (M-0020 C4).
//
//   node scripts/stop-delivery-gate.js        (hook JSON on stdin)
//
// Claude Code runs this on Stop (.claude/settings.json). Antigravity reaches
// the same rule through scripts/runtime-hook-adapter.js --mode stop-review.
// The rule itself, its trigger and its cap live in lib/delivery.js
// (stopGate), so the two runtimes cannot disagree.
//
// It holds a stop back only when the checkout the session is in is on the
// branch of a mission that sits in review/ on that branch, is not merged,
// the policy at the mission's merge-base asks for delivery, and the live
// check says the work is not pushed or CI is pending or failed. A mid-mission
// stop (the mission is in doing/) is never held back. At most three times
// per mission; after that the stop goes through once with "needs the
// owner", and later stops are silent.
//
// Output (always exit 0; a hook that fails must never trap a session):
//   held back      {"decision":"block","reason":"<what to do>"}
//   after the cap  {"systemMessage":"... needs the owner."}  + the same on stderr
//   otherwise      nothing
//
// It does not look at stop_hook_active: the count in the git directory is
// what bounds it.
//

"use strict";

const fs = require("fs");

function main() {
  let payload = {};
  try {
    const parsed = JSON.parse(fs.readFileSync(0, "utf8"));
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) payload = parsed;
  } catch (_) {
    /* no payload: use the process cwd */
  }
  let cwd = process.cwd();
  try {
    if (typeof payload.cwd === "string" && payload.cwd && fs.statSync(payload.cwd).isDirectory()) cwd = payload.cwd;
  } catch (_) {
    /* keep the process cwd */
  }

  let answer;
  try {
    // Bounded well inside the hook's own timeout.
    answer = require("../lib/delivery.js").stopGate({ cwd, timeoutMs: 20000 });
  } catch (err) {
    process.stderr.write(`stop-delivery-gate: ${(err && err.message) || err}\n`);
    return;
  }
  if (answer.fire) {
    process.stdout.write(JSON.stringify({ decision: "block", reason: answer.message }) + "\n");
  } else if (answer.capped) {
    process.stderr.write(`stop-delivery-gate: ${answer.message}\n`);
    process.stdout.write(JSON.stringify({ systemMessage: answer.message }) + "\n");
  }
}

main();
process.exitCode = 0;
