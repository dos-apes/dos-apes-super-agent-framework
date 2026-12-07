"use strict";
//
// runtimes.test.js — the runtime registry (M-0017 A1).
//
// Run:  node framework/scripts/runtimes.test.js
//

const assert = require("assert");
const path = require("path");

let passed = 0;
let failed = 0;
const failures = [];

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

function lib() {
  return require("./runtimes.js");
}

process.stdout.write("\nruntimes — registry\n");

test("the registry has exactly claude and agy, in that order", () => {
  assert.deepStrictEqual(Object.keys(lib().RUNTIMES), ["claude", "agy"]);
  assert.deepStrictEqual(lib().RUNTIME_IDS.slice(), ["claude", "agy"]);
  assert.strictEqual(lib().DEFAULT_RUNTIME, "claude");
});

test("the registry is frozen, entries and nested values included", () => {
  const { RUNTIMES, RUNTIME_IDS } = lib();
  assert.ok(Object.isFrozen(RUNTIMES));
  assert.ok(Object.isFrozen(RUNTIME_IDS));
  for (const id of Object.keys(RUNTIMES)) {
    const entry = RUNTIMES[id];
    assert.ok(Object.isFrozen(entry), `${id} entry is not frozen`);
    for (const [key, value] of Object.entries(entry)) {
      if (value !== null && typeof value === "object") {
        assert.ok(Object.isFrozen(value), `${id}.${key} is not frozen`);
      }
    }
  }
  assert.throws(() => {
    "use strict";
    RUNTIMES.cursor = {};
  }, TypeError);
  assert.throws(() => {
    "use strict";
    RUNTIMES.agy.brainFile = "X.md";
  }, TypeError);
});

test("getRuntime returns the entry for a key and null for anything else", () => {
  const { getRuntime, RUNTIMES } = lib();
  assert.strictEqual(getRuntime("claude"), RUNTIMES.claude);
  assert.strictEqual(getRuntime("agy"), RUNTIMES.agy);
  for (const bad of ["cursor", "", "AGY", "toString", "constructor", "__proto__", null, undefined, 3]) {
    assert.strictEqual(getRuntime(bad), null, `getRuntime(${String(bad)})`);
  }
});

test("brain file: CLAUDE.md for claude, GEMINI.md for agy", () => {
  assert.strictEqual(lib().RUNTIMES.claude.brainFile, "CLAUDE.md");
  assert.strictEqual(lib().RUNTIMES.agy.brainFile, "GEMINI.md");
});

test("customization dir: local is under the project, global under home", () => {
  const { customizationDir } = lib();
  const base = path.resolve("proj");
  const home = path.resolve("home");
  assert.strictEqual(customizationDir("claude", { scope: "local", base }), path.join(base, ".claude"));
  assert.strictEqual(customizationDir("claude", { scope: "global", home }), path.join(home, ".claude"));
  assert.strictEqual(customizationDir("agy", { scope: "local", base }), path.join(base, ".agents"));
  assert.strictEqual(customizationDir("agy", { scope: "global", home }), path.join(home, ".gemini", "config"));
  assert.throws(() => customizationDir("cursor", { scope: "local", base }), /unknown runtime/);
  assert.throws(() => customizationDir("agy", { scope: "sideways", base }), /scope/);
});

test("fixer argv, claude: -p <prompt>, --model only when a model is given", () => {
  const { fixerArgv } = lib();
  assert.deepStrictEqual(fixerArgv("claude", "do it"), ["-p", "do it"]);
  assert.deepStrictEqual(fixerArgv("claude", "do it", null), ["-p", "do it"]);
  assert.deepStrictEqual(fixerArgv("claude", "do it", "opus"), ["-p", "do it", "--model", "opus"]);
});

test("fixer argv, agy: -p <prompt> --mode auto --dangerously-skip-permissions [--model]", () => {
  const { fixerArgv } = lib();
  assert.deepStrictEqual(fixerArgv("agy", "do it"),
    ["-p", "do it", "--mode", "auto", "--dangerously-skip-permissions"]);
  assert.deepStrictEqual(fixerArgv("agy", "do it", "gemini-4-neon-high"),
    ["-p", "do it", "--mode", "auto", "--dangerously-skip-permissions", "--model", "gemini-4-neon-high"]);
  assert.throws(() => fixerArgv("cursor", "do it"), /unknown runtime/);
});

test("the entry's own fixerArgv is the same builder", () => {
  const { RUNTIMES, fixerArgv } = lib();
  assert.deepStrictEqual(RUNTIMES.agy.fixerArgv("p", "m"), fixerArgv("agy", "p", "m"));
  assert.deepStrictEqual(RUNTIMES.claude.fixerArgv("p"), fixerArgv("claude", "p"));
});

test("hookCwdFor: the directory that holds hooks.json", () => {
  const { hookCwdFor } = lib();
  const file = path.join(path.resolve("proj"), ".agents", "hooks.json");
  assert.strictEqual(hookCwdFor(file), path.join(path.resolve("proj"), ".agents"));
  assert.strictEqual(hookCwdFor(path.join("rel", ".agents", "hooks.json")),
    path.resolve("rel", ".agents"));
});

test("agy tool contract data: argument key names and the normal Stop reason", () => {
  const agy = lib().RUNTIMES.agy;
  assert.deepStrictEqual(agy.commandArgKeys.slice(), ["CommandLine"]);
  assert.deepStrictEqual(agy.pathArgKeys.slice(), ["Path", "TargetFile", "file_path"]);
  assert.strictEqual(agy.stopNormalReason, "NO_TOOL_CALL");
  assert.deepStrictEqual(agy.binaryNames.slice(), ["agy"]);
  assert.deepStrictEqual(lib().RUNTIMES.claude.binaryNames.slice(), ["claude"]);
});

process.stdout.write(`\nruntimes: ${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  for (const f of failures) {
    process.stdout.write(`\n✗ ${f.name}\n  ${f.err && f.err.message}\n`);
  }
  process.exit(1);
}
