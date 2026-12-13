"use strict";
//
// cli.test.js — tests for the installer's settings customization: install-time
// Skill-rule generation (M-0001 AC #2), static-list fallback, and version
// stamping. Hand-rolled runner so we don't pull in a test framework (CLI must
// remain zero-dep — and the rest of the framework follows suit).
//
// Run:  node bin/cli.test.js
//

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { generateSkillRules, customizeSettings, unpatchWindowsHooks } = require("./cli.js");
const { version: PKG_VERSION } = require("../package.json");

const REPO_ROOT = path.join(__dirname, "..");
const REAL_FRAMEWORK_DIR = path.join(REPO_ROOT, "framework");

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

function group(name, fn) {
  process.stdout.write(`\n${name}\n`);
  fn();
}

// ─── Fixture helpers ─────────────────────────────────────────────────────────

const tmpRoots = [];

function makeFixtureFrameworkDir({ commands = [], skills = [], settings } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dos-apes-cli-test-"));
  tmpRoots.push(root);
  fs.mkdirSync(path.join(root, "commands"));
  fs.mkdirSync(path.join(root, "skills"));
  for (const name of commands) {
    fs.writeFileSync(path.join(root, "commands", name), "# fixture command\n");
  }
  for (const name of skills) {
    fs.writeFileSync(path.join(root, "skills", name), "# fixture skill\n");
  }
  if (settings !== undefined) {
    fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify(settings, null, 2));
  }
  return root;
}

function baseFixtureSettings() {
  return {
    permissions: {
      allow: [
        "Skill(stale-command)",
        "Skill(stale-command *)",
        "Skill(stale-skill)",
        "Bash(git status *)",
        "Bash(npm test *)",
      ],
      ask: ["Bash(git push *)"],
      deny: ["Bash(npm publish)"],
    },
    env: {
      DOS_APES_FRAMEWORK: "true",
      DOS_APES_VERSION: "0.0.0-template",
    },
  };
}

function cleanupFixtures() {
  for (const root of tmpRoots) {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// ─── generateSkillRules ──────────────────────────────────────────────────────

group("generateSkillRules", () => {
  test("commands get exact + args pair; skills get exact only", () => {
    const dir = makeFixtureFrameworkDir({
      commands: ["apes-build.md"],
      skills: ["testing.md"],
    });
    const rules = generateSkillRules(path.join(dir, "commands"), path.join(dir, "skills"));
    assert.deepStrictEqual(rules, [
      "Skill(apes-build)",
      "Skill(apes-build *)",
      "Skill(testing)",
    ]);
  });

  test("names are sorted alphabetically within each group", () => {
    const dir = makeFixtureFrameworkDir({
      commands: ["apes-fix.md", "apes-build.md"],
      skills: ["testing.md", "backend.md"],
    });
    const rules = generateSkillRules(path.join(dir, "commands"), path.join(dir, "skills"));
    assert.deepStrictEqual(rules, [
      "Skill(apes-build)",
      "Skill(apes-build *)",
      "Skill(apes-fix)",
      "Skill(apes-fix *)",
      "Skill(backend)",
      "Skill(testing)",
    ]);
  });

  test("README.md is excluded regardless of case; non-md files ignored", () => {
    const dir = makeFixtureFrameworkDir({
      commands: ["apes-build.md", "notes.txt"],
      skills: ["README.md", "readme.md", "testing.md", "helper.sh"],
    });
    const rules = generateSkillRules(path.join(dir, "commands"), path.join(dir, "skills"));
    assert.deepStrictEqual(rules, [
      "Skill(apes-build)",
      "Skill(apes-build *)",
      "Skill(testing)",
    ]);
  });

  test("missing directories yield an empty list (fallback signal)", () => {
    const rules = generateSkillRules(
      path.join(os.tmpdir(), "dos-apes-does-not-exist-a"),
      path.join(os.tmpdir(), "dos-apes-does-not-exist-b")
    );
    assert.deepStrictEqual(rules, []);
  });

  test("generated rules from the real framework match the static list in settings.json (drift guard)", () => {
    const generated = generateSkillRules(
      path.join(REAL_FRAMEWORK_DIR, "commands"),
      path.join(REAL_FRAMEWORK_DIR, "skills")
    );
    const shipped = JSON.parse(
      fs.readFileSync(path.join(REAL_FRAMEWORK_DIR, "settings.json"), "utf8")
    );
    const staticSkillRules = shipped.permissions.allow.filter((r) => r.startsWith("Skill("));
    assert.deepStrictEqual(
      generated,
      staticSkillRules,
      "framework/settings.json static Skill rules have drifted from the command/skill inventory — regenerate the static fallback list"
    );
  });
});

// ─── customizeSettings ───────────────────────────────────────────────────────

group("customizeSettings", () => {
  test("replaces static Skill rules with generated ones, preserving non-Skill rules and order", () => {
    const dir = makeFixtureFrameworkDir({
      commands: ["apes-build.md"],
      skills: ["testing.md"],
      settings: baseFixtureSettings(),
    });
    const out = JSON.parse(customizeSettings({}, dir));
    assert.deepStrictEqual(out.permissions.allow, [
      "Skill(apes-build)",
      "Skill(apes-build *)",
      "Skill(testing)",
      "Bash(git status *)",
      "Bash(npm test *)",
    ]);
    // ask/deny untouched
    assert.deepStrictEqual(out.permissions.ask, ["Bash(git push *)"]);
    assert.deepStrictEqual(out.permissions.deny, ["Bash(npm publish)"]);
  });

  test("a newly added skill file auto-enrolls without touching the static list", () => {
    const dir = makeFixtureFrameworkDir({
      commands: ["apes-build.md", "apes-new-thing.md"],
      skills: ["testing.md"],
      settings: baseFixtureSettings(),
    });
    const out = JSON.parse(customizeSettings({}, dir));
    assert.ok(out.permissions.allow.includes("Skill(apes-new-thing)"));
    assert.ok(out.permissions.allow.includes("Skill(apes-new-thing *)"));
  });

  test("keeps the static Skill rules when enumeration comes up empty (fallback)", () => {
    const dir = makeFixtureFrameworkDir({
      commands: [],
      skills: [],
      settings: baseFixtureSettings(),
    });
    const out = JSON.parse(customizeSettings({}, dir));
    assert.deepStrictEqual(out.permissions.allow, baseFixtureSettings().permissions.allow);
  });

  test("stamps DOS_APES_VERSION from package.json", () => {
    const dir = makeFixtureFrameworkDir({
      commands: ["apes-build.md"],
      skills: [],
      settings: baseFixtureSettings(),
    });
    const out = JSON.parse(customizeSettings({}, dir));
    assert.strictEqual(out.env.DOS_APES_VERSION, PKG_VERSION);
    assert.strictEqual(out.env.DOS_APES_FRAMEWORK, "true");
  });

  test("strips v1 artifacts (contextFiles, _comment)", () => {
    const settings = baseFixtureSettings();
    settings.contextFiles = ["OLD.md"];
    settings._comment = "v1 leftover";
    const dir = makeFixtureFrameworkDir({
      commands: ["apes-build.md"],
      skills: [],
      settings,
    });
    const out = JSON.parse(customizeSettings({}, dir));
    assert.strictEqual(out.contextFiles, undefined);
    assert.strictEqual(out._comment, undefined);
  });

  test("appends cloud CLI rule for the chosen deploy target after generation", () => {
    const dir = makeFixtureFrameworkDir({
      commands: ["apes-build.md"],
      skills: [],
      settings: baseFixtureSettings(),
    });
    const out = JSON.parse(customizeSettings({ deployTarget: "gcp" }, dir));
    assert.ok(out.permissions.allow.includes("Bash(gcloud *)"));
    assert.ok(out.permissions.allow.includes("Skill(apes-build)"));
  });

  test("missing settings.json template falls back to defaults", () => {
    const dir = makeFixtureFrameworkDir({ commands: ["apes-build.md"], skills: [] });
    const out = JSON.parse(customizeSettings({}, dir));
    assert.deepStrictEqual(out, { permissions: {}, hooks: {} });
  });

  test("settings README ships beside the policy and covers its required topics", () => {
    const readme = fs
      .readFileSync(path.join(REAL_FRAMEWORK_DIR, "settings.README.md"), "utf8")
      .replace(/\s+/g, " ");
    for (const topic of [
      "deny → ask → allow",
      "phase tags",
      "never one without the other",
      "guard-forbidden-commands.sh",
      "rephrase",
      "CLAUDE_CODE_GIT_BASH_PATH",
    ]) {
      assert.ok(readme.includes(topic), `settings.README.md missing required topic: ${topic}`);
    }
  });

  test("real framework settings customize cleanly and keep the full allow policy", () => {
    const out = JSON.parse(customizeSettings({}, REAL_FRAMEWORK_DIR));
    // Skill rules present and generated
    assert.ok(out.permissions.allow.includes("Skill(apes-build)"));
    assert.ok(out.permissions.allow.includes("Skill(testing)"));
    // Non-Skill policy intact
    assert.ok(out.permissions.allow.includes("Bash(git checkout -b *)"));
    assert.ok(out.permissions.deny.includes("Bash(npm publish)"));
    assert.ok(out.permissions.ask.includes("Bash(git push *)"));
    // L8 iter-2 regression: no blanket npm run — package scripts are
    // arbitrary code, so `npm run publish` must prompt, not pass
    assert.ok(!out.permissions.allow.includes("Bash(npm run *)"));
    assert.ok(out.permissions.allow.includes("Bash(npm run build)"));
    // Version stamped from package.json
    assert.strictEqual(out.env.DOS_APES_VERSION, PKG_VERSION);
  });
});

// ─── unpatchWindowsHooks ─────────────────────────────────────────────────────
// Claude Code runs hook commands through Git Bash natively on Windows; the
// retired run-hook.cmd rewrite silently broke every hook. These cover the
// reverse migration for previously-patched installs.

group("unpatchWindowsHooks", () => {
  test("restores the script form to bash scripts/*.sh", () => {
    const settings = {
      hooks: {
        PreToolUse: [{ matcher: "Bash", hooks: [
          { type: "command", command: "scripts\\run-hook.cmd scripts/guard-forbidden-commands.sh", timeout: 10 },
        ]}],
      },
    };
    assert.strictEqual(unpatchWindowsHooks(settings), true);
    assert.strictEqual(
      settings.hooks.PreToolUse[0].hooks[0].command,
      "bash scripts/guard-forbidden-commands.sh"
    );
  });

  test("restores the inline -c form with quotes unescaped", () => {
    const settings = {
      hooks: {
        SessionStart: [{ hooks: [
          { type: "command", command: 'scripts\\run-hook.cmd -c "echo \\"hi\\" && cat x | head -5"' },
        ]}],
      },
    };
    assert.strictEqual(unpatchWindowsHooks(settings), true);
    assert.strictEqual(
      settings.hooks.SessionStart[0].hooks[0].command,
      'echo "hi" && cat x | head -5'
    );
  });

  test("leaves unpatched settings untouched and reports no change", () => {
    const settings = {
      hooks: {
        PreToolUse: [{ matcher: "Bash", hooks: [
          { type: "command", command: "bash scripts/guard-forbidden-commands.sh" },
        ]}],
      },
    };
    assert.strictEqual(unpatchWindowsHooks(settings), false);
    assert.strictEqual(
      settings.hooks.PreToolUse[0].hooks[0].command,
      "bash scripts/guard-forbidden-commands.sh"
    );
  });

  test("customizeSettings output contains no run-hook.cmd on any platform", () => {
    const out = customizeSettings({}, REAL_FRAMEWORK_DIR);
    assert.ok(!out.includes("run-hook.cmd"), "hook commands must ship in bash form");
    // M-0015 A3: the two guards go through the hook runner; the other hooks
    // keep the plain bash form.
    assert.ok(out.includes("node scripts/run-hook.js --blocking scripts/guard-forbidden-commands.sh"));
    assert.ok(out.includes("node scripts/run-hook.js --blocking scripts/guard-main-branch.sh"));
    assert.ok(!out.includes("bash scripts/guard-"), "no guard is launched through a bare `bash`");
    assert.ok(out.includes("bash scripts/hook-typecheck.sh"));
  });
});

// ─── Installer — shell scripts are written with LF (M-0018 A5) ───────────────
// Defense in depth behind .gitattributes and the publish gate: whatever line
// endings a *.sh file has in the package, the installed copy has LF. bash on
// macOS and Linux cannot run a CRLF script.

group("installer — *.sh is written with LF whatever the source has (M-0018 A5)", () => {
  const { copyDir } = require("./cli.js");
  const CRLF_SH = "#!/usr/bin/env bash\r\nset -e\r\nif true; then\r\n  exit 0\r\nfi\r\n";
  const LF_SH = CRLF_SH.replace(/\r\n/g, "\n");

  function fixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dos-apes-cli-eol-"));
    tmpRoots.push(root);
    const src = path.join(root, "src");
    fs.mkdirSync(path.join(src, "nested"), { recursive: true });
    fs.writeFileSync(path.join(src, "guard.sh"), CRLF_SH);
    fs.writeFileSync(path.join(src, "nested", "deep.sh"), CRLF_SH);
    fs.writeFileSync(path.join(src, "clean.sh"), LF_SH);
    fs.writeFileSync(path.join(src, "helper.js"), "// a\r\n// b\r\n");
    fs.writeFileSync(path.join(src, "blob.bin"), Buffer.from([0x00, 0x0d, 0x0a, 0xff]));
    const dest = path.join(root, "dest");
    const count = copyDir(src, dest, "scripts");
    return { dest, count };
  }

  test("a CRLF .sh source is installed with LF and no CR byte", () => {
    const { dest, count } = fixture();
    assert.strictEqual(count, 5);
    for (const rel of ["guard.sh", path.join("nested", "deep.sh")]) {
      const out = fs.readFileSync(path.join(dest, rel));
      assert.ok(!out.includes(0x0d), `${rel} still contains a CR byte`);
      assert.strictEqual(out.toString("utf8"), LF_SH, rel);
    }
  });

  test("an LF .sh source is copied byte for byte", () => {
    const { dest } = fixture();
    assert.strictEqual(fs.readFileSync(path.join(dest, "clean.sh"), "utf8"), LF_SH);
  });

  test("files that are not *.sh are copied byte for byte", () => {
    const { dest } = fixture();
    assert.strictEqual(fs.readFileSync(path.join(dest, "helper.js"), "utf8"), "// a\r\n// b\r\n");
    assert.deepStrictEqual([...fs.readFileSync(path.join(dest, "blob.bin"))], [0x00, 0x0d, 0x0a, 0xff]);
  });

  test("bash runs the installed copy of a CRLF source", () => {
    const { spawnSync } = require("child_process");
    const { dest } = fixture();
    const res = spawnSync("bash", [path.join(dest, "guard.sh").split(path.sep).join("/")], { encoding: "utf8" });
    if (res.error) return; // no bash on this machine: the byte checks above stand
    assert.strictEqual(res.status, 0, res.stderr);
  });
});

// ─── packaging drift guard ───────────────────────────────────────────────────
// Second defensive layer next to the per-directory `*.test.js` .npmignore
// files: those cover bin/, framework/lib/, framework/scripts/, while this
// catches leaks from directory-whitelisted `files` entries (framework/
// commands|skills|ci, assets) and any future drift in either mechanism.

group("packaging (npm pack --dry-run --json)", () => {
  const { spawnSync } = require("child_process");
  const res = spawnSync("npm pack --dry-run --json", {
    cwd: REPO_ROOT,
    shell: true,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  let shipped = null;
  try {
    shipped = JSON.parse(res.stdout)[0].files.map((f) => f.path.replace(/\\/g, "/"));
  } catch (_) {
    // fall through — the first test below reports the failure
  }

  test("npm pack --dry-run --json parses", () => {
    assert.ok(Array.isArray(shipped), `npm pack failed: ${res.stderr || res.stdout}`);
  });
  if (!Array.isArray(shipped)) return;

  test("no *.test.js ships in the tarball", () => {
    const leaked = shipped.filter((p) => /\.test\.js$/.test(p));
    assert.deepStrictEqual(leaked, [], `test files leaked into the tarball: ${leaked.join(", ")}`);
  });

  test("nothing from _planning/ ships", () => {
    const leaked = shipped.filter((p) => p.startsWith("_planning/"));
    assert.deepStrictEqual(leaked, []);
  });

  test("nothing from .github/ ships (this repository's own CI is not framework/ci/ — M-0015 B2)", () => {
    const leaked = shipped.filter((p) => p.startsWith(".github/"));
    assert.deepStrictEqual(leaked, []);
    assert.ok(shipped.some((p) => p.startsWith("framework/ci/")), "the shipped workflows are still there");
  });

  test("no fixtures/ path ships (allowed-tools guard fixtures are repo-only)", () => {
    const leaked = shipped.filter((p) => p.includes("fixtures/"));
    assert.deepStrictEqual(leaked, [], `fixtures leaked into the tarball: ${leaked.join(", ")}`);
  });

  test("cli, guard script, hook runner, and settings ship", () => {
    for (const required of [
      "bin/cli.js",
      "framework/scripts/guard-forbidden-commands.sh",
      "framework/scripts/guard-main-branch.sh",
      "framework/scripts/run-hook.js",
      "framework/settings.json",
      "framework/settings.README.md",
    ]) {
      assert.ok(shipped.includes(required), `missing from tarball: ${required}`);
    }
  });

  test("every production file enumerated in the files whitelist ships", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
    const explicit = pkg.files.filter((f) => !f.endsWith("/") && !/\.test\.js$/.test(f));
    const missing = explicit.filter((f) => !shipped.includes(f));
    assert.deepStrictEqual(missing, [], `whitelisted files missing from tarball: ${missing.join(", ")}`);
  });

  test("every scripts/*.js|sh invoked by shipped command/skill bodies ships (reverse whitelist check — M-0004 AC-8)", () => {
    // Bodies reference helpers as `scripts/<name>.<ext>` (the installer
    // copies framework/scripts/ -> scripts/), so every such reference that
    // exists in framework/scripts/ must ship — a body invoking a helper
    // the whitelist omits breaks every fresh install at runtime (the
    // M-0003 AC-4 helper gap; M-0004 ledger 2026-07-13). References to
    // scripts that do NOT exist in framework/scripts/ are user-project
    // illustrations and are skipped.
    const invoked = new Set();
    for (const dir of ["framework/commands", "framework/skills"]) {
      for (const f of fs.readdirSync(path.join(REPO_ROOT, dir))) {
        if (!f.endsWith(".md")) continue;
        const text = fs.readFileSync(path.join(REPO_ROOT, dir, f), "utf8");
        for (const m of text.matchAll(/scripts\/([a-z0-9.-]+\.(?:js|sh))\b/g)) {
          if (fs.existsSync(path.join(REPO_ROOT, "framework", "scripts", m[1]))) {
            invoked.add(`framework/scripts/${m[1]}`);
          }
        }
      }
    }
    const missing = [...invoked].filter((p) => !shipped.includes(p)).sort();
    assert.deepStrictEqual(missing, [],
      `body-invoked scripts missing from the tarball (files whitelist gap): ${missing.join(", ")}`);
  });

  test("no file npm would pack contains a CR byte (M-0018 A1)", () => {
    // npm packs the bytes that are on disk. Packages up to 4.2.0 were published
    // from a Windows checkout whose files git had converted to CRLF, and
    // bash on macOS and Linux cannot run a CRLF script. The file set is the
    // one npm reports, the same one the checks above use.
    const withCr = shipped.filter((p) => fs.readFileSync(path.join(REPO_ROOT, p)).includes(0x0d)).sort();
    assert.deepStrictEqual(withCr, [],
      `${withCr.length} of ${shipped.length} packed files contain a CR byte:\n  ${withCr.join("\n  ")}`);
  });
});

// ─── Installer — L8 config across a default change (M-0008) ──────────────────
//
// Changing the shipped reviewer default must reach new installations only. A
// project that already has .dos-apes/codex-review-config.json — selecting any
// model — keeps it byte-for-byte across a reinstall.

group("installer — L8 config (M-0008)", () => {
  const { spawnSync } = require("child_process");
  const CLI = path.join(__dirname, "cli.js");
  const TEMPLATE = path.join(REAL_FRAMEWORK_DIR, "templates", "codex-review-config.json");

  function install() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dos-apes-cli-l8-"));
    tmpRoots.push(dir);
    spawnSync("git", ["init", "-q"], { cwd: dir });
    return dir;
  }

  function runInstaller(dir) {
    const res = spawnSync(process.execPath,
      [CLI, "--local", "--yes", "--greenfield", "--no-ci"],
      { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120000 });
    assert.strictEqual(res.status, 0, `installer failed: ${res.stderr || res.stdout}`);
  }

  test("a fresh install receives the shipped template unchanged", () => {
    const dir = install();
    runInstaller(dir);
    const installed = path.join(dir, ".dos-apes", "codex-review-config.json");
    assert.ok(fs.readFileSync(installed).equals(fs.readFileSync(TEMPLATE)),
      "installed config must be the template, byte for byte");
  });

  test("an existing config selecting another model is left byte-identical", () => {
    const dir = install();
    const cfgDir = path.join(dir, ".dos-apes");
    fs.mkdirSync(cfgDir);
    const existing = Buffer.from(
      '{\n  "enabled": true,\n  "model": "gpt-5.5",\n  "reasoning_effort": "medium"\n}\n');
    fs.writeFileSync(path.join(cfgDir, "codex-review-config.json"), existing);
    runInstaller(dir);
    assert.ok(fs.readFileSync(path.join(cfgDir, "codex-review-config.json")).equals(existing),
      "the installer must never rewrite a project's existing L8 config");
  });
});

// ─── Installer — project config (M-0014 A4) ──────────────────────────────────
//
// .dos-apes/project-config.json names the integration branch. A new install
// gets the template ("main"); an existing file is never rewritten; the
// installer asks no question about it.

group("installer — project config (M-0014 A4)", () => {
  const { spawnSync } = require("child_process");
  const CLI = path.join(__dirname, "cli.js");
  const TEMPLATE = path.join(REAL_FRAMEWORK_DIR, "templates", "project-config.json");

  function install() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dos-apes-cli-pc-"));
    tmpRoots.push(dir);
    spawnSync("git", ["init", "-q"], { cwd: dir });
    return dir;
  }

  function runInstaller(dir) {
    const res = spawnSync(process.execPath,
      [CLI, "--local", "--yes", "--greenfield", "--no-ci"],
      { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120000 });
    assert.strictEqual(res.status, 0, `installer failed: ${res.stderr || res.stdout}`);
    return res;
  }

  test("the shipped template sets integration_branch to \"main\", language to \"en-US\", and nothing else", () => {
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(TEMPLATE, "utf8")), { integration_branch: "main", language: "en-US" });
  });

  // ── M-0020 F: the language setting ──
  const cli = require("./cli.js");
  const BRAIN_CONFIG = { projectName: "p", packageManager: "npm" };
  const EN_US_LINE = "**Language:** US English only, in user-facing text, code names, comments, missions and docs.";
  const languageLines = (text) => text.split("\n").filter((l) => /^\*\*Language:\*\*/.test(l));

  test("language en-US: the brain file gains exactly one line, the US English rule", () => {
    for (const runtime of ["claude", "agy"]) {
      const withIt = cli.generateBrainFile({ ...BRAIN_CONFIG, language: "en-US" }, runtime);
      assert.deepStrictEqual(languageLines(withIt), [EN_US_LINE]);
      const without = cli.generateBrainFile(BRAIN_CONFIG, runtime);
      assert.strictEqual(withIt.split("\n").filter((l) => l !== EN_US_LINE).join("\n").replace(/\n\n\n/, "\n\n"), without);
    }
  });

  test("another language value: the one line names that language", () => {
    const text = cli.generateBrainFile({ ...BRAIN_CONFIG, language: "fr-FR" }, "claude");
    assert.deepStrictEqual(languageLines(text),
      ["**Language:** fr-FR only, in user-facing text, comments, missions and docs."]);
    assert.ok(!/US English/.test(text));
  });

  test("language null or absent: no line", () => {
    const base = cli.generateBrainFile(BRAIN_CONFIG, "claude");
    assert.deepStrictEqual(languageLines(base), []);
    for (const language of [null, undefined, "", "   ", 7, "two\nlines"]) {
      assert.strictEqual(cli.generateBrainFile({ ...BRAIN_CONFIG, language }, "claude"), base, JSON.stringify(language));
    }
  });

  test("a new install writes the en-US line; a project config without language gets none", () => {
    const fresh = install();
    runInstaller(fresh);
    assert.deepStrictEqual(languageLines(fs.readFileSync(path.join(fresh, "CLAUDE.md"), "utf8")), [EN_US_LINE]);

    const older = install();
    fs.mkdirSync(path.join(older, ".dos-apes"), { recursive: true });
    fs.writeFileSync(path.join(older, ".dos-apes", "project-config.json"), '{\n  "integration_branch": "develop"\n}\n');
    runInstaller(older);
    assert.deepStrictEqual(languageLines(fs.readFileSync(path.join(older, "CLAUDE.md"), "utf8")), []);
    assert.strictEqual(fs.readFileSync(path.join(older, ".dos-apes", "project-config.json"), "utf8"),
      '{\n  "integration_branch": "develop"\n}\n', "an existing project config must not be rewritten");

    const french = install();
    fs.mkdirSync(path.join(french, ".dos-apes"), { recursive: true });
    fs.writeFileSync(path.join(french, ".dos-apes", "project-config.json"), '{ "language": "fr-FR" }\n');
    runInstaller(french);
    assert.deepStrictEqual(languageLines(fs.readFileSync(path.join(french, "CLAUDE.md"), "utf8")),
      ["**Language:** fr-FR only, in user-facing text, comments, missions and docs."]);
  });

  test("an agy-only install writes the en-US line to GEMINI.md", () => {
    const dir = install();
    const res = spawnSync(process.execPath, [CLI, "--local", "--yes", "--greenfield", "--no-ci", "--runtime", "agy"],
      { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120000 });
    assert.strictEqual(res.status, 0, res.stderr || res.stdout);
    assert.deepStrictEqual(languageLines(fs.readFileSync(path.join(dir, "GEMINI.md"), "utf8")), [EN_US_LINE]);
  });

  test("an existing brain file is never rewritten", () => {
    const dir = install();
    fs.writeFileSync(path.join(dir, "CLAUDE.md"), "# mine\n");
    runInstaller(dir);
    assert.strictEqual(fs.readFileSync(path.join(dir, "CLAUDE.md"), "utf8"), "# mine\n");
  });

  test("a fresh install receives the template unchanged", () => {
    const dir = install();
    runInstaller(dir);
    const installed = path.join(dir, ".dos-apes", "project-config.json");
    assert.ok(fs.existsSync(installed), "project-config.json was not installed");
    assert.ok(fs.readFileSync(installed).equals(fs.readFileSync(TEMPLATE)),
      "installed project config must be the template, byte for byte");
  });

  test("an existing project config is left byte-identical", () => {
    const dir = install();
    const cfgDir = path.join(dir, ".dos-apes");
    fs.mkdirSync(cfgDir);
    const existing = Buffer.from('{\n  "integration_branch": "develop"\n}\n');
    fs.writeFileSync(path.join(cfgDir, "project-config.json"), existing);
    runInstaller(dir);
    assert.ok(fs.readFileSync(path.join(cfgDir, "project-config.json")).equals(existing),
      "the installer must never rewrite a project's existing project config");
  });

  test("the installed lib reads the installed config", () => {
    const dir = install();
    runInstaller(dir);
    const lib = require(path.join(dir, "lib", "project-config.js"));
    assert.deepStrictEqual(lib.readIntegrationBranch(dir), { branch: "main", configured: true });
  });

  test("the installer asks no integration-branch question", () => {
    const src = fs.readFileSync(CLI, "utf8");
    const asks = src.split(/\r?\n/).filter((l) => /\bask(Choice|MultiChoice)?\(/.test(l) && /integration/i.test(l));
    assert.deepStrictEqual(asks, []);
  });

  test("the lib and the template are in the package files whitelist", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
    for (const f of ["framework/lib/project-config.js", "framework/templates/project-config.json"]) {
      assert.ok(pkg.files.includes(f), `missing from files: ${f}`);
    }
  });
});

// ─── Installer — review policy (M-0020 B1) ───────────────────────────────────
//
// .dos-apes/review-policy.json is the project's: written when absent, never
// overwritten. .dos-apes/framework-files.json is the framework's: the list of
// installed files a mission may not change without a person seeing it,
// rewritten on every install.

group("installer — review policy (M-0020 B1)", () => {
  const { spawnSync } = require("child_process");
  const CLI = path.join(__dirname, "cli.js");
  const cli = require("./cli.js");
  const TEMPLATE = path.join(REAL_FRAMEWORK_DIR, "templates", "review-policy.json");

  function runInstaller(extra = [], dir) {
    if (!dir) {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "dos-apes-cli-rp-"));
      tmpRoots.push(dir);
      spawnSync("git", ["init", "-q"], { cwd: dir });
    }
    const res = spawnSync(process.execPath,
      [CLI, "--local", "--yes", "--greenfield", "--no-ci", ...extra],
      { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120000 });
    assert.strictEqual(res.status, 0, `installer failed: ${res.stderr || res.stdout}`);
    return dir;
  }

  test("a fresh install receives the policy template unchanged: owner mode", () => {
    const dir = runInstaller();
    const installed = path.join(dir, ".dos-apes", "review-policy.json");
    assert.ok(fs.readFileSync(installed).equals(fs.readFileSync(TEMPLATE)));
    assert.strictEqual(JSON.parse(fs.readFileSync(installed, "utf8")).adjudication.mode, "owner");
  });

  test("an existing policy is left byte-identical", () => {
    const dir = runInstaller();
    const file = path.join(dir, ".dos-apes", "review-policy.json");
    const existing = Buffer.from('{ "adjudication": { "mode": "delegate" } }\n');
    fs.writeFileSync(file, existing);
    runInstaller([], dir);
    assert.ok(fs.readFileSync(file).equals(existing), "the installer rewrote a project's review policy");
  });

  test("framework-files.json lists every installed script and library file, and is refreshed", () => {
    const dir = runInstaller();
    const file = path.join(dir, ".dos-apes", "framework-files.json");
    const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
    const installed = [
      ...fs.readdirSync(path.join(dir, "scripts"), { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile()).map((e) => path.relative(dir, path.join(e.parentPath || e.path, e.name)).split(path.sep).join("/")),
      ...fs.readdirSync(path.join(dir, "lib")).map((f) => `lib/${f}`),
    ];
    assert.ok(installed.length > 40, `only ${installed.length} installed files found`);
    for (const rel of installed) assert.ok(manifest.files.includes(rel), `${rel} is installed but not listed`);
    assert.ok(manifest.files.includes(".claude/settings.json"));
    assert.ok(!manifest.files.includes(".agents/hooks.json"), "agy was not installed");
    assert.deepStrictEqual(manifest, cli.frameworkFileManifest({ runtimeIds: ["claude"] }));

    fs.writeFileSync(file, '{ "files": [] }\n');
    runInstaller([], dir);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, "utf8")), manifest, "the list was not refreshed");
  });

  test("an agy install lists .agents/hooks.json; --no-hooks lists no script", () => {
    const agy = JSON.parse(fs.readFileSync(path.join(runInstaller(["--runtime", "agy"]), ".dos-apes", "framework-files.json"), "utf8"));
    assert.ok(agy.files.includes(".agents/hooks.json"));
    assert.ok(!agy.files.includes(".claude/settings.json"));
    const bare = JSON.parse(fs.readFileSync(path.join(runInstaller(["--no-hooks"]), ".dos-apes", "framework-files.json"), "utf8"));
    assert.deepStrictEqual(bare.files, [".claude/settings.json"]);
  });

  test("the policy library, its scripts and the template are in the package files whitelist", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
    for (const f of ["framework/lib/review-policy.js", "framework/templates/review-policy.json",
      "framework/scripts/escalation-check.js", "framework/scripts/adjudicate-delegate.js"]) {
      assert.ok(pkg.files.includes(f), `missing from files: ${f}`);
    }
  });
});

// ─── Installer — runtimes (M-0017 D) ─────────────────────────────────────────
//
// --runtime chooses which agent runtime(s) the install is for: claude (the
// default), agy (Google Antigravity's CLI), or both.
//
//   - A claude install must be what 4.1.1 wrote, plus two scripts. The 4.1.1
//     file list is a committed manifest (bin/fixtures/), because CI has no
//     history to check an old commit out of.
//   - An agy install writes every command and skill as
//     .agents/skills/<name>/SKILL.md, split under references/ when it would
//     pass Antigravity's 24,000-byte preload limit, plus GEMINI.md and
//     .agents/hooks.json.

group("installer — runtimes (M-0017 D)", () => {
  const { spawnSync } = require("child_process");
  const crypto = require("crypto");
  const cli = require("./cli.js");
  const runtimes = require("../framework/scripts/runtimes.js");
  const CLI = path.join(__dirname, "cli.js");
  const MANIFEST = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "install-4.1.1-manifest.json"), "utf8"));

  const MAX_BYTES = 24000;
  const MAX_PART_LINES = 700;
  const CALLOUT_FIRST_LINE = "> **Antigravity Runtime Mapping:**";
  const POINTER_FIRST_LINE = "> **This skill continues in other files.**";

  // The only paths a claude install may add to what 4.1.1 wrote.
  // M-0017: the adapter and the registry. M-0019 A: the verification runner,
  // the evidence-files guard and the default checks file. M-0020 A: the
  // findings helper the review scripts and the evidence packet share.
  // M-0020 B: the review policy library and its two scripts, the policy
  // file and the list of installed files.
  const ADDED_FOR_CLAUDE = [
    // M-0021 A: the disk check, its library and the closeout steps.
    "lib/disk.js",
    "lib/closeout.js",
    "scripts/check-disk.js",
    // M-0021 B: the resume brief.
    "lib/resume.js",
    "lib/review-findings.js",
    "lib/review-policy.js",
    "scripts/escalation-check.js",
    "scripts/adjudicate-delegate.js",
    // M-0020 C: the delivery check, its library and the Stop gate.
    "lib/delivery.js",
    "scripts/check-delivery.js",
    "scripts/stop-delivery-gate.js",
    ".dos-apes/review-policy.json",
    ".dos-apes/framework-files.json",
    "scripts/runtime-hook-adapter.js",
    "scripts/runtimes.js",
    "scripts/verify-run.js",
    "scripts/guard-evidence-files.sh",
    ".dos-apes/verification.json",
  ];
  // Files under .claude/ whose content differs from 4.1.1, and why:
  // M-0017 C2 documents the new `adjudicate` verb in both.
  // M-0019 A5: apes-build, apes-evidence, apes-verify and the testing and
  // evidence-packets skills run checks through verify-run.js and describe the
  // strict packet check; settings.json wires the evidence-files guard, allows
  // the runner and denies writes to the log and the output files.
  // M-0019 B: apes-codex-review and the cross-model-review skill name the
  // per-mission review paths.
  const CLAUDE_CONTENT_CHANGED = [
    ".claude/commands/apes-build.md",
    ".claude/commands/apes-codex-review.md",
    ".claude/commands/apes-evidence.md",
    ".claude/commands/apes-mission.md",
    ".claude/commands/apes-verify.md",
    ".claude/settings.README.md", // M-0019 P: the "Evidence files" section
    ".claude/settings.json",
    ".claude/skills/cross-model-review.md",
    ".claude/skills/evidence-packets.md",
    ".claude/skills/missions.md",
    ".claude/skills/testing.md",
    ".claude/skills/worktrees.md", // M-0021 A: disk check, closeout removal
  ];

  const sourceNames = (sub) => fs.readdirSync(path.join(REAL_FRAMEWORK_DIR, sub))
    .filter((f) => f.endsWith(".md") && f.toLowerCase() !== "readme.md")
    .map((f) => path.basename(f, ".md"))
    .sort();
  const COMMANDS = sourceNames("commands");
  const SKILLS = sourceNames("skills");
  const ALL = [...COMMANDS.map((n) => ({ name: n, kind: "command", dir: "commands" })),
    ...SKILLS.map((n) => ({ name: n, kind: "skill", dir: "skills" }))];

  function tmpDir(prefix) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tmpRoots.push(dir);
    return dir;
  }

  // install(args, { dir, env }) → { dir, res }. A new git repository unless
  // `dir` is given.
  function install(args, { dir, env } = {}) {
    if (!dir) {
      dir = tmpDir("dos-apes-cli-rt-");
      spawnSync("git", ["init", "-q"], { cwd: dir });
    }
    const res = spawnSync(process.execPath, [CLI, "--yes", "--greenfield", ...args], {
      cwd: dir,
      env: { ...process.env, ...(env || {}) },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 120000,
    });
    return { dir, res };
  }

  function installOk(args, opts) {
    const out = install(args, opts);
    assert.strictEqual(out.res.status, 0, `installer failed: ${out.res.stderr || out.res.stdout}`);
    return out.dir;
  }

  // Every file under dir, as sorted forward-slash relative paths. .git is
  // skipped. Test files and fixtures are skipped too: a source checkout
  // copies them, the npm package does not hold them.
  function tree(dir) {
    const out = [];
    (function walk(d) {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, e.name);
        const rel = path.relative(dir, full).split(path.sep).join("/");
        if (rel === ".git") continue;
        if (e.isDirectory()) walk(full);
        else if (!/\.test\.js$/.test(rel) && !rel.includes("/fixtures/")) out.push(rel);
      }
    })(dir);
    return out.sort();
  }

  const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), "utf8");
  const lf = (text) => text.replace(/\r\n/g, "\n");
  const sha = (text) => crypto.createHash("sha256").update(lf(text)).digest("hex");
  const bytes = (text) => Buffer.byteLength(text, "utf8");
  // Files that carry the install directory's name or today's date.
  // .dos-apes/framework-files.json lists the hook file of each runtime
  // installed, so it differs between a claude and a dual install (M-0020 B1).
  const VARIES = [".planning/MEMORY.md", ".planning/PROJECT.md", "CLAUDE.md", "GEMINI.md", ".dos-apes/framework-files.json"];

  function frontmatterOf(text) {
    const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
    assert.ok(m, "no frontmatter block at the top");
    const fields = {};
    for (const line of m[1].split("\n")) {
      const kv = /^([A-Za-z_-]+):\s*(.*)$/.exec(line);
      assert.ok(kv, `frontmatter line is not key: value — ${JSON.stringify(line)}`);
      fields[kv[1]] = /^"/.test(kv[2]) ? JSON.parse(kv[2]) : kv[2];
    }
    return { fields, raw: m[0], rest: text.slice(m[0].length) };
  }

  // Take the callout and the pointer off the top of what follows the
  // frontmatter. Each is a block of "> " lines introduced by a blank line.
  function stripHeader(rest) {
    let callout = null;
    let pointer = null;
    for (;;) {
      const m = /^\n((?:>.*\n)+)/.exec(rest);
      if (!m) break;
      if (m[1].startsWith(CALLOUT_FIRST_LINE) && callout === null && pointer === null) callout = m[1];
      else if (m[1].startsWith(POINTER_FIRST_LINE) && pointer === null) pointer = m[1];
      else break;
      rest = rest.slice(m[0].length);
    }
    return { callout, pointer, body: rest };
  }

  // The source's body (what follows its frontmatter), transformed the way the
  // brief says, written here independently of the installer.
  function expectedBody(source, { agyOnly }) {
    let body = lf(source).replace(/^---\n[\s\S]*?\n---\n/, "");
    body = body.replace(/\.claude\/skills\/([A-Za-z0-9_-]+)\.md/g, ".agents/skills/$1/SKILL.md");
    if (agyOnly) body = body.replace(/\bCLAUDE\.md\b/g, "GEMINI.md");
    return body;
  }

  // Read one emitted skill from disk: SKILL.md and its parts, in order.
  function emitted(agyDir, name) {
    const skillDir = path.join(agyDir, "skills", name);
    const skill = fs.readFileSync(path.join(skillDir, "SKILL.md"), "utf8");
    const parts = [];
    const refs = path.join(skillDir, "references");
    if (fs.existsSync(refs)) {
      const names = fs.readdirSync(refs);
      for (let n = 2; n < 2 + names.length; n++) {
        const file = path.join(refs, `part-${n}.md`);
        assert.ok(fs.existsSync(file), `${name}: references/ holds ${names.join(", ")} — part-${n}.md is missing`);
        parts.push({ rel: `references/part-${n}.md`, text: fs.readFileSync(file, "utf8") });
      }
    }
    return { skill, parts };
  }

  // No fenced block may be left open at the end of a chunk.
  function fencesBalanced(text) {
    let open = null;
    for (const line of text.split("\n")) {
      const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
      if (!m) continue;
      if (open === null) open = m[1];
      else if (m[1][0] === open[0] && m[1].length >= open.length && m[2].trim() === "") open = null;
    }
    return open === null;
  }

  // ── argument handling ──

  test("--runtime values: registry keys, comma lists, and the alias both", () => {
    assert.deepStrictEqual(cli.resolveRuntimes(["--local", "--yes"]), null, "no --runtime given");
    assert.deepStrictEqual(cli.resolveRuntimes(["--runtime", "claude"]), ["claude"]);
    assert.deepStrictEqual(cli.resolveRuntimes(["--runtime", "agy"]), ["agy"]);
    assert.deepStrictEqual(cli.resolveRuntimes(["--runtime", "claude,agy"]), ["claude", "agy"]);
    assert.deepStrictEqual(cli.resolveRuntimes(["--runtime", "agy,claude"]), ["claude", "agy"]);
    assert.deepStrictEqual(cli.resolveRuntimes(["--runtime", "both"]), ["claude", "agy"]);
    assert.deepStrictEqual(cli.resolveRuntimes(["--runtime=agy"]), ["agy"]);
    assert.deepStrictEqual(cli.resolveRuntimes(["--runtime", " agy , agy "]), ["agy"]);
    for (const bad of [["--runtime", "cursor"], ["--runtime", "claude,cursor"], ["--runtime"], ["--runtime", ""],
      ["--runtime", "--yes"], ["--runtime", ","], ["--runtime", "both,cursor"], ["--runtime", "constructor"],
      ["--runtime", "agy", "--runtime", "claude"]]) {
      assert.throws(() => cli.resolveRuntimes(bad), /--runtime/, JSON.stringify(bad));
    }
  });

  test("an unknown --runtime exits 1 with an error and installs nothing", () => {
    for (const args of [["--runtime", "cursor"], ["--runtime"]]) {
      const { dir, res } = install(["--local", ...args]);
      assert.strictEqual(res.status, 1, res.stdout);
      assert.ok(/--runtime/.test(res.stderr), res.stderr);
      assert.ok(/claude, agy/.test(res.stderr), res.stderr);
      assert.deepStrictEqual(tree(dir), [], "files were written before the flag was refused");
    }
  });

  test("the interactive question offers claude first (the default), then agy, then both", () => {
    assert.deepStrictEqual(cli.RUNTIME_CHOICES.map((c) => c.value), ["claude", "agy", "both"]);
    const src = fs.readFileSync(CLI, "utf8");
    assert.ok(src.includes('"Which agent runtime will execute missions?"'));
    assert.ok(/--runtime/.test(spawnSync(process.execPath, [CLI, "--help"], { encoding: "utf8" }).stdout));
  });

  // ── claude: nothing changed but two added scripts ──

  const claudeDefault = installOk(["--local"]);
  const claudeExplicit = installOk(["--local", "--runtime", "claude"]);

  test("default install: the file set is 4.1.1's plus exactly the files added since", () => {
    const expected = [...Object.keys(MANIFEST.files), ...ADDED_FOR_CLAUDE].sort();
    assert.deepStrictEqual(tree(claudeDefault), expected);
  });

  test("--runtime claude writes the same files, with the same content, as the default", () => {
    assert.deepStrictEqual(tree(claudeExplicit), tree(claudeDefault));
    for (const rel of tree(claudeDefault)) {
      if (VARIES.includes(rel)) continue;
      assert.strictEqual(sha(read(claudeExplicit, rel)), sha(read(claudeDefault, rel)), rel);
    }
  });

  test("a claude install creates no .agents/ and no GEMINI.md", () => {
    for (const dir of [claudeDefault, claudeExplicit]) {
      assert.ok(!fs.existsSync(path.join(dir, ".agents")));
      assert.ok(!fs.existsSync(path.join(dir, "GEMINI.md")));
    }
  });

  test(".claude/ content is 4.1.1's, except the listed files and the version stamp", () => {
    const changed = [];
    for (const rel of Object.keys(MANIFEST.files).filter((p) => p.startsWith(".claude/"))) {
      let text = read(claudeDefault, rel);
      if (rel === ".claude/settings.json") {
        const settings = JSON.parse(text);
        assert.strictEqual(settings.env.DOS_APES_VERSION, PKG_VERSION);
        text = text.replace(`"DOS_APES_VERSION": "${PKG_VERSION}"`, `"DOS_APES_VERSION": "${MANIFEST.version}"`);
      }
      if (sha(text) !== MANIFEST.files[rel]) changed.push(rel);
    }
    assert.deepStrictEqual(changed.sort(), CLAUDE_CONTENT_CHANGED);
  });

  test("CLAUDE.md is byte-identical to 4.1.1's, version stamp and project name aside", () => {
    const text = read(claudeDefault, "CLAUDE.md")
      .split(path.basename(claudeDefault)).join(MANIFEST.install_dir_name)
      .split(`Framework v${PKG_VERSION}]`).join(`Framework v${MANIFEST.version}]`)
      // M-0020 F: a new install adds one language line (and its blank line).
      .replace("\n**Language:** US English only, in user-facing text, code names, comments, missions and docs.\n", "");
    assert.strictEqual(sha(text), MANIFEST.files["CLAUDE.md"]);
  });

  test("generateBrainFile is the one generator: claude output is what the installer wrote", () => {
    const config = {
      projectName: path.basename(claudeDefault), description: "", projectType: "greenfield",
      frontend: "", backend: "", database: "", styling: "", testing: "", deployment: "",
      packageManager: "npm", productDescription: "A web application", deployTarget: "docker",
      testingStrategy: ["localhost"], language: "en-US",
    };
    assert.strictEqual(cli.generateBrainFile(config, "claude"), read(claudeDefault, "CLAUDE.md"));
    const gemini = cli.generateBrainFile(config, "agy");
    assert.notStrictEqual(gemini, cli.generateBrainFile(config, "claude"));
    // The two differ only in the line that says who reads the file.
    const a = cli.generateBrainFile(config, "claude").split("\n");
    const b = gemini.split("\n");
    assert.strictEqual(a.length, b.length);
    const differing = a.map((line, i) => (line === b[i] ? null : i)).filter((i) => i !== null);
    assert.strictEqual(differing.length, 1, `lines that differ: ${differing.join(", ")}`);
    assert.ok(/Antigravity/.test(b[differing[0]]) && /Claude/.test(a[differing[0]]));
    assert.throws(() => cli.generateBrainFile(config, "cursor"), /unknown runtime/);
  });

  // ── agy ──

  const agy = installOk(["--local", "--runtime", "agy"]);
  const agyDir = path.join(agy, ".agents");

  test("--runtime agy creates no .claude/ and no CLAUDE.md", () => {
    assert.ok(!fs.existsSync(path.join(agy, ".claude")));
    assert.ok(!fs.existsSync(path.join(agy, "CLAUDE.md")));
  });

  test("33 skills: one .agents/skills/<name>/SKILL.md per command and per skill, README left out", () => {
    assert.strictEqual(COMMANDS.length, 18);
    assert.strictEqual(SKILLS.length, 15);
    const dirs = fs.readdirSync(path.join(agyDir, "skills")).sort();
    assert.deepStrictEqual(dirs, ALL.map((s) => s.name).sort());
    assert.strictEqual(dirs.length, 33);
    assert.strictEqual(new Set(dirs).size, 33, "duplicate skill names");
    for (const name of dirs) assert.ok(fs.existsSync(path.join(agyDir, "skills", name, "SKILL.md")), name);
  });

  test("frontmatter: name equals the folder, description is not empty, allowed-tools is gone", () => {
    const names = new Set();
    for (const { name } of ALL) {
      const { fields } = frontmatterOf(emitted(agyDir, name).skill);
      assert.deepStrictEqual(Object.keys(fields), ["name", "description"], name);
      assert.strictEqual(fields.name, name);
      assert.ok(typeof fields.description === "string" && fields.description.trim() !== "", `${name}: empty description`);
      assert.ok(fields.name.length <= 64, `${name}: name over 64 characters`);
      assert.ok(fields.description.length <= 1024, `${name}: description over 1024 characters`);
      assert.ok(!names.has(fields.name), `duplicate name ${fields.name}`);
      names.add(fields.name);
    }
    assert.strictEqual(names.size, 33);
  });

  test("descriptions come from the source frontmatter", () => {
    assert.strictEqual(frontmatterOf(emitted(agyDir, "apes-build").skill).fields.description,
      "Full autonomous build from PRD to shipped product");
    assert.ok(frontmatterOf(emitted(agyDir, "missions").skill).fields.description
      .startsWith("Mission file format, lifecycle, and state-transition protocol."));
  });

  test("limits: every SKILL.md and part is at most 24,000 bytes; every part at most 700 lines; LF only", () => {
    for (const { name } of ALL) {
      const { skill, parts } = emitted(agyDir, name);
      assert.ok(bytes(skill) <= MAX_BYTES, `${name}/SKILL.md is ${bytes(skill)} bytes`);
      assert.ok(!skill.includes("\r"), `${name}/SKILL.md has a CR`);
      assert.ok(fencesBalanced(skill), `${name}/SKILL.md ends inside a fenced block`);
      for (const part of parts) {
        assert.ok(bytes(part.text) <= MAX_BYTES, `${name}/${part.rel} is ${bytes(part.text)} bytes`);
        assert.ok(part.text.split("\n").length - 1 <= MAX_PART_LINES, `${name}/${part.rel} is over 700 lines`);
        assert.ok(!part.text.includes("\r"), `${name}/${part.rel} has a CR`);
        assert.ok(fencesBalanced(part.text), `${name}/${part.rel} ends inside a fenced block`);
      }
    }
  });

  test("round trip: SKILL.md body plus parts, in order, is the transformed source byte for byte", () => {
    for (const { name, dir } of ALL) {
      const source = fs.readFileSync(path.join(REAL_FRAMEWORK_DIR, dir, `${name}.md`), "utf8");
      const { skill, parts } = emitted(agyDir, name);
      const { body, pointer } = stripHeader(frontmatterOf(skill).rest);
      const joined = body + parts.map((p) => p.text).join("");
      assert.strictEqual(joined, expectedBody(source, { agyOnly: true }), `${name}: round trip differs`);
      assert.strictEqual(pointer !== null, parts.length > 0, `${name}: pointer and parts disagree`);
    }
  });

  // A skill is split when its SKILL.md would pass 24,000 bytes as one file,
  // and only then. That is measured on what is emitted (LF line endings, no
  // allowed-tools line), not on the source file as checked out.
  // Until 4.4.0 cross-model-review.md showed the difference: 24,256 bytes in
  // a CRLF checkout, 23,968 with LF, and under the limit once emitted. It
  // has grown since and is split; the equality with `oversized` below is
  // what still checks that the measure is taken on the emitted bytes.
  test("a skill is split exactly when its single-file SKILL.md would pass 24,000 bytes", () => {
    const split = ALL.filter(({ name }) => emitted(agyDir, name).parts.length > 0).map((s) => s.name).sort();
    const oversized = ALL.filter(({ name, dir }) => {
      const source = lf(fs.readFileSync(path.join(REAL_FRAMEWORK_DIR, dir, `${name}.md`), "utf8"));
      const { skill, parts } = emitted(agyDir, name);
      const header = bytes(skill) - bytes(stripHeader(frontmatterOf(skill).rest).body);
      const pointer = stripHeader(frontmatterOf(skill).rest).pointer;
      const single = header - (pointer ? bytes(pointer) + 1 : 0) + bytes(expectedBody(source, { agyOnly: true }));
      assert.ok(parts.length > 0 || bytes(skill) === single, `${name}: single-file size is miscounted`);
      return single > MAX_BYTES;
    }).map((s) => s.name).sort();
    assert.deepStrictEqual(split, oversized);
    // M-0020 P1: cross-model-review.md grew past the limit and is split too.
    assert.deepStrictEqual(split, ["apes-build", "cross-model-review", "missions"]);
  });

  test("a split SKILL.md lists every part, in order, and says to read them in full first", () => {
    for (const name of ["apes-build", "cross-model-review", "missions"]) {
      const { skill, parts } = emitted(agyDir, name);
      const { callout, pointer } = stripHeader(frontmatterOf(skill).rest);
      assert.ok(pointer, `${name}: no pointer`);
      const listed = [...pointer.matchAll(/`(references\/part-\d+\.md)`/g)].map((m) => m[1]);
      assert.deepStrictEqual(listed, parts.map((p) => p.rel), name);
      assert.ok(/in order/.test(pointer) && /in full/.test(pointer) && /before/.test(pointer), pointer);
      if (callout) {
        const rest = frontmatterOf(skill).rest;
        assert.ok(rest.indexOf(CALLOUT_FIRST_LINE) < rest.indexOf(POINTER_FIRST_LINE), `${name}: pointer is not under the callout`);
      }
    }
  });

  test("the runtime mapping callout: 6 lines, on the commands that mention the Tasks API or EnterWorktree, nowhere else", () => {
    const mentions = (text) => /\b(TaskCreate|TaskUpdate|TaskList|EnterWorktree)\b/.test(text);
    const withCallout = [];
    for (const { name, kind, dir } of ALL) {
      const source = fs.readFileSync(path.join(REAL_FRAMEWORK_DIR, dir, `${name}.md`), "utf8");
      const { callout } = stripHeader(frontmatterOf(emitted(agyDir, name).skill).rest);
      const expected = kind === "command" && mentions(source.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, ""));
      assert.strictEqual(callout !== null, expected, `${name}: callout ${callout ? "present" : "absent"}`);
      if (callout) {
        withCallout.push(name);
        assert.strictEqual(callout.split("\n").length - 1, 6, `${name}: callout is not 6 lines`);
        assert.ok(/update_steps/.test(callout) && /mission-cli\.js workpad/.test(callout), callout);
        assert.ok(/\.worktrees\/<id>/.test(callout) && /invoke_subagent/.test(callout), callout);
      }
    }
    assert.ok(withCallout.includes("apes-build") && withCallout.includes("apes-feature"), withCallout.join(", "));
  });

  test("bodies point at .agents/skills/<x>/SKILL.md and, in an agy-only install, at GEMINI.md", () => {
    for (const { name } of ALL) {
      const { skill, parts } = emitted(agyDir, name);
      const all = skill + parts.map((p) => p.text).join("");
      assert.ok(!/\.claude\/skills\/[A-Za-z0-9_-]+\.md/.test(all), `${name} still names a .claude/skills file`);
      assert.ok(!/\bCLAUDE\.md\b/.test(all), `${name} still names CLAUDE.md`);
    }
    assert.ok(emitted(agyDir, "apes-mission").skill.includes(".agents/skills/missions/SKILL.md"));
  });

  test("GEMINI.md is written, and it is the brain file for agy", () => {
    const text = read(agy, "GEMINI.md");
    assert.ok(text.startsWith(`# ${path.basename(agy)}\n`), text.slice(0, 80));
    assert.ok(/read by Antigravity/.test(text));
  });

  test("a new .dos-apes/codex-review-config.json gets fixer agy and no fixer_model; nothing else differs from the template", () => {
    const config = JSON.parse(read(agy, ".dos-apes/codex-review-config.json"));
    const template = JSON.parse(fs.readFileSync(path.join(REAL_FRAMEWORK_DIR, "templates", "codex-review-config.json"), "utf8"));
    assert.strictEqual(config.fixer, "agy");
    assert.ok(!("fixer_model" in config));
    assert.deepStrictEqual({ ...config, fixer: "claude" }, template);
    assert.strictEqual(config.enabled, false, "L8 must still ship disabled");
  });

  // ── hooks.json ──

  const settings = JSON.parse(fs.readFileSync(path.join(REAL_FRAMEWORK_DIR, "settings.json"), "utf8"));
  const scriptsIn = (groups) => groups.flatMap((g) => g.hooks)
    .map((h) => (/scripts\/([\w.-]+\.sh)/.exec(h.command || "") || [])[1])
    .filter(Boolean);

  test(".agents/hooks.json: valid JSON, one group, PreToolUse and PostToolUse grouped, SessionStart and Stop flat", () => {
    const hooks = JSON.parse(read(agy, ".agents/hooks.json"));
    assert.deepStrictEqual(Object.keys(hooks), ["dos-apes"]);
    const g = hooks["dos-apes"];
    assert.deepStrictEqual(Object.keys(g).sort(), ["PostToolUse", "PreToolUse", "SessionStart", "Stop"]);
    for (const event of ["PreToolUse", "PostToolUse"]) {
      assert.ok(Array.isArray(g[event]) && g[event].length > 0, event);
      for (const entry of g[event]) {
        assert.deepStrictEqual(Object.keys(entry).sort(), ["hooks", "matcher"], `${event} entry`);
        assert.ok(typeof entry.matcher === "string" && entry.matcher !== "");
        assert.ok(Array.isArray(entry.hooks) && entry.hooks.length > 0);
        for (const h of entry.hooks) assert.deepStrictEqual(Object.keys(h).sort(), ["command", "timeout", "type"]);
      }
    }
    for (const event of ["SessionStart", "Stop"]) {
      assert.ok(Array.isArray(g[event]) && g[event].length === 1, event);
      for (const h of g[event]) {
        assert.deepStrictEqual(Object.keys(h).sort(), ["command", "timeout", "type"], `${event} handler must be flat`);
      }
    }
    const every = [...g.PreToolUse.flatMap((e) => e.hooks), ...g.PostToolUse.flatMap((e) => e.hooks), ...g.SessionStart, ...g.Stop];
    for (const h of every) {
      assert.strictEqual(h.type, "command");
      assert.ok(Number.isInteger(h.timeout) && h.timeout > 0);
    }
  });

  test("every hook runs the adapter by a path relative to the hooks.json directory, with a deadline under its timeout", () => {
    const g = JSON.parse(read(agy, ".agents/hooks.json"))["dos-apes"];
    const rel = path.relative(runtimes.hookCwdFor(path.join(agy, ".agents", "hooks.json")),
      path.join(agy, "scripts", "runtime-hook-adapter.js")).split(path.sep).join("/");
    assert.strictEqual(rel, "../scripts/runtime-hook-adapter.js");
    const every = [...g.PreToolUse.flatMap((e) => e.hooks), ...g.PostToolUse.flatMap((e) => e.hooks), ...g.SessionStart, ...g.Stop];
    for (const h of every) {
      const m = /^node \.\.\/scripts\/runtime-hook-adapter\.js --runtime agy --mode (pre-guard|post-advisory|session-start|stop-review)(?: ([\w.-]+\.sh))? --deadline-ms (\d+)$/.exec(h.command);
      assert.ok(m, `unexpected command: ${h.command}`);
      assert.ok(Number(m[3]) < h.timeout * 1000, `deadline ${m[3]} is not under timeout ${h.timeout}s`);
      assert.ok(Number(m[3]) >= h.timeout * 500, `deadline ${m[3]} leaves the script too little of ${h.timeout}s`);
      if (m[1] === "pre-guard" || m[1] === "post-advisory") {
        assert.ok(m[2], `${m[1]} without a script: ${h.command}`);
        assert.ok(fs.existsSync(path.join(agy, "scripts", m[2])), `${m[2]} is not installed`);
      } else {
        assert.strictEqual(m[2], undefined);
      }
    }
    assert.ok(/--mode session-start /.test(g.SessionStart[0].command));
    assert.ok(/--mode stop-review /.test(g.Stop[0].command));
    // M-0020 C4: the Stop handler also asks the remote and GitHub.
    assert.strictEqual(g.Stop[0].timeout, 60);
    const tenSecond = g.PreToolUse.flatMap((e) => e.hooks).find((h) => h.timeout === 10);
    const fiveSecond = g.PreToolUse.flatMap((e) => e.hooks).find((h) => h.timeout === 5);
    assert.ok(/--deadline-ms 8000$/.test(tenSecond.command), tenSecond.command);
    assert.ok(/--deadline-ms 4000$/.test(fiveSecond.command), fiveSecond.command);
  });

  test("the hook set mirrors the Claude install: every PreToolUse guard and every PostToolUse script, same order, same timeout", () => {
    const g = JSON.parse(read(agy, ".agents/hooks.json"))["dos-apes"];
    const agyScripts = (entries, mode) => entries.flatMap((e) => e.hooks).map((h) => {
      const m = new RegExp(`--mode ${mode} ([\\w.-]+\\.sh) `).exec(h.command);
      assert.ok(m, `${h.command} is not a ${mode} hook`);
      return m[1];
    });
    assert.deepStrictEqual(agyScripts(g.PreToolUse, "pre-guard"), scriptsIn(settings.hooks.PreToolUse));
    assert.deepStrictEqual(agyScripts(g.PostToolUse, "post-advisory"), scriptsIn(settings.hooks.PostToolUse));
    assert.deepStrictEqual(g.PreToolUse.flatMap((e) => e.hooks).map((h) => h.timeout),
      settings.hooks.PreToolUse.flatMap((e) => e.hooks).map((h) => h.timeout));
    assert.deepStrictEqual(g.PostToolUse.flatMap((e) => e.hooks).map((h) => h.timeout),
      settings.hooks.PostToolUse.flatMap((e) => e.hooks).map((h) => h.timeout));
    assert.ok(scriptsIn(settings.hooks.PreToolUse).includes("guard-main-branch.sh"));
    assert.ok(scriptsIn(settings.hooks.PreToolUse).includes("guard-forbidden-commands.sh"));
  });

  test("matchers: the Edit|Write guard covers the file-writing tools, the Bash guard covers run_command", () => {
    const g = JSON.parse(read(agy, ".agents/hooks.json"))["dos-apes"];
    const matcherFor = (script) => g.PreToolUse.find((e) => e.hooks.some((h) => h.command.includes(` ${script} `))).matcher;
    const selects = (matcher, tool) => new RegExp(`^(?:${matcher})$`).test(tool);
    const write = matcherFor("guard-main-branch.sh");
    for (const tool of ["write_file", "edit_file", "write_to_file"]) assert.ok(selects(write, tool), `${write} misses ${tool}`);
    assert.ok(!selects(write, "run_command") && !selects(write, "read_file"));
    const bash = matcherFor("guard-forbidden-commands.sh");
    assert.ok(selects(bash, "run_command"));
    assert.ok(!selects(bash, "write_file"));
  });

  // ── end to end ──

  const loop = require("../framework/scripts/codex-review-loop.js");
  const emptyHome = tmpDir("dos-apes-cli-home-");

  test("end to end: a fresh --runtime agy install passes the loop's live-fire guard preflight, unmodified", () => {
    const result = loop.agyGuardPreflight({ cwd: agy, home: emptyHome });
    assert.strictEqual(result.ok, true, result.reason);
    assert.strictEqual(result.hooksPath, path.join(agy, ".agents", "hooks.json"));
  });

  test("end to end: the installed write guard, run as Antigravity runs it, denies a file write on the default branch", () => {
    const g = JSON.parse(read(agy, ".agents/hooks.json"))["dos-apes"];
    const handler = g.PreToolUse.flatMap((e) => e.hooks).find((h) => h.command.includes("guard-main-branch.sh"));
    spawnSync("git", ["checkout", "-q", "-B", "main"], { cwd: agy });
    const payload = (file) => JSON.stringify({
      conversationId: "t", workspacePaths: [agy], hookEventName: "PreToolUse", cwd: agy,
      toolCall: { id: "1", name: "write_file", args: { Path: file, Content: "x" } },
    });
    const run = (file) => spawnSync(handler.command, {
      shell: true, cwd: path.join(agy, ".agents"), input: payload(file), encoding: "utf8", timeout: 60000,
    });
    const denied = run(path.join(agy, "src", "index.js"));
    assert.strictEqual(denied.status, 0, denied.stderr);
    assert.strictEqual(JSON.parse(denied.stdout).decision, "deny", denied.stdout);
    spawnSync("git", ["checkout", "-q", "-B", "feat/x"], { cwd: agy });
    const allowed = run(path.join(agy, "src", "index.js"));
    assert.deepStrictEqual(JSON.parse(allowed.stdout), { decision: "allow" }, allowed.stdout + allowed.stderr);
  });

  // ── never overwrite; --no-hooks ──

  test("a reinstall keeps an existing GEMINI.md and .agents/hooks.json byte for byte, and refreshes the skills", () => {
    const dir = installOk(["--local", "--runtime", "agy"]);
    fs.writeFileSync(path.join(dir, "GEMINI.md"), "MY RULES\n");
    fs.writeFileSync(path.join(dir, ".agents", "hooks.json"), '{"mine":{}}\n');
    const skill = path.join(dir, ".agents", "skills", "review", "SKILL.md");
    const original = fs.readFileSync(skill, "utf8");
    fs.writeFileSync(skill, "stale\n");
    const stalePart = path.join(dir, ".agents", "skills", "missions", "references", "part-9.md");
    fs.writeFileSync(stalePart, "stale part from an older version\n");
    installOk(["--local", "--runtime", "agy"], { dir });
    assert.strictEqual(read(dir, "GEMINI.md"), "MY RULES\n");
    assert.strictEqual(read(dir, ".agents/hooks.json"), '{"mine":{}}\n');
    assert.strictEqual(fs.readFileSync(skill, "utf8"), original);
    assert.ok(!fs.existsSync(stalePart), "a part file the current version does not emit was left behind");
  });

  test("--no-hooks with agy: skills and GEMINI.md, but no hooks.json and no scripts/", () => {
    const dir = installOk(["--local", "--runtime", "agy", "--no-hooks"]);
    assert.ok(fs.existsSync(path.join(dir, ".agents", "skills", "review", "SKILL.md")));
    assert.ok(fs.existsSync(path.join(dir, "GEMINI.md")));
    assert.ok(!fs.existsSync(path.join(dir, ".agents", "hooks.json")));
    assert.ok(!fs.existsSync(path.join(dir, "scripts")));
  });

  // ── both ──

  const both = installOk(["--local", "--runtime", "both"]);
  const list = installOk(["--local", "--runtime", "claude,agy"]);

  test("--runtime both and --runtime claude,agy produce the same tree", () => {
    assert.deepStrictEqual(tree(both), tree(list));
    for (const rel of tree(both)) {
      const a = read(both, rel).split(path.basename(both)).join("PROJECT");
      const b = read(list, rel).split(path.basename(list)).join("PROJECT");
      if (rel === ".planning/MEMORY.md" || rel === ".planning/PROJECT.md") continue;
      assert.strictEqual(a, b, rel);
    }
  });

  test("a dual install is the claude install plus .agents/ and GEMINI.md", () => {
    const paths = tree(both);
    const extra = paths.filter((p) => !tree(claudeDefault).includes(p));
    assert.ok(extra.length > 0);
    for (const p of extra) assert.ok(p === "GEMINI.md" || p.startsWith(".agents/"), `unexpected extra path: ${p}`);
    for (const p of tree(claudeDefault)) assert.ok(paths.includes(p), `missing from the dual install: ${p}`);
    for (const rel of tree(claudeDefault)) {
      if (VARIES.includes(rel)) continue;
      assert.strictEqual(sha(read(both, rel)), sha(read(claudeDefault, rel)), rel);
    }
    assert.ok(fs.existsSync(path.join(both, ".agents", "hooks.json")));
    assert.strictEqual(fs.readdirSync(path.join(both, ".agents", "skills")).length, 33);
  });

  test("a dual install keeps the template's fixer, and its skills keep naming CLAUDE.md", () => {
    assert.ok(fs.readFileSync(path.join(both, ".dos-apes", "codex-review-config.json"))
      .equals(fs.readFileSync(path.join(REAL_FRAMEWORK_DIR, "templates", "codex-review-config.json"))));
    const gc = emitted(path.join(both, ".agents"), "apes-gc");
    assert.ok(/\bCLAUDE\.md\b/.test(gc.skill + gc.parts.map((p) => p.text).join("")));
    for (const { name, dir } of ALL) {
      const source = fs.readFileSync(path.join(REAL_FRAMEWORK_DIR, dir, `${name}.md`), "utf8");
      const { skill, parts } = emitted(path.join(both, ".agents"), name);
      const { body } = stripHeader(frontmatterOf(skill).rest);
      assert.strictEqual(body + parts.map((p) => p.text).join(""), expectedBody(source, { agyOnly: false }), name);
      assert.ok(bytes(skill) <= MAX_BYTES, `${name}/SKILL.md is ${bytes(skill)} bytes`);
    }
  });

  test("CLAUDE.md and GEMINI.md of a dual install come from the one generator", () => {
    const a = read(both, "CLAUDE.md").split("\n");
    const b = read(both, "GEMINI.md").split("\n");
    assert.strictEqual(a.length, b.length);
    assert.strictEqual(a.filter((line, i) => line !== b[i]).length, 1);
  });

  // ── global ──

  test("--global --runtime agy: skills and hooks.json under ~/.gemini/config, the adapter by absolute path, preflight passes", () => {
    const home = tmpDir("dos-apes-cli-global-");
    const cwd = tmpDir("dos-apes-cli-global-cwd-");
    const { res } = install(["--global", "--runtime", "agy"], { dir: cwd, env: { HOME: home, USERPROFILE: home } });
    assert.strictEqual(res.status, 0, res.stderr || res.stdout);
    const config = path.join(home, ".gemini", "config");
    assert.strictEqual(fs.readdirSync(path.join(config, "skills")).length, 33);
    assert.ok(fs.existsSync(path.join(home, "GEMINI.md")));
    assert.ok(!fs.existsSync(path.join(home, ".claude")));
    assert.ok(!fs.existsSync(path.join(home, ".agents")));
    const g = JSON.parse(fs.readFileSync(path.join(config, "hooks.json"), "utf8"))["dos-apes"];
    const adapter = path.join(home, "scripts", "runtime-hook-adapter.js").split(path.sep).join("/");
    for (const h of g.PreToolUse.flatMap((e) => e.hooks)) {
      assert.ok(h.command.includes(adapter), `${h.command} does not name ${adapter}`);
      assert.ok(!h.command.includes("../"), h.command);
    }
    const result = loop.agyGuardPreflight({ cwd, home });
    assert.strictEqual(result.ok, true, result.reason);
    assert.strictEqual(result.hooksPath, path.join(config, "hooks.json"));
  });

  // ── the emitter, on fixtures ──

  const para = (label, n) => Array.from({ length: n }, (_, i) => `${label} line ${i} ${"x".repeat(60)}`).join("\n") + "\n";

  function checkEmit(source, name, opts) {
    const out = cli.emitAntigravitySkill(source, name, opts);
    const skill = out.files[0];
    assert.strictEqual(skill.path, "SKILL.md");
    assert.deepStrictEqual(out.files.slice(1).map((f) => f.path), out.files.slice(1).map((_, i) => `references/part-${i + 2}.md`));
    const { body } = stripHeader(frontmatterOf(skill.content).rest);
    assert.strictEqual(body + out.files.slice(1).map((f) => f.content).join(""), out.body, "round trip");
    assert.strictEqual(out.body, expectedBody(source, { agyOnly: !!(opts && opts.agyOnly) }), "transform");
    for (const f of out.files) {
      assert.ok(bytes(f.content) <= MAX_BYTES, `${f.path} is ${bytes(f.content)} bytes`);
      assert.ok(fencesBalanced(f.content), `${f.path} ends inside a fenced block`);
      if (f.path !== "SKILL.md") assert.ok(f.content.split("\n").length - 1 <= MAX_PART_LINES, `${f.path} is over 700 lines`);
    }
    return out;
  }

  test("emitter: a small source is one file; frontmatter is rebuilt; CRLF becomes LF", () => {
    const source = "---\r\nname: wrong-name\r\ndescription: Does a thing\r\nallowed-tools: Read, Bash(git status:*)\r\n---\r\n\r\n# Thing\r\n\r\nRead .claude/skills/testing.md and CLAUDE.md.\r\n";
    const out = checkEmit(source, "thing", { kind: "skill", agyOnly: true });
    assert.strictEqual(out.files.length, 1);
    assert.strictEqual(out.files[0].content,
      "---\nname: thing\ndescription: Does a thing\n---\n\n# Thing\n\nRead .agents/skills/testing/SKILL.md and GEMINI.md.\n");
    const dual = checkEmit(source, "thing", { kind: "skill", agyOnly: false });
    assert.ok(dual.files[0].content.endsWith("Read .agents/skills/testing/SKILL.md and CLAUDE.md.\n"));
  });

  test("emitter: no description in the source → the first heading; no heading either → the name", () => {
    assert.strictEqual(cli.emitAntigravitySkill("---\nallowed-tools: Read\n---\n\n# My Heading\n\ntext\n", "x", {}).description, "My Heading");
    assert.strictEqual(cli.emitAntigravitySkill("# Only A Heading\n\ntext\n", "x", {}).description, "Only A Heading");
    assert.strictEqual(cli.emitAntigravitySkill("just text\n", "x", {}).description, "x");
    const fenced = cli.emitAntigravitySkill("```\n# not a heading\n```\n\n# Real\n", "x", {});
    assert.strictEqual(fenced.description, "Real");
  });

  test("emitter: a description YAML would misread is quoted, and one over 1024 characters is cut", () => {
    const tricky = 'Use when: "quoted" #hash';
    const out = cli.emitAntigravitySkill(`---\ndescription: '${tricky}'\n---\n\n# T\n`, "x", {});
    assert.strictEqual(out.description, tricky);
    assert.strictEqual(frontmatterOf(out.files[0].content).fields.description, tricky);
    const long = cli.emitAntigravitySkill(`---\ndescription: ${"word ".repeat(400)}\n---\n\n# T\n`, "x", {});
    assert.ok(long.description.length <= 1024);
    assert.throws(() => cli.emitAntigravitySkill("# T\n", "n".repeat(65), {}), /64/);
  });

  test("emitter: the callout is for commands only", () => {
    const source = "---\ndescription: d\n---\n\n# C\n\nCall TaskCreate, then EnterWorktree.\n";
    const command = checkEmit(source, "c", { kind: "command" });
    assert.ok(command.files[0].content.includes(`---\n\n${CALLOUT_FIRST_LINE}\n`));
    const skill = checkEmit(source, "c", { kind: "skill" });
    assert.ok(!skill.files[0].content.includes(CALLOUT_FIRST_LINE));
    const quiet = checkEmit("---\ndescription: d\n---\n\n# C\n\nNothing special.\n", "c", { kind: "command" });
    assert.ok(!quiet.files[0].content.includes(CALLOUT_FIRST_LINE));
  });

  test('emitter: a "## " line inside a bash fence is not a boundary, and no chunk ends inside a fence', () => {
    // Three ordinary sections, then one whose fenced block holds "## " lines
    // right where a size-based cut would otherwise land.
    const fence = "```bash\n" + Array.from({ length: 150 }, (_, i) => `## step ${i}: echo ${"y".repeat(50)}`).join("\n") + "\n```\n";
    const source = "---\ndescription: d\n---\n\n# Title\n\n" +
      "## One\n\n" + para("one", 120) + "\n" +
      "## Two\n\n" + para("two", 120) + "\n" +
      "## Three\n\n" + para("three", 60) + "\n" + fence + "\n" + para("after", 60) + "\n" +
      "## Four\n\n" + para("four", 150) + "\n";
    const out = checkEmit(source, "fenced", { kind: "skill" });
    assert.ok(out.files.length >= 2, "the fixture was not split");
    for (const f of out.files.slice(1)) {
      assert.ok(!/^## step \d+/.test(f.content), `${f.path} starts inside the fenced block`);
      assert.ok(/^## (One|Two|Three|Four)\n/.test(f.content), `${f.path} does not start at a section: ${f.content.slice(0, 40)}`);
    }
    const holder = out.files.find((f) => f.content.includes("## step 0:"));
    assert.ok(holder.content.includes("## step 149:"), "the fenced block was cut in two");
  });

  test('emitter: one section over the cap falls back to "### " boundaries', () => {
    const subs = Array.from({ length: 8 }, (_, i) => `### Sub ${i}\n\n${para(`sub${i}`, 100)}\n`).join("");
    const source = "---\ndescription: d\n---\n\n# Title\n\nIntro.\n\n## Huge\n\n" + subs + "## Tail\n\nDone.\n";
    assert.ok(bytes(subs) > MAX_BYTES * 2);
    const out = checkEmit(source, "huge", { kind: "command" });
    assert.ok(out.files.length >= 3);
    for (const f of out.files.slice(1)) {
      assert.ok(/^(### Sub \d|## Tail)\n/.test(f.content), `${f.path} starts at ${JSON.stringify(f.content.slice(0, 30))}`);
    }
  });

  test("emitter: a section with no headings inside falls back to blank lines outside fences", () => {
    const block = (i) => `Paragraph ${i}.\n${para(`p${i}`, 40)}\n`;
    const fence = "```\n" + Array.from({ length: 30 }, (_, i) => `code ${i}\n\nafter a blank line inside the fence ${i}`).join("\n") + "\n```\n\n";
    const source = "---\ndescription: d\n---\n\n## Flat\n\n" +
      Array.from({ length: 6 }, (_, i) => block(i)).join("") + fence +
      Array.from({ length: 6 }, (_, i) => block(i + 6)).join("");
    const out = checkEmit(source, "flat", { kind: "skill" });
    assert.ok(out.files.length >= 2);
    for (const f of out.files.slice(1)) {
      assert.ok(/^(Paragraph \d+\.|```)\n/.test(f.content), `${f.path} starts at ${JSON.stringify(f.content.slice(0, 30))}`);
    }
  });

  test("emitter: parts are also cut at 700 lines, even when they are small in bytes", () => {
    const short = (label, n) => Array.from({ length: n }, (_, i) => `${label}${i}`).join("\n") + "\n";
    const source = "---\ndescription: d\n---\n\n" +
      Array.from({ length: 30 }, (_, i) => `## S${i}\n\n${short("l", 300)}\n`).join("");
    // About 1.6 KB and 303 lines a section. By bytes, what SKILL.md does not
    // take would fit one part; by lines, a part holds two sections.
    assert.ok(bytes(source) < MAX_BYTES * 2 + 2000);
    const out = checkEmit(source, "lines", { kind: "skill" });
    assert.ok(out.files.length >= 6, `only ${out.files.length} files`);
    assert.ok(out.files[0].content.split("\n").length > MAX_PART_LINES, "SKILL.md itself has no line limit");
  });

  test("emitter: a single block that cannot be cut outside a fence is an error, not a broken file", () => {
    const source = "---\ndescription: d\n---\n\n## One block\n\n```\n" + para("code", 500) + "```\n";
    assert.ok(bytes(source) > MAX_BYTES);
    assert.throws(() => cli.emitAntigravitySkill(source, "stuck", { kind: "skill" }), /cannot be split/);
  });

  test("hooks builder: a Claude matcher with a tool it has no Antigravity name for is an error", () => {
    const hooksJsonPath = path.join(agy, ".agents", "hooks.json");
    const scriptsDir = path.join(agy, "scripts");
    const custom = { hooks: { PreToolUse: [{ matcher: "NotebookEdit", hooks: [{ type: "command", command: "bash scripts/x.sh", timeout: 5 }] }] } };
    assert.throws(() => cli.buildAntigravityHooksJson({ scope: "local", hooksJsonPath, scriptsDir, settings: custom }), /NotebookEdit/);
    const built = cli.buildAntigravityHooksJson({ scope: "local", hooksJsonPath, scriptsDir });
    assert.deepStrictEqual(built, JSON.parse(read(agy, ".agents/hooks.json")));
  });

  // ── "Next steps" follows the runtime set (M-0018 B) ──
  //
  // 4.2.0 named CLAUDE.md and "Start Claude Code" on every install. The
  // block now names what the chosen runtimes use. For claude it is what
  // 4.2.0 printed, byte for byte: the two literals below are 4.2.0's output.

  const R = "\x1b[0m", BOLD = "\x1b[1m", DIM = "\x1b[2m", WHITE = "\x1b[37m", CYAN = "\x1b[36m", BLUE = "\x1b[34m";
  const line = (msg, color) => `${color}${msg}${R}\n`;
  const DESKTOP =
    line("    4. (Optional) Enable the Claude Desktop authoring workflow:", WHITE) +
    line("       Copy ./claude-desktop-skills/*.md into your Claude Desktop project.", DIM) +
    line("       Lets Claude Desktop guide you through PRDs, feature missions, and bug reports.", DIM);
  const GREENFIELD_4_2_0 =
    line("  Next steps:", BOLD) + "\n" +
    line("    1. Review CLAUDE.md and customize for your project", WHITE) +
    line("    2. Create your PRD (see docs/templates/PRD-TEMPLATE.md)", WHITE) +
    line("    3. Start Claude Code and run:", WHITE) + "\n" +
    line("       /apes-build --prd your-prd.md", CYAN) + "\n" +
    DESKTOP + "\n" +
    line("    The framework will plan, build, test, and ship autonomously. 🚀", DIM);
  const BROWNFIELD_4_2_0 =
    line("  Next steps:", BOLD) + "\n" +
    line("    1. Start Claude Code", WHITE) +
    line("    2. Run /apes-map to analyze your codebase", WHITE) +
    line("    3. Then use:", WHITE) + "\n" +
    line('       /apes-feature "Add user authentication"', CYAN) +
    line('       /apes-fix "Login button not responding"', CYAN) +
    line('       /apes-refactor "Extract API client"', CYAN) + "\n" +
    DESKTOP + "\n" +
    line("    The framework will plan, implement, test, and commit. 🚀", DIM);
  const DOCS_TAIL = "\n" + line("  Docs: https://github.com/dos-apes/dos-apes-super-agent-framework", BLUE) + "\n";

  // What main() prints for the block: null is a blank line.
  const renderSteps = (projectType, ids) => cli.nextStepsLines(projectType, ids)
    .map((l) => (l === null ? "\n" : line(l[0], l[1]))).join("");
  // The installer's stdout from "Next steps:" to the end.
  const stepsOf = (args) => {
    const { res } = install(args);
    assert.strictEqual(res.status, 0, res.stderr || res.stdout);
    const at = res.stdout.indexOf(`${BOLD}  Next steps:`);
    assert.ok(at >= 0, "no Next steps block in the installer's output");
    return res.stdout.slice(at);
  };
  const plain = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
  const README_POINTER = 'Before the first mission, follow "Before your first mission" in the README';

  test("next steps, claude: byte-identical to 4.2.0 (default and --runtime claude, greenfield and brownfield)", () => {
    assert.strictEqual(stepsOf(["--local"]), GREENFIELD_4_2_0 + DOCS_TAIL);
    assert.strictEqual(stepsOf(["--local", "--runtime", "claude"]), GREENFIELD_4_2_0 + DOCS_TAIL);
    assert.strictEqual(renderSteps("greenfield", ["claude"]), GREENFIELD_4_2_0);
    assert.strictEqual(renderSteps("brownfield", ["claude"]), BROWNFIELD_4_2_0);
  });

  test("next steps, agy only: GEMINI.md, 'Start agy in the project', the same commands, one README pointer", () => {
    const out = stepsOf(["--local", "--runtime", "agy"]);
    const text = plain(out);
    assert.ok(text.includes("    1. Review GEMINI.md and customize for your project\n"), text);
    assert.ok(text.includes("    3. Start agy in the project and run:\n"), text);
    assert.ok(text.includes("       /apes-build --prd your-prd.md\n"), text);
    assert.ok(!text.includes("CLAUDE.md"), "an agy-only install has no CLAUDE.md to review");
    assert.ok(!text.includes("Claude Code"), "an agy-only install does not start Claude Code");
    assert.strictEqual(text.split("\n").filter((l) => l.includes(README_POINTER)).length, 1);
    assert.ok(out.includes(DESKTOP), "the Claude Desktop authoring lines stay on every install");
    assert.ok(out.endsWith(DOCS_TAIL));

    const brown = plain(renderSteps("brownfield", ["agy"]));
    assert.ok(brown.includes("    1. Start agy in the project\n"), brown);
    assert.ok(!brown.includes("Claude Code") && !brown.includes("CLAUDE.md"), brown);
    for (const cmd of ["/apes-map", '/apes-feature "Add user authentication"', '/apes-fix "Login button not responding"', '/apes-refactor "Extract API client"']) {
      assert.ok(brown.includes(cmd), cmd);
    }
    assert.strictEqual(brown.split("\n").filter((l) => l.includes(README_POINTER)).length, 1);
    assert.ok(renderSteps("brownfield", ["agy"]).includes(DESKTOP));
  });

  test("next steps, both: names both brain files and both runtimes, and keeps the README pointer", () => {
    for (const args of [["--local", "--runtime", "both"], ["--local", "--runtime", "claude,agy"]]) {
      const out = stepsOf(args);
      const text = plain(out);
      assert.ok(text.includes("    1. Review CLAUDE.md and GEMINI.md and customize for your project\n"), text);
      assert.ok(text.includes("    3. Start Claude Code or agy in the project and run:\n"), text);
      assert.ok(text.includes("       /apes-build --prd your-prd.md\n"), text);
      assert.strictEqual(text.split("\n").filter((l) => l.includes(README_POINTER)).length, 1);
      assert.ok(out.includes(DESKTOP));
    }
    const brown = plain(renderSteps("brownfield", ["claude", "agy"]));
    assert.ok(brown.includes("    1. Start Claude Code or agy in the project\n"), brown);
  });

  test("next steps: the brain file names come from the runtime registry", () => {
    assert.strictEqual(runtimes.RUNTIMES.claude.brainFile, "CLAUDE.md");
    assert.strictEqual(runtimes.RUNTIMES.agy.brainFile, "GEMINI.md");
    assert.throws(() => cli.nextStepsLines("greenfield", []), /at least one runtime/);
  });
});

// ─── Installer — verification.json (M-0019 A1) ──────────────────────────────

group("installer — .dos-apes/verification.json (M-0019 A1)", () => {
  const { spawnSync } = require("child_process");
  const cli = require("./cli.js");
  const CLI = path.join(__dirname, "cli.js");
  const { LEVEL_NAMES } = require("../framework/lib/review-target.js");

  function project() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dos-apes-cli-vj-"));
    tmpRoots.push(dir);
    spawnSync("git", ["init", "-q"], { cwd: dir });
    return dir;
  }

  function runInstaller(dir, extra = []) {
    const res = spawnSync(process.execPath, [CLI, "--local", "--yes", "--greenfield", "--no-ci", ...extra],
      { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120000 });
    assert.strictEqual(res.status, 0, `installer failed: ${res.stderr || res.stdout}`);
    return res;
  }

  const read = (dir) => JSON.parse(fs.readFileSync(path.join(dir, ".dos-apes", "verification.json"), "utf8"));

  test("the default set: names, levels and npm commands", () => {
    const cfg = cli.defaultVerificationConfig({ packageManager: "npm", scripts: true });
    assert.deepStrictEqual(cfg.checks, {
      build: { level: "L0", command: "npm run build" },
      typecheck: { level: "L1", command: "npm run typecheck" },
      lint: { level: "L1", command: "npm run lint" },
      "doc-drift": { level: "L1.5", command: "bash scripts/check-doc-drift.sh" },
      test: { level: "L2", command: "npm test" },
      coverage: { level: "L2.5", command: "bash scripts/check-coverage.sh" },
      integration: { level: "L3", command: "npm run test:integration" },
      audit: { level: "L5", command: "npm audit --audit-level=high" },
      secrets: { level: "L5", command: "bash scripts/check-secrets.sh" },
      e2e: { level: "L6", command: "npx playwright test" },
      visual: { level: "L7", command: "npx playwright test --project=visual-regression" },
    });
  });

  test("every default level is a level the log knows", () => {
    for (const pm of ["npm", "pnpm", "yarn", "bun"]) {
      const cfg = cli.defaultVerificationConfig({ packageManager: pm, scripts: true });
      for (const [name, def] of Object.entries(cfg.checks)) {
        assert.ok(Object.prototype.hasOwnProperty.call(LEVEL_NAMES, def.level), `${pm} ${name}: ${def.level}`);
        assert.ok(typeof def.command === "string" && def.command.length > 0);
      }
    }
  });

  test("the commands follow the package manager", () => {
    const pnpm = cli.defaultVerificationConfig({ packageManager: "pnpm", scripts: true }).checks;
    assert.strictEqual(pnpm.build.command, "pnpm run build");
    assert.strictEqual(pnpm.test.command, "pnpm test");
    assert.strictEqual(pnpm.audit.command, "pnpm audit --audit-level=high");
    const yarn = cli.defaultVerificationConfig({ packageManager: "yarn", scripts: true }).checks;
    assert.strictEqual(yarn.lint.command, "yarn run lint");
    const bun = cli.defaultVerificationConfig({ packageManager: "bun", scripts: true }).checks;
    assert.strictEqual(bun.typecheck.command, "bun run typecheck");
  });

  test("without the hook scripts the script checks are left out", () => {
    const cfg = cli.defaultVerificationConfig({ packageManager: "npm", scripts: false });
    for (const name of ["doc-drift", "coverage", "secrets"]) assert.ok(!(name in cfg.checks), name);
    assert.ok("build" in cfg.checks && "audit" in cfg.checks);
  });

  test("a fresh install writes it, and the installed runner accepts it", () => {
    const dir = project();
    const res = runInstaller(dir);
    assert.ok(/verification\.json/.test(res.stdout), "the installer does not say it wrote the file");
    assert.deepStrictEqual(read(dir), cli.defaultVerificationConfig({ packageManager: "npm", scripts: true }));
    const list = spawnSync(process.execPath, [path.join(dir, "scripts", "verify-run.js"), "--list"],
      { cwd: dir, encoding: "utf8" });
    assert.strictEqual(list.status, 0, list.stderr);
    assert.ok(/^build\tL0\tnpm run build$/m.test(list.stdout), list.stdout);
  });

  test("a lockfile in the project decides the package manager", () => {
    const dir = project();
    fs.writeFileSync(path.join(dir, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    runInstaller(dir);
    assert.strictEqual(read(dir).checks.build.command, "pnpm run build");
  });

  test("an existing verification.json is never overwritten", () => {
    const dir = project();
    fs.mkdirSync(path.join(dir, ".dos-apes"));
    const mine = Buffer.from('{ "checks": { "build": { "level": "L0", "command": "make" } } }\n');
    fs.writeFileSync(path.join(dir, ".dos-apes", "verification.json"), mine);
    runInstaller(dir);
    assert.ok(fs.readFileSync(path.join(dir, ".dos-apes", "verification.json")).equals(mine));
  });

  test("an agy-only install gets the file too", () => {
    const dir = project();
    runInstaller(dir, ["--runtime", "agy"]);
    assert.ok("build" in read(dir).checks);
  });

  test("the runner and the evidence guard are in the package files whitelist", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
    for (const f of ["framework/scripts/verify-run.js", "framework/scripts/guard-evidence-files.sh"]) {
      assert.ok(pkg.files.includes(f), `missing from files: ${f}`);
    }
  });
});

// ─── Installer — CI workflow templates (M-0019 C) ───────────────────────────

group("installer — CI workflow templates (M-0019 C)", () => {
  const { spawnSync } = require("child_process");
  const cli = require("./cli.js");
  const CLI = path.join(__dirname, "cli.js");
  const CI_DIR = path.join(REAL_FRAMEWORK_DIR, "ci");
  const WORKFLOWS = ["dependency-audit.yml", "post-merge-verify.yml", "weekly-quality.yml"];
  const MAJOR = process.versions.node.split(".")[0];

  function project(files = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dos-apes-cli-ci-"));
    tmpRoots.push(dir);
    spawnSync("git", ["init", "-q"], { cwd: dir });
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    }
    return dir;
  }

  function runInstaller(dir, extra = []) {
    const res = spawnSync(process.execPath, [CLI, "--local", "--yes", "--greenfield", ...extra],
      { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120000 });
    assert.strictEqual(res.status, 0, `installer failed: ${res.stderr || res.stdout}`);
    return res;
  }

  const wf = (dir, name) => path.join(dir, ".github", "workflows", name);
  const readWf = (dir, name) => fs.readFileSync(wf(dir, name), "utf8");
  const plainOut = (res) => res.stdout.replace(/\x1b\[[0-9;]*m/g, "");

  // ── C1 ──

  test("C1: no shipped workflow hard-codes a Node version", () => {
    for (const name of WORKFLOWS) {
      const text = fs.readFileSync(path.join(CI_DIR, name), "utf8");
      assert.ok(!/node-version:\s*['"]?\d/.test(text), `${name} pins a Node version`);
      assert.ok(text.includes(cli.NODE_SETUP_PLACEHOLDER), `${name} has no Node placeholder for the installer`);
    }
  });

  test("C1: the source is chosen in order: .nvmrc, .node-version, package.json engines.node, the installer's Node", () => {
    const pick = (files) => cli.resolveNodeVersionSource(project(files), "24.19.0");
    assert.deepStrictEqual(pick({ ".nvmrc": "22\n", ".node-version": "20\n", "package.json": '{"engines":{"node":">=18"}}' }),
      { kind: "file", file: ".nvmrc" });
    assert.deepStrictEqual(pick({ ".node-version": "20\n", "package.json": '{"engines":{"node":">=18"}}' }),
      { kind: "file", file: ".node-version" });
    assert.deepStrictEqual(pick({ "package.json": '{"engines":{"node":">=18"}}' }),
      { kind: "file", file: "package.json" });
    assert.deepStrictEqual(pick({ "package.json": '{"name":"x"}' }), { kind: "version", version: "24" });
    assert.deepStrictEqual(pick({ "package.json": "{ not json" }), { kind: "version", version: "24" });
    assert.deepStrictEqual(pick({}), { kind: "version", version: "24" });
  });

  test("C1: a project with .nvmrc gets node-version-file: .nvmrc in every workflow, and is told", () => {
    const dir = project({ ".nvmrc": "22\n", "package.json": '{"engines":{"node":">=18"}}' });
    const res = runInstaller(dir);
    for (const name of WORKFLOWS) {
      const text = readWf(dir, name);
      assert.ok(text.includes("with: { node-version-file: '.nvmrc' }"), `${name}:\n${text}`);
      assert.ok(!/node-version:\s/.test(text) && !text.includes(cli.NODE_SETUP_PLACEHOLDER), name);
    }
    assert.ok(/Node version: read from \.nvmrc/.test(plainOut(res)), plainOut(res));
  });

  test("C1: a project with .node-version gets node-version-file: .node-version", () => {
    const dir = project({ ".node-version": "22.11.0\n" });
    const res = runInstaller(dir);
    for (const name of WORKFLOWS) {
      assert.ok(readWf(dir, name).includes("with: { node-version-file: '.node-version' }"), name);
    }
    assert.ok(/Node version: read from \.node-version/.test(plainOut(res)));
  });

  test("C1: a project whose package.json declares engines.node gets node-version-file: package.json", () => {
    const dir = project({ "package.json": '{"name":"x","engines":{"node":">=22"}}\n' });
    const res = runInstaller(dir);
    for (const name of WORKFLOWS) {
      assert.ok(readWf(dir, name).includes("with: { node-version-file: 'package.json' }"), name);
    }
    assert.ok(/Node version: read from package\.json \(engines\.node\)/.test(plainOut(res)), plainOut(res));
  });

  test("C1: with none of the three, the major version of the Node running the installer", () => {
    const dir = project({ "package.json": '{"name":"x"}\n' });
    const res = runInstaller(dir);
    for (const name of WORKFLOWS) {
      assert.ok(readWf(dir, name).includes(`with: { node-version: '${MAJOR}' }`), name);
    }
    assert.ok(new RegExp(`Node version: ${MAJOR} \\(the Node running this installer`).test(plainOut(res)), plainOut(res));
  });

  // ── C2 ──

  test("C2: an agy-only install does not get weekly-quality.yml, and is told why", () => {
    const dir = project();
    const res = runInstaller(dir, ["--runtime", "agy"]);
    assert.ok(!fs.existsSync(wf(dir, "weekly-quality.yml")), "weekly-quality.yml was installed for agy alone");
    assert.ok(fs.existsSync(wf(dir, "dependency-audit.yml")) && fs.existsSync(wf(dir, "post-merge-verify.yml")));
    assert.ok(/weekly-quality\.yml not installed/.test(plainOut(res)), plainOut(res));
  });

  test("C2: installs that include claude get weekly-quality.yml", () => {
    for (const extra of [[], ["--runtime", "claude"], ["--runtime", "both"], ["--runtime", "claude,agy"]]) {
      const dir = project();
      runInstaller(dir, extra);
      assert.ok(fs.existsSync(wf(dir, "weekly-quality.yml")), `missing for ${extra.join(" ") || "(default)"}`);
    }
  });

  test("C2: the job runs only when the repository variable DOS_APES_WEEKLY_SWEEP is \"true\"", () => {
    const text = fs.readFileSync(path.join(CI_DIR, "weekly-quality.yml"), "utf8");
    const job = text.slice(text.indexOf("  quality-sweep:"));
    const beforeSteps = job.slice(0, job.indexOf("    steps:"));
    assert.ok(/^    if: \$\{\{ vars\.DOS_APES_WEEKLY_SWEEP == 'true' \}\}$/m.test(beforeSteps),
      "no job-level condition on the variable:\n" + beforeSteps);
  });

  test("C2: the first step fails with a clear message when ANTHROPIC_API_KEY is empty", () => {
    const text = fs.readFileSync(path.join(CI_DIR, "weekly-quality.yml"), "utf8");
    const steps = text.slice(text.indexOf("    steps:")).split(/\n      - /).slice(1);
    const first = steps[0];
    assert.ok(/ANTHROPIC_API_KEY: \$\{\{ secrets\.ANTHROPIC_API_KEY \}\}/.test(first), first);
    assert.ok(/\[ -z "\$ANTHROPIC_API_KEY" \]/.test(first) && /exit 1/.test(first), first);
    assert.ok(/::error::.*ANTHROPIC_API_KEY/.test(first), "no clear message: " + first);
    assert.ok(!/uses: actions\/checkout/.test(first), "the key check is not the first step");
  });

  test("C2: the header says what it does, that every run bills the key's account, and that there is no spending cap", () => {
    const text = fs.readFileSync(path.join(CI_DIR, "weekly-quality.yml"), "utf8");
    const header = text.slice(0, text.indexOf("\nname:"));
    assert.ok(header.split("\n").every((l) => l.startsWith("#")), "the header is not a comment block");
    assert.ok(/Claude Code/.test(header) && /pull request/i.test(header), header);
    assert.ok(/every run bills API usage to the account/i.test(header), header);
    assert.ok(/no spending cap/i.test(header), header);
    assert.ok(/DOS_APES_WEEKLY_SWEEP/.test(header) && /ANTHROPIC_API_KEY/.test(header), header);
  });

  test("C2: the installed weekly-quality.yml is the template with only the Node line filled in", () => {
    const dir = project();
    runInstaller(dir);
    const template = fs.readFileSync(path.join(CI_DIR, "weekly-quality.yml"), "utf8");
    assert.strictEqual(readWf(dir, "weekly-quality.yml"),
      template.replace(cli.NODE_SETUP_PLACEHOLDER, `with: { node-version: '${MAJOR}' }`));
  });

  // ── F2 (CPO ruling 2026-12-10): dependency-audit.yml is off by default ──

  test("F2: dependency-audit.yml runs only when the repository variable DOS_APES_DEPENDENCY_AUDIT is \"true\"", () => {
    const text = fs.readFileSync(path.join(CI_DIR, "dependency-audit.yml"), "utf8");
    const job = text.slice(text.indexOf("\njobs:"));
    const beforeSteps = job.slice(0, job.indexOf("    steps:"));
    assert.ok(/^    if: \$\{\{ vars\.DOS_APES_DEPENDENCY_AUDIT == 'true' \}\}$/m.test(beforeSteps),
      "no job-level condition on the variable:\n" + beforeSteps);
  });

  test("F2: its header says it is known not to succeed as written, and why", () => {
    const text = fs.readFileSync(path.join(CI_DIR, "dependency-audit.yml"), "utf8");
    const header = text.slice(0, text.indexOf("\nname:"));
    assert.ok(header.length > 0 && header.split("\n").every((l) => l.startsWith("#")), "the header is not a comment block");
    assert.ok(/known not to succeed as written/i.test(header), header);
    assert.ok(/DOS_APES_DEPENDENCY_AUDIT/.test(header), header);
    for (const gap of [/permissions/, /git identity/, /GH_TOKEN/, /audit-report\.json/]) assert.ok(gap.test(header), String(gap));
  });

  test("F2: the installed dependency-audit.yml carries the condition and the header", () => {
    const dir = project();
    runInstaller(dir);
    const text = readWf(dir, "dependency-audit.yml");
    assert.ok(text.includes("if: ${{ vars.DOS_APES_DEPENDENCY_AUDIT == 'true' }}") && /known not to succeed/i.test(text));
  });

  test("F2: the README says both scheduled workflows are off by default and dependency-audit does not work yet", () => {
    const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
    const ci = readme.slice(readme.indexOf("## CI Workflows (Optional)"), readme.indexOf("## Configuration"));
    assert.ok(/both scheduled workflows are off by default/i.test(ci), "README CI section");
    assert.ok(/DOS_APES_DEPENDENCY_AUDIT/.test(ci) && /not yet working/i.test(ci));
  });

  // ── C3 ──

  test("C3: an existing workflow file is kept byte for byte, and the skip is reported", () => {
    const mine = "name: mine\non: push\njobs: {}\n";
    const dir = project({ ".github/workflows/post-merge-verify.yml": mine });
    const res = runInstaller(dir);
    assert.strictEqual(readWf(dir, "post-merge-verify.yml"), mine);
    const out = plainOut(res);
    assert.ok(/post-merge-verify\.yml/.test(out.split("\n").filter((l) => /already exists|kept|skipped/i.test(l)).join("\n")),
      "the skipped file is not named:\n" + out);
    assert.ok(fs.existsSync(wf(dir, "dependency-audit.yml")) && fs.existsSync(wf(dir, "weekly-quality.yml")),
      "the other workflows were not installed");
  });

  test("C3: a second install changes no workflow file and reports all of them as kept", () => {
    const dir = project();
    runInstaller(dir);
    for (const name of WORKFLOWS) fs.appendFileSync(wf(dir, name), "# edited by the project\n");
    const before = WORKFLOWS.map((n) => readWf(dir, n));
    const res = runInstaller(dir);
    assert.deepStrictEqual(WORKFLOWS.map((n) => readWf(dir, n)), before);
    for (const name of WORKFLOWS) assert.ok(plainOut(res).includes(name), `${name} not reported`);
  });

  test("C3: a workflow of the project's own, with another name, is left alone", () => {
    const dir = project({ ".github/workflows/ci.yml": "name: ci\n" });
    runInstaller(dir);
    assert.strictEqual(readWf(dir, "ci.yml"), "name: ci\n");
  });

  test("--no-ci installs no workflow", () => {
    const dir = project();
    runInstaller(dir, ["--no-ci"]);
    assert.ok(!fs.existsSync(path.join(dir, ".github")));
  });
});

// ─── Installer — --yes asks nothing (M-0019 D) ──────────────────────────────

group("installer — --yes asks nothing; a prompt at end of input exits 1 (M-0019 D)", () => {
  const { spawnSync } = require("child_process");
  const cli = require("./cli.js");
  const CLI = path.join(__dirname, "cli.js");

  function project(files = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dos-apes-cli-yes-"));
    tmpRoots.push(dir);
    spawnSync("git", ["init", "-q"], { cwd: dir });
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    }
    return dir;
  }

  // stdin: "none" gives the installer no stdin at all; a string is piped in
  // and then closed.
  function runCli(dir, args, stdin = "none") {
    const res = spawnSync(process.execPath, [CLI, ...args], {
      cwd: dir,
      encoding: "utf8",
      timeout: 120000,
      ...(stdin === "none" ? { stdio: ["ignore", "pipe", "pipe"] } : { input: stdin }),
    });
    res.plain = (res.stdout || "").replace(/\x1b\[[0-9;]*m/g, "");
    return res;
  }

  const installed = (dir) => fs.existsSync(path.join(dir, ".claude", "settings.json"));

  test("the rule: a project manifest or a non-empty src/ or app/ means brownfield", () => {
    assert.strictEqual(cli.detectProjectType(project()).type, "greenfield");
    assert.strictEqual(cli.detectProjectType(project({ "README.md": "# x\n", ".gitignore": "x\n" })).type, "greenfield");
    for (const manifest of cli.PROJECT_MANIFESTS) {
      const found = cli.detectProjectType(project({ [manifest]: "x\n" }));
      assert.strictEqual(found.type, "brownfield", manifest);
      assert.ok(found.reason.includes(manifest), found.reason);
    }
    assert.strictEqual(cli.detectProjectType(project({ "src/index.js": "x\n" })).type, "brownfield");
    assert.strictEqual(cli.detectProjectType(project({ "app/page.tsx": "x\n" })).type, "brownfield");
  });

  test("the rule: an empty src/, and what an earlier install left behind, do not make a project brownfield", () => {
    const dir = project();
    fs.mkdirSync(path.join(dir, "src"));
    assert.strictEqual(cli.detectProjectType(dir).type, "greenfield");
    const again = project({ "scripts/verify-run.js": "x\n", "lib/mission-tracker.js": "x\n", "CLAUDE.md": "x\n", ".planning/PROJECT.md": "x\n" });
    assert.strictEqual(cli.detectProjectType(again).type, "greenfield");
  });

  test("--yes with no type flag and no stdin: an empty directory installs as greenfield, and says so", () => {
    const dir = project();
    const res = runCli(dir, ["--local", "--yes", "--no-ci"]);
    assert.strictEqual(res.status, 0, res.stderr || res.stdout);
    assert.ok(installed(dir), "nothing was installed");
    assert.ok(/Project type: greenfield \(chosen by --yes/.test(res.plain), res.plain);
    assert.ok(!/What type of project\?/.test(res.plain), "the installer still asked");
    assert.ok(/\*\*Type:\*\* greenfield/.test(fs.readFileSync(path.join(dir, ".planning", "PROJECT.md"), "utf8")));
  });

  test("--yes with no type flag and no stdin: a directory with package.json installs as brownfield, and says so", () => {
    const dir = project({ "package.json": '{"name":"x"}\n' });
    const res = runCli(dir, ["--local", "--yes", "--no-ci"]);
    assert.strictEqual(res.status, 0, res.stderr || res.stdout);
    assert.ok(installed(dir), "nothing was installed");
    assert.ok(/Project type: brownfield \(chosen by --yes: package\.json found\)/.test(res.plain), res.plain);
    assert.ok(!/What type of project\?/.test(res.plain));
  });

  test("--yes alone (no --local, no type, no stdin) asks nothing and installs", () => {
    const dir = project();
    const res = runCli(dir, ["--yes", "--no-ci"]);
    assert.strictEqual(res.status, 0, res.stderr || res.stdout);
    assert.ok(installed(dir));
    assert.ok(!/Choose \(/.test(res.plain), "a prompt was printed:\n" + res.plain);
  });

  test("--greenfield and --brownfield still decide, whatever the directory holds", () => {
    const dir = project({ "package.json": '{"name":"x"}\n' });
    const res = runCli(dir, ["--local", "--yes", "--greenfield", "--no-ci"]);
    assert.strictEqual(res.status, 0);
    assert.ok(!/chosen by --yes/.test(res.plain));
    assert.ok(/\*\*Type:\*\* greenfield/.test(fs.readFileSync(path.join(dir, ".planning", "PROJECT.md"), "utf8")));
  });

  test("--help states the rule", () => {
    const res = runCli(project(), ["--help"]);
    assert.strictEqual(res.status, 0);
    assert.ok(/brownfield when the directory already holds/.test(res.plain), res.plain);
    for (const word of ["package.json", "src/", "app/", "greenfield"]) assert.ok(res.plain.includes(word), word);
  });

  test("without --yes and with no stdin: exit 1 with a message, nothing installed", () => {
    const dir = project();
    const res = runCli(dir, ["--local"]);
    assert.strictEqual(res.status, 1, `exit ${res.status}\n${res.stdout}\n${res.stderr}`);
    assert.ok(/input ended before/i.test(res.stderr), res.stderr);
    assert.ok(/--yes/.test(res.stderr), "the message does not say how to run unattended: " + res.stderr);
    assert.ok(!installed(dir));
  });

  test("input that ends part-way through the prompts: exit 1, naming the prompt that got no answer", () => {
    const dir = project();
    // Runtime: 1 (claude). Project type: 1 (greenfield). Then input ends.
    const res = runCli(dir, ["--local"], "1\n1\n");
    assert.strictEqual(res.status, 1, `exit ${res.status}\n${res.stdout}\n${res.stderr}`);
    assert.ok(/input ended before "Project name" was answered/i.test(res.stderr), res.stderr);
    assert.ok(!installed(dir));
  });

  test("piped answers are read in order, one per prompt", () => {
    const dir = project();
    // location: 1 local; runtime: 2 agy; then input ends at "What type of project?"
    const res = runCli(dir, [], "1\n2\n");
    assert.strictEqual(res.status, 1);
    assert.ok(/input ended before "What type of project\?" was answered/i.test(res.stderr), res.stderr);
  });

  test("a full set of piped answers installs", () => {
    const dir = project();
    // runtime 1, type 2 (brownfield), name, description, product, deploy 1, testing 1
    const res = runCli(dir, ["--local", "--no-ci"], "1\n2\nMy App\nA thing\nA web app\n1\n1\n");
    assert.strictEqual(res.status, 0, `exit ${res.status}\n${res.stdout}\n${res.stderr}`);
    assert.ok(installed(dir));
    assert.ok(/^# My App/m.test(fs.readFileSync(path.join(dir, "CLAUDE.md"), "utf8")));
  });
});

// ─── Summary ─────────────────────────────────────────────────────────────────

cleanupFixtures();

process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  for (const { name, err } of failures) {
    process.stdout.write(`\nFAIL: ${name}\n${err && err.stack ? err.stack : err}\n`);
  }
  process.exit(1);
}
