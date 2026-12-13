"use strict";
//
// hook-upgrade.test.js — M-0021 Part E: a re-install upgrades the hooks the
// framework wrote, and nothing else.
//
// Fixtures: bin/fixtures/hooks-<v>.json and settings-<v>.json are the files a
// local install of release <v> wrote, printed from the release tag by
// `node tools/build-hook-history.js --emit v<v> agy|claude`.
//
// Run:  node bin/hook-upgrade.test.js
//

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const CLI = path.join(__dirname, "cli.js");
const FIX = path.join(__dirname, "fixtures");
const cli = require("./cli.js");

let passed = 0;
let failed = 0;
const tmpRoots = [];
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.log(`  ✗ ${name}\n    ${String(err && err.stack ? err.stack : err).split("\n").join("\n    ")}`);
  }
}
const fixture = (name) => fs.readFileSync(path.join(FIX, name), "utf8").replace(/\r\n/g, "\n");

function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dos-apes-hook-up-"));
  tmpRoots.push(dir);
  spawnSync("git", ["init", "-q"], { cwd: dir });
  return dir;
}
function install(dir, args) {
  const res = spawnSync(process.execPath, [CLI, "--local", "--yes", "--greenfield", "--no-ci", ...args], {
    cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120000,
  });
  assert.strictEqual(res.status, 0, `installer failed: ${res.stderr || res.stdout}`);
  return res.stdout.replace(/\x1b\[[0-9;]*m/g, "");
}
function write(dir, rel, text) {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), "utf8");

// What a fresh install of this version writes.
function freshAgy() {
  const dir = project();
  install(dir, ["--runtime", "agy"]);
  return read(dir, ".agents/hooks.json");
}
function freshClaudeHooks() {
  return JSON.parse(cli.customizeSettings({})).hooks;
}
const FRESH_AGY = freshAgy();

// Every handler of a hooks.json group, as "event|matcher|command|timeout".
function agyHandlers(text, group = "dos-apes") {
  const out = [];
  for (const [event, entries] of Object.entries(JSON.parse(text)[group])) {
    for (const e of entries) {
      for (const h of e.hooks || [e]) out.push(`${event}|${e.matcher || ""}|${h.command}|${h.timeout}`);
    }
  }
  return out;
}
function claudeHandlers(hooks) {
  const out = [];
  for (const [event, groups] of Object.entries(hooks)) {
    for (const g of groups) for (const h of g.hooks) out.push(`${event}|${g.matcher || ""}|${h.command || h.type}|${h.timeout}`);
  }
  return out;
}

const USER_GROUP = `  "my-team": {
      "PreToolUse": [ { "matcher": "run_command",
          "hooks": [ { "type": "command", "command": "node tools/our-own-guard.js",   "timeout": 7 } ] } ]
  }`;
// A hooks.json of the given era with a hand-formatted user group after the
// framework's group.
function withUserGroup(era) {
  const base = fixture(`hooks-${era}.json`);
  return base.replace(/\n\}\n$/, `,\n${USER_GROUP}\n}\n`);
}

console.log("agy: .agents/hooks.json");

for (const era of ["4.2.1", "4.3.0", "4.4.0"]) {
  test(`a ${era} hooks.json ends with this version's guards and timeouts`, () => {
    const dir = project();
    write(dir, ".agents/hooks.json", fixture(`hooks-${era}.json`));
    const out = install(dir, ["--runtime", "agy"]);
    assert.deepStrictEqual(agyHandlers(read(dir, ".agents/hooks.json")), agyHandlers(FRESH_AGY));
    assert.strictEqual(read(dir, ".agents/hooks.json"), FRESH_AGY);
    // 4.5.0 changed no hook: a 4.4.0 file is already this version's.
    if (era === "4.4.0") assert.ok(/up to date/.test(out), out);
    else assert.ok(out.includes(`upgraded from ${era} to `) || out.includes(`upgraded from 4.2.0 / ${era} to `), out);
  });
}

test("the upgrade prints what changed: the guard added and the timeout raised", () => {
  const dir = project();
  write(dir, ".agents/hooks.json", fixture("hooks-4.2.1.json"));
  const out = install(dir, ["--runtime", "agy"]);
  assert.ok(/\+ PreToolUse .*guard-evidence-files\.sh/.test(out), out);
  assert.ok(/~ Stop .*stop-review.*timeout 10 → 60/.test(out), out);
});

test("the 4.5.0 guards are the three pre-guards and a 60 second Stop", () => {
  const h = agyHandlers(FRESH_AGY);
  for (const g of ["guard-main-branch.sh", "guard-evidence-files.sh", "guard-forbidden-commands.sh"]) {
    assert.ok(h.some((x) => x.startsWith("PreToolUse|") && x.includes(`--mode pre-guard ${g} `)), g);
  }
  assert.ok(h.some((x) => x.startsWith("Stop|") && x.endsWith("|60")), h.join("\n"));
});

test("a user's group survives byte for byte, whatever its formatting", () => {
  const dir = project();
  const before = withUserGroup("4.2.1");
  write(dir, ".agents/hooks.json", before);
  install(dir, ["--runtime", "agy"]);
  const after = read(dir, ".agents/hooks.json");
  assert.ok(after.includes(USER_GROUP), after);
  assert.deepStrictEqual(agyHandlers(after), agyHandlers(FRESH_AGY));
  // Everything after the framework's group is the bytes it was.
  assert.strictEqual(after.slice(after.indexOf(',\n  "my-team"')), before.slice(before.indexOf(',\n  "my-team"')));
});

test("a framework group edited beyond anything shipped is reported and left alone", () => {
  const dir = project();
  const edited = fixture("hooks-4.3.0.json").replace('"timeout": 30', '"timeout": 45');
  assert.notStrictEqual(edited, fixture("hooks-4.3.0.json"));
  write(dir, ".agents/hooks.json", edited);
  const out = install(dir, ["--runtime", "agy"]);
  assert.strictEqual(read(dir, ".agents/hooks.json"), edited);
  assert.ok(/edited/.test(out) && /left alone|not changed/.test(out), out);
  assert.ok(/stop-review/.test(out), `the report should name what this version would change:\n${out}`);
});

test("a handler added by hand to the framework group counts as an edit: nothing is overwritten", () => {
  const dir = project();
  const edited = fixture("hooks-4.4.0.json").replace('"SessionStart": [',
    '"SessionStart": [\n      { "type": "command", "command": "node tools/hello.js", "timeout": 3 },');
  write(dir, ".agents/hooks.json", edited);
  install(dir, ["--runtime", "agy"]);
  assert.strictEqual(read(dir, ".agents/hooks.json"), edited);
});

test("a hooks.json that is already this version's is not rewritten", () => {
  const dir = project();
  const file = write(dir, ".agents/hooks.json", FRESH_AGY);
  const old = new Date(Date.now() - 3600 * 1000);
  fs.utimesSync(file, old, old);
  const out = install(dir, ["--runtime", "agy"]);
  assert.strictEqual(read(dir, ".agents/hooks.json"), FRESH_AGY);
  assert.ok(Math.abs(fs.statSync(file).mtimeMs - old.getTime()) < 2000, "the file was written again");
  assert.ok(/up to date/.test(out), out);
});

test("a hooks.json with no framework group is left alone, and the report says the guards are missing", () => {
  const dir = project();
  const before = `{\n${USER_GROUP}\n}\n`;
  write(dir, ".agents/hooks.json", before);
  const out = install(dir, ["--runtime", "agy"]);
  assert.strictEqual(read(dir, ".agents/hooks.json"), before);
  assert.ok(/has no "dos-apes" group/.test(out) && /not installed/.test(out), out);
});

test("a hooks.json that is not JSON is reported and left alone", () => {
  const dir = project();
  write(dir, ".agents/hooks.json", "{ not json");
  const out = install(dir, ["--runtime", "agy"]);
  assert.strictEqual(read(dir, ".agents/hooks.json"), "{ not json");
  assert.ok(/could not be read|not valid JSON/.test(out), out);
});

test("--dry-run prints the upgrade and writes nothing at all", () => {
  const dir = project();
  const before = withUserGroup("4.2.1");
  write(dir, ".agents/hooks.json", before);
  const out = install(dir, ["--runtime", "agy", "--dry-run"]);
  assert.strictEqual(read(dir, ".agents/hooks.json"), before);
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), [".agents", ".git"]);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, ".agents")), ["hooks.json"]);
  assert.ok(/guard-evidence-files\.sh/.test(out) && /dry run/i.test(out), out);
});

test("CRLF line endings in an existing hooks.json are kept", () => {
  const dir = project();
  write(dir, ".agents/hooks.json", fixture("hooks-4.2.1.json").replace(/\n/g, "\r\n"));
  install(dir, ["--runtime", "agy"]);
  const after = read(dir, ".agents/hooks.json");
  assert.ok(!/[^\r]\n/.test(after), "a bare LF was written into a CRLF file");
  assert.strictEqual(after.replace(/\r\n/g, "\n"), FRESH_AGY);
});

console.log("claude: .claude/settings.json");

// The text between two top-level keys of a settings file, e.g. permissions.
function section(text, key) {
  const start = text.indexOf(`\n  "${key}":`);
  assert.ok(start !== -1, `no ${key} section`);
  const next = text.slice(start + 1).search(/\n  "[^"]+":|\n\}/);
  return text.slice(start, start + 1 + next);
}

for (const era of ["4.2.1", "4.3.0", "4.4.0"]) {
  test(`a ${era} settings.json ends with this version's framework hooks; permissions are the bytes they were`, () => {
    const dir = project();
    const before = fixture(`settings-${era}.json`);
    write(dir, ".claude/settings.json", before);
    const out = install(dir, []);
    const after = read(dir, ".claude/settings.json");
    assert.deepStrictEqual(claudeHandlers(JSON.parse(after).hooks), claudeHandlers(freshClaudeHooks()));
    assert.strictEqual(section(after, "permissions"), section(before, "permissions"));
    assert.strictEqual(section(after, "mcpServers"), section(before, "mcpServers"));
    assert.strictEqual(JSON.parse(after).env.DOS_APES_VERSION, require("../package.json").version);
    if (era === require("../package.json").version) assert.ok(/framework hooks are up to date/.test(out), out);
    else assert.ok(/hooks upgraded/.test(out) && out.includes(`recorded version ${era} → `), out);
  });
}

test("a 4.2.1 settings.json: the upgrade names the two guards it adds", () => {
  const dir = project();
  write(dir, ".claude/settings.json", fixture("settings-4.2.1.json"));
  const out = install(dir, []);
  assert.ok(/\+ PreToolUse .*guard-evidence-files\.sh/.test(out), out);
  assert.ok(/\+ Stop .*stop-delivery-gate\.js/.test(out), out);
});

test("a user's hook, a user's permission and an edited framework hook are all left as they were", () => {
  const dir = project();
  const s = JSON.parse(fixture("settings-4.2.1.json"));
  s.permissions.allow.push("Bash(make *)");
  s.hooks.PreToolUse.push({ matcher: "Bash", hooks: [{ type: "command", command: "node tools/our-guard.js", timeout: 9 }] });
  const typecheck = s.hooks.PostToolUse[0].hooks.find((h) => h.command.includes("hook-typecheck.sh"));
  typecheck.timeout = 120;
  write(dir, ".claude/settings.json", JSON.stringify(s, null, 2));
  const out = install(dir, []);
  const after = JSON.parse(read(dir, ".claude/settings.json"));
  assert.deepStrictEqual(after.permissions, s.permissions);
  assert.ok(after.hooks.PreToolUse.some((g) => g.hooks.some((h) => h.command === "node tools/our-guard.js" && h.timeout === 9)));
  const kept = after.hooks.PostToolUse[0].hooks.find((h) => h.command.includes("hook-typecheck.sh"));
  assert.strictEqual(kept.timeout, 120);
  assert.ok(/hook-typecheck\.sh.*(edited|left alone)/.test(out), out);
  // The new guards still arrive.
  assert.ok(JSON.stringify(after.hooks).includes("guard-evidence-files.sh"));
  assert.ok(JSON.stringify(after.hooks).includes("stop-delivery-gate.js"));
});

test("a framework hook the user removed is not put back", () => {
  const dir = project();
  const s = JSON.parse(fixture("settings-4.4.0.json"));
  s.hooks.PostToolUse[0].hooks = s.hooks.PostToolUse[0].hooks.filter((h) => !h.command.includes("hook-test-related.sh"));
  const text = JSON.stringify(s, null, 2);
  write(dir, ".claude/settings.json", text);
  const out = install(dir, []);
  const after = read(dir, ".claude/settings.json");
  assert.ok(!after.includes("hook-test-related.sh"));
  assert.ok(/hook-test-related\.sh.*not added/.test(out), out);
});

test("a settings.json that does not say which version wrote it: nothing is added, and the report says so", () => {
  const dir = project();
  const s = JSON.parse(fixture("settings-4.2.1.json"));
  delete s.env.DOS_APES_VERSION;
  const text = JSON.stringify(s, null, 2);
  write(dir, ".claude/settings.json", text);
  const out = install(dir, []);
  assert.strictEqual(read(dir, ".claude/settings.json"), text);
  assert.ok(/guard-evidence-files\.sh.*not added/.test(out), out);
});

test("a settings.json already at this version is not rewritten", () => {
  const dir = project();
  install(dir, []);
  const file = path.join(dir, ".claude", "settings.json");
  const before = fs.readFileSync(file, "utf8");
  const old = new Date(Date.now() - 3600 * 1000);
  fs.utimesSync(file, old, old);
  install(dir, []);
  assert.strictEqual(fs.readFileSync(file, "utf8"), before);
  assert.ok(Math.abs(fs.statSync(file).mtimeMs - old.getTime()) < 2000, "the file was written again");
});

test("--dry-run on a claude install prints the upgrade and writes nothing", () => {
  const dir = project();
  const before = fixture("settings-4.2.1.json");
  write(dir, ".claude/settings.json", before);
  const out = install(dir, ["--dry-run"]);
  assert.strictEqual(read(dir, ".claude/settings.json"), before);
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), [".claude", ".git"]);
  assert.ok(/stop-delivery-gate\.js/.test(out), out);
});

test("--no-hooks upgrades no hooks: the scripts they run are not installed", () => {
  const dir = project();
  const before = fixture("settings-4.2.1.json");
  write(dir, ".claude/settings.json", before);
  install(dir, ["--no-hooks"]);
  assert.strictEqual(read(dir, ".claude/settings.json"), before);
});

console.log("the shipped history");

test("bin/hook-history.json holds every release from 4.2.0 up to the one before this", () => {
  const history = JSON.parse(fs.readFileSync(path.join(__dirname, "hook-history.json"), "utf8"));
  const current = require("../package.json").version;
  const key = (v) => v.split(".").map((n) => n.padStart(6, "0")).join(".");
  const changelog = fs.readFileSync(path.join(__dirname, "..", "CHANGELOG.md"), "utf8");
  const released = [...changelog.matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)].map((m) => m[1])
    .filter((v) => key(v) >= key("4.2.0") && key(v) < key(current));
  assert.ok(released.length >= 3, `CHANGELOG versions found: ${released}`);
  for (const v of released) {
    assert.ok(history.versions.includes(v),
      `${v} is not in bin/hook-history.json: run node tools/build-hook-history.js (with the release tags fetched) and commit the result`);
  }
});

for (const dir of tmpRoots) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* best effort */ }
}
console.log(`\nhook-upgrade: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
