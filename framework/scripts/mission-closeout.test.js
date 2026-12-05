"use strict";
//
// mission-closeout.test.js — the recorded state of missions this repository
// has closed out (M-0013 C4, M-0014 K1). Reads the repository's own `_planning/missions`
// tree, which is never shipped; the file is a no-op where that tree is absent.
//
// Run:  node framework/scripts/mission-closeout.test.js
//

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const MISSIONS = path.join(__dirname, "..", "..", "_planning", "missions");
const M0012 = "M-0012-l8-runner-hardening-provider-seam-copilot-cli-adapter.md";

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

if (!fs.existsSync(MISSIONS)) {
  process.stdout.write("mission-closeout: no _planning/missions tree here, 0 passed, 0 failed\n");
  process.exit(0);
}

process.stdout.write("\nC4 — M-0012 closeout\n");

const donePath = path.join(MISSIONS, "done", M0012);
const text = fs.existsSync(donePath) ? fs.readFileSync(donePath, "utf8") : "";

test("M-0012 is filed under done/ and nowhere else", () => {
  assert.ok(fs.existsSync(donePath), `missing: ${donePath}`);
  for (const state of ["todo", "doing", "review", "canceled"]) {
    assert.ok(!fs.existsSync(path.join(MISSIONS, state, M0012)), `still present under ${state}/`);
  }
});

test("its frontmatter says state: done", () => {
  assert.ok(/^state: done\r?$/m.test(text), "frontmatter state is not done");
});

test("H1-H6 and A1-A7 are all ticked", () => {
  const ids = ["H1", "H2", "H3", "H4", "H5", "H6", "A1", "A2", "A3", "A4", "A5", "A6", "A7"];
  for (const id of ids) {
    assert.ok(text.split(/\r?\n/).some((l) => l.startsWith(`- [x] ${id}:`)), `${id} is not ticked`);
  }
  assert.ok(!/^- \[ \]/m.test(text), "an unticked acceptance item remains");
});

test("the workpad carries the reviewer confirmation entry", () => {
  const flat = text.replace(/\s+/g, " ");
  for (const phrase of [
    "2026-12-04 Reviewer confirmation (CPO review, Claude Desktop; approved by Allen).",
    "Test files not read by the reviewer.",
    "npm test 556 passed / 0 failed, local, Windows only.",
    "The Codex path was exercised with a fake binary only.",
    "Merged as 5d76c4a, PR #30.",
  ]) {
    assert.ok(flat.includes(phrase), `workpad is missing: ${phrase}`);
  }
});

process.stdout.write("\nK1 — M-0013 closeout\n");

const M0013 = "M-0013-l8-agy-adapter-contract-from-base-m-0012-closeout.md";
const done13 = path.join(MISSIONS, "done", M0013);
const text13 = fs.existsSync(done13) ? fs.readFileSync(done13, "utf8") : "";
const lines13 = text13.split(/\r?\n/);

test("M-0013 is filed under done/ and nowhere else", () => {
  assert.ok(fs.existsSync(done13), `missing: ${done13}`);
  for (const state of ["todo", "doing", "review", "canceled"]) {
    assert.ok(!fs.existsSync(path.join(MISSIONS, state, M0013)), `still present under ${state}/`);
  }
});

test("M-0013 frontmatter says state: done", () => {
  assert.ok(/^state: done\r?$/m.test(text13), "frontmatter state is not done");
});

test("M-0013: C2, C3, C4 and G1 are ticked", () => {
  for (const id of ["C2", "C3", "C4", "G1"]) {
    assert.ok(lines13.some((l) => l.startsWith(`- [x] ${id}:`)), `${id} is not ticked`);
  }
});

test("M-0013: C1 and G3 are marked not built by ruling, and are not ticked", () => {
  for (const id of ["C1", "G3"]) {
    const line = lines13.find((l) => new RegExp(`^- \\[.\\] ${id}\\b`).test(l));
    assert.ok(line, `no acceptance line for ${id}`);
    assert.ok(line.startsWith("- [ ] "), `${id} must not be ticked: ${line}`);
    assert.ok(line.includes("not built, by ruling: agy canary failed"), `${id} is not marked: ${line}`);
  }
});

test("M-0013 workpad carries the reviewer confirmation entry verbatim", () => {
  const entry = [
    "2026-12-05 Reviewer confirmation (CPO review, Claude Desktop; approved",
    "by Allen). PR #31 was approved on the builder's two reports, the test",
    "counts and passing CodeQL. The reviewer read the committed canary",
    "stream for secrets and, after merge, confirmed the required-mission",
    "--contract refusal is present on main. The diff was not otherwise read",
    "by the reviewer. npm test 591 passed / 0 failed, local, Windows only.",
    "Merged as d59092b, PR #31.",
  ].join("\n");
  assert.ok(text13.replace(/\r\n/g, "\n").includes(entry), "workpad entry missing or reflowed");
});

if (failed > 0) {
  process.stderr.write(`\nmission-closeout: ${passed} passed, ${failed} failed\n`);
  process.exit(1);
}
process.stdout.write(`\nmission-closeout: ${passed} passed, 0 failed\n`);
