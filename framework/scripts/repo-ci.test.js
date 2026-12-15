"use strict";
//
// repo-ci.test.js — the shape of this repository's own CI workflow
// (M-0015 Part B, M-0010). `.github/workflows/test.yml` runs `npm test` for
// the Framework itself. It is not `framework/ci/`, which holds the workflows
// shipped to user projects, and it must never ship.
//
// The file is read as text: the repository has no YAML parser and takes no
// dependencies. The checks are therefore line-based and deliberately strict
// about the few things that matter: triggers, the token's permissions, no
// secrets, pinned actions, and the matrix.
//
// A no-op outside the Framework repository (no `_planning/` tree beside it).
//
// Run:  node framework/scripts/repo-ci.test.js
//

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const REPO_ROOT = path.join(__dirname, "..", "..");
const WORKFLOW = path.join(REPO_ROOT, ".github", "workflows", "test.yml");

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

if (!fs.existsSync(path.join(REPO_ROOT, "_planning"))) {
  process.stdout.write("repo-ci: not the Framework repository, 0 passed, 0 failed\n");
  process.exit(0);
}

process.stdout.write("\nB1 — .github/workflows/test.yml\n");

const text = fs.existsSync(WORKFLOW) ? fs.readFileSync(WORKFLOW, "utf8").replace(/\r\n/g, "\n") : "";
// Comments are dropped for the structural checks so a commented-out line
// can never satisfy one. `uses:` lines are read from the raw text because
// their version comment is part of what is checked.
const code = text.split("\n").map((l) => l.replace(/\s+#.*$/, "").replace(/^\s*#.*$/, "")).join("\n");

test("the workflow exists", () => {
  assert.ok(text.length > 0, `missing: ${WORKFLOW}`);
});

test("it runs on pull requests to main and on pushes to main, and on nothing else", () => {
  const on = (code.match(/^on:\n((?:[ \t]+.*\n|\n)+)/m) || [])[1] || "";
  assert.ok(/^  pull_request:\n    branches: \[main\]$/m.test(on), "no pull_request trigger limited to main");
  assert.ok(/^  push:\n    branches: \[main\]$/m.test(on), "no push trigger limited to main");
  const events = on.split("\n").filter((l) => /^  \S/.test(l)).map((l) => l.trim());
  assert.deepStrictEqual(events.sort(), ["pull_request:", "push:"]);
  assert.ok(!/pull_request_target/.test(code), "pull_request_target must not be used");
});

test("the token is contents: read, and that is the only permission anywhere", () => {
  assert.ok(/^permissions:\n  contents: read\n(?!  \S)/m.test(code), "top-level permissions is not exactly contents: read");
  assert.strictEqual((code.match(/permissions:/g) || []).length, 1, "a second permissions block exists");
  assert.ok(!/:\s*write\b/.test(code), "a write permission is granted");
});

test("no secret is referenced", () => {
  assert.ok(!/secrets\s*\./.test(text) && !/secrets\s*\[/.test(text), "secrets context is used");
  assert.ok(!/GITHUB_TOKEN|github\.token/.test(text), "the token is referenced explicitly");
});

test("every action is pinned to a full commit SHA with a version comment", () => {
  const uses = text.split("\n").filter((l) => /^\s*-?\s*uses:/.test(l));
  assert.ok(uses.length >= 2, "expected at least checkout and setup-node");
  for (const line of uses) {
    assert.ok(/uses:\s+[\w.-]+\/[\w./-]+@[0-9a-f]{40}\s+#\s*v\d+\.\d+\.\d+\s*$/.test(line), `not pinned: ${line.trim()}`);
  }
});

test("the matrix is ubuntu-latest and windows-latest by Node 22 and 24", () => {
  assert.ok(/^\s+os: \[ubuntu-latest, windows-latest\]$/m.test(code), "os matrix");
  assert.ok(/^\s+node: \[22, 24\]$/m.test(code), "node matrix");
  assert.ok(/^\s+runs-on: \$\{\{ matrix\.os \}\}$/m.test(code), "runs-on does not use the matrix");
  assert.ok(/^\s+node-version: \$\{\{ matrix\.node \}\}$/m.test(code), "setup-node does not use the matrix");
  assert.ok(/^\s+fail-fast: false$/m.test(code), "one failing job must not cancel the others");
});

test("the job runs npm test, and no step is allowed to fail quietly", () => {
  assert.ok(/^\s+(- )?run: npm test$/m.test(code), "no `run: npm test` step");
  assert.ok(!/continue-on-error/.test(code), "continue-on-error is set");
  assert.ok(!/\|\|\s*true/.test(code), "`|| true` in a step");
});

test("the checkout does not leave the token in the clone", () => {
  assert.ok(/^\s+persist-credentials: false$/m.test(code));
});

process.stdout.write("\nB2 — .github/ does not ship\n");

test("package.json `files` names nothing under .github/", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
  const hit = pkg.files.filter((f) => f.replace(/^\.\//, "").startsWith(".github"));
  assert.deepStrictEqual(hit, []);
});

test("the engines floor is the oldest Node the matrix tests (>=22.0.0)", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
  assert.deepStrictEqual(pkg.engines, { node: ">=22.0.0" });
  const matrix = /^\s+node: \[([\d, ]+)\]$/m.exec(code);
  assert.ok(matrix, "node matrix not found");
  const oldest = Math.min(...matrix[1].split(",").map((n) => Number(n.trim())));
  assert.strictEqual(pkg.engines.node, `>=${oldest}.0.0`, "engines.node and the CI matrix disagree");
});

if (failed > 0) {
  process.stderr.write(`\nrepo-ci: ${passed} passed, ${failed} failed\n`);
  process.exit(1);
}
process.stdout.write(`\nrepo-ci: ${passed} passed, 0 failed\n`);
