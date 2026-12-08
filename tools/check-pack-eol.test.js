"use strict";
//
// check-pack-eol.test.js — tests for the publish gate (M-0018 A4).
//
// tools/check-pack-eol.js runs as package.json "prepublishOnly". It asks npm
// which files it would pack and exits 1, naming them, if any contains a CR
// byte. Both directions are tested: this repository's own tree passes, and a
// small package with one CRLF shell script fails.
//
// Run:  node tools/check-pack-eol.test.js
//

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const REPO_ROOT = path.join(__dirname, "..");
const SCRIPT = path.join(__dirname, "check-pack-eol.js");

let passed = 0;
let failed = 0;
const failures = [];
const tmpRoots = [];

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

function run(cwd) {
  return spawnSync(process.execPath, [SCRIPT], { cwd, encoding: "utf8", timeout: 120000 });
}

// A package of four files. `shEol` is the line ending of scripts/guard.sh.
function makePackage(shEol) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dos-apes-pack-eol-"));
  tmpRoots.push(dir);
  fs.mkdirSync(path.join(dir, "scripts"));
  fs.writeFileSync(path.join(dir, "package.json"),
    JSON.stringify({ name: "pack-eol-fixture", version: "1.0.0", files: ["scripts/", "README.md"] }, null, 2) + "\n");
  fs.writeFileSync(path.join(dir, "README.md"), "# fixture\n");
  fs.writeFileSync(path.join(dir, "scripts", "guard.sh"), ["#!/usr/bin/env bash", "exit 0", ""].join(shEol));
  fs.writeFileSync(path.join(dir, "scripts", "ok.sh"), "#!/usr/bin/env bash\nexit 0\n");
  // Not in `files`, so not packed: a CR here must not fail the gate.
  fs.writeFileSync(path.join(dir, "notes.txt"), "not packed\r\n");
  return dir;
}

process.stdout.write("\npublish gate — tools/check-pack-eol.js (M-0018 A4)\n");

test("package.json runs the gate as prepublishOnly", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
  assert.strictEqual(pkg.scripts.prepublishOnly, "node tools/check-pack-eol.js");
});

test("the gate is not in the tarball and has no dependencies", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
  assert.ok(!pkg.files.some((f) => f.startsWith("tools")), "tools/ must not be in files");
  const src = fs.readFileSync(SCRIPT, "utf8");
  const required = [...src.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]).sort();
  assert.deepStrictEqual(required, ["child_process", "fs", "path"]);
});

test("this repository's tree passes: exit 0, file count reported", () => {
  const res = run(REPO_ROOT);
  assert.strictEqual(res.status, 0, res.stdout + res.stderr);
  assert.ok(/^check-pack-eol: \d+ files, none contains a CR byte\n$/.test(res.stdout), JSON.stringify(res.stdout));
});

test("a package with one CRLF .sh fails: exit 1, the file is named, clean files are not", () => {
  const res = run(makePackage("\r\n"));
  assert.strictEqual(res.status, 1, res.stdout + res.stderr);
  assert.ok(res.stderr.includes("1 of 4 packed files contain a CR byte"), res.stderr);
  assert.ok(/^ {2}scripts\/guard\.sh$/m.test(res.stderr), res.stderr);
  assert.ok(!res.stderr.includes("ok.sh"), res.stderr);
  assert.ok(!res.stderr.includes("notes.txt"), "a file npm does not pack is not checked");
});

test("the same package with LF passes", () => {
  const res = run(makePackage("\n"));
  assert.strictEqual(res.status, 0, res.stdout + res.stderr);
  assert.ok(res.stdout.includes("4 files, none contains a CR byte"), res.stdout);
});

test("a lone CR (no LF after it) also fails", () => {
  const res = run(makePackage("\r"));
  assert.strictEqual(res.status, 1, res.stdout + res.stderr);
  assert.ok(/^ {2}scripts\/guard\.sh$/m.test(res.stderr), res.stderr);
});

test("when npm cannot list the files the gate fails closed (exit 1)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dos-apes-pack-eol-"));
  tmpRoots.push(dir);
  fs.writeFileSync(path.join(dir, "package.json"), "{ not json");
  const res = run(dir);
  assert.strictEqual(res.status, 1, res.stdout + res.stderr);
  assert.ok(res.stderr.includes("check-pack-eol: could not list the files npm would pack"), res.stderr);
});

for (const dir of tmpRoots) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* best effort */ }
}

process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  for (const f of failures) {
    process.stdout.write(`\nFAIL: ${f.name}\n${f.err && f.err.stack ? f.err.stack : f.err}\n`);
  }
  process.exit(1);
}
