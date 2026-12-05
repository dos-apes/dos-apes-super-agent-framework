"use strict";
//
// claude-md-rules.test.js — rules in the framework repository's own CLAUDE.md
// that a mission changed and that must not drift back (M-0013 C3).
//
// Run:  node framework/scripts/claude-md-rules.test.js
//

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const CLAUDE_MD = fs.readFileSync(path.join(__dirname, "..", "..", "CLAUDE.md"), "utf8");

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    process.stdout.write(`  ✓ ${name}\n`);
  } catch (err) {
    failed++;
    process.stdout.write(`  ✗ ${name}\n    ${err.message}\n`);
  }
}

process.stdout.write("\nC3 — branch retention rule\n");

// The one bullet that carries the rule.
const bullet = CLAUDE_MD.split(/\r?\n/).find((l) => /^- \*\*Merged mission branches/.test(l)) || "";

test("the retention bullet exists", () => {
  assert.ok(bullet, "no '- **Merged mission branches' bullet in CLAUDE.md");
});

test("the rule no longer expires when 3.6.0 ships", () => {
  assert.ok(!/until 3\.6\.0 ships/.test(CLAUDE_MD), "CLAUDE.md still says 'until 3.6.0 ships'");
  assert.ok(!/3\.6\.0/.test(bullet), "the retention bullet still names 3.6.0");
});

test("merged mission branches stay on origin; pruning is a maintainer decision", () => {
  assert.ok(/Merged mission branches stay on origin/.test(bullet), bullet);
  assert.ok(/pruning is a maintainer decision/i.test(bullet), bullet);
});

test("the reason and the delete_branch_on_merge setting are still stated", () => {
  assert.ok(/squash-merge/.test(bullet) && /delete_branch_on_merge/.test(bullet), bullet);
});

if (failed > 0) {
  process.stderr.write(`\nclaude-md-rules: ${passed} passed, ${failed} failed\n`);
  process.exit(1);
}
process.stdout.write(`\nclaude-md-rules: ${passed} passed, 0 failed\n`);
