#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const readline = require("readline");

const FRAMEWORK_DIR = path.join(__dirname, "..", "framework");
const { version: VERSION } = require("../package.json");
const runtimes = require("../framework/scripts/runtimes.js");
const hookAdapter = require("../framework/scripts/runtime-hook-adapter.js");
const hookUpgrade = require("./hook-upgrade.js");

// ─── ANSI Colors ────────────────────────────────────────────────────────────

const c = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  magenta: "\x1b[35m",
  cyan: "\x1b[36m",
  red: "\x1b[31m",
  white: "\x1b[37m",
};

function print(msg, color = "") {
  console.log(`${color}${msg}${c.reset}`);
}

function printStep(label, detail) {
  console.log(`  ${c.green}✓${c.reset} ${c.bold}${label}${c.reset} ${c.dim}${detail}${c.reset}`);
}

function printSkip(label, detail) {
  console.log(`  ${c.yellow}→${c.reset} ${c.dim}${label} ${detail}${c.reset}`);
}

function printWarn(msg) {
  console.log(`  ${c.yellow}⚠${c.reset} ${msg}`);
}

// ─── Banner ─────────────────────────────────────────────────────────────────

function printBanner() {
  // Read external banner file if available, otherwise use inline
  const bannerPath = path.join(__dirname, "..", "assets", "banner.txt");
  if (fs.existsSync(bannerPath)) {
    const banner = fs.readFileSync(bannerPath, "utf8");
    console.log(`${c.cyan}${banner}${c.reset}`);
  } else {
    console.log(`
${c.cyan}╔══════════════════════════════════════════════════════════════╗
║                                                              ║
║           🦍🦍  Dos Apes Super Agent Framework  🦍🦍          ║
║                                                              ║
╚══════════════════════════════════════════════════════════════╝${c.reset}`);
  }

  console.log(`${c.bold}              Dos Apes Super Agent Framework v${VERSION}${c.reset}`);
  console.log(`${c.cyan}                  "We ain't monkeying around with code!"${c.reset}`);
  console.log();
  console.log(`${c.dim}  Built on Claude Code Agent Teams + Tasks API${c.reset}`);
  console.log(`${c.dim}  Skills-based architecture · 8-level verification · Automated quality gates${c.reset}`);
  console.log();
}

// ─── Prompt Helper ──────────────────────────────────────────────────────────

// One readline interface for the whole run, with the lines it has read
// queued. A new interface per question (how this worked before 4.3.0) loses
// piped input: the first interface reads ahead and the next one never sees
// those lines.
const promptState = { rl: null, lines: [], waiter: null, ended: false };

function openPrompt() {
  if (promptState.rl) return;
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: process.stdin.isTTY === true,
  });
  rl.on("line", (line) => {
    if (promptState.waiter) {
      const deliver = promptState.waiter;
      promptState.waiter = null;
      deliver(line);
    } else {
      promptState.lines.push(line);
    }
  });
  rl.on("close", () => {
    promptState.ended = true;
    if (promptState.waiter) {
      const deliver = promptState.waiter;
      promptState.waiter = null;
      deliver(null);
    }
  });
  promptState.rl = rl;
}

// Called once the last question has been answered, so stdin no longer keeps
// the process alive.
function closePrompt() {
  if (promptState.rl) {
    promptState.rl.close();
    promptState.rl = null;
  }
}

// A prompt that reaches end of input stops the installer with exit 1
// (M-0019 D). Every prompt comes before the first file is written, so
// nothing has been installed at that point. Before 4.3.0 the process simply
// ran out of work here and exited 0 having installed nothing.
function endOfInput(label) {
  process.stdout.write("\n");
  console.error(
    `${c.red}  Input ended before "${label}" was answered. Nothing was installed.${c.reset}\n` +
    "  To install without prompts, pass --yes. Add --greenfield or --brownfield to choose the\n" +
    "  project type yourself, and --local or --global to choose where it goes."
  );
  process.exit(1);
}

// Prints `text` and resolves with the next line of input.
function readAnswer(label, text) {
  openPrompt();
  process.stdout.write(text);
  return new Promise((resolve) => {
    const deliver = (line) => {
      if (line === null) endOfInput(label);
      else resolve(line);
    };
    if (promptState.lines.length > 0) deliver(promptState.lines.shift());
    else if (promptState.ended) deliver(null);
    else promptState.waiter = deliver;
  });
}

async function ask(question, defaultValue = "") {
  const suffix = defaultValue ? ` ${c.dim}(${defaultValue})${c.reset}` : "";
  const answer = await readAnswer(question, `${c.white}  ${question}${suffix}: ${c.reset}`);
  return answer.trim() || defaultValue;
}

async function askChoice(question, options) {
  console.log(`\n${c.bold}  ${question}${c.reset}`);
  options.forEach((opt, i) => {
    console.log(`    ${c.cyan}${i + 1}.${c.reset} ${opt.label}${opt.desc ? c.dim + " — " + opt.desc + c.reset : ""}`);
  });
  console.log();

  const answer = await readAnswer(question, `${c.white}  Choose (1-${options.length}): ${c.reset}`);
  const idx = parseInt(answer, 10) - 1;
  return idx >= 0 && idx < options.length ? options[idx].value : options[0].value; // default to first
}

async function askMultiChoice(question, options) {
  console.log(`\n${c.bold}  ${question}${c.reset}`);
  options.forEach((opt, i) => {
    console.log(`    ${c.cyan}${i + 1}.${c.reset} ${opt.label}${opt.desc ? c.dim + " — " + opt.desc + c.reset : ""}`);
  });
  console.log();

  const answer = await readAnswer(question, `${c.white}  Choose (comma-separated, e.g. 1,3): ${c.reset}`);
  const indices = answer.split(",").map(s => parseInt(s.trim(), 10) - 1);
  const selected = indices
    .filter(i => i >= 0 && i < options.length)
    .map(i => options[i].value);
  return selected.length > 0 ? selected : [options[0].value];
}

// ─── Project type under --yes (M-0019 D) ────────────────────────────────────

// A file that says "there is a project here already".
const PROJECT_MANIFESTS = Object.freeze([
  "package.json", "pyproject.toml", "requirements.txt", "go.mod", "Cargo.toml",
  "pom.xml", "build.gradle", "build.gradle.kts", "Gemfile", "composer.json",
]);
// Source directories that count when they hold at least one entry. lib/ and
// scripts/ are not in the list: the framework installs both itself.
const PROJECT_SOURCE_DIRS = Object.freeze(["src", "app"]);

/**
 * The project type --yes chooses when neither --greenfield nor --brownfield
 * is given: brownfield when the directory already holds a project manifest
 * (PROJECT_MANIFESTS) or a non-empty src/ or app/ directory, otherwise
 * greenfield. Returns { type, reason }.
 */
function detectProjectType(dir) {
  for (const name of PROJECT_MANIFESTS) {
    try {
      if (fs.statSync(path.join(dir, name)).isFile()) return { type: "brownfield", reason: `${name} found` };
    } catch (_) {
      /* not there */
    }
  }
  for (const name of PROJECT_SOURCE_DIRS) {
    try {
      if (fs.readdirSync(path.join(dir, name)).length > 0) return { type: "brownfield", reason: `${name}/ is not empty` };
    } catch (_) {
      /* not a directory */
    }
  }
  return { type: "greenfield", reason: "no project manifest and no src/ or app/ files found" };
}

// ─── File Operations ────────────────────────────────────────────────────────

// CRLF → LF on raw bytes. A CR that is not followed by LF is left alone.
function stripCarriageReturns(buf) {
  if (!buf.includes(0x0d)) return buf;
  const out = Buffer.alloc(buf.length);
  let n = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0x0d && buf[i + 1] === 0x0a) continue;
    out[n++] = buf[i];
  }
  return out.subarray(0, n);
}

function copyDir(src, dest, label) {
  if (!fs.existsSync(src)) {
    printWarn(`Source not found: ${src}`);
    return 0;
  }

  let count = 0;

  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dest, { recursive: true });
  }

  const entries = fs.readdirSync(src, { withFileTypes: true });

  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);

    if (entry.isDirectory()) {
      count += copyDir(srcPath, destPath, label);
    } else {
      if (entry.name.endsWith(".sh")) {
        // A shell script is written with LF whatever the source has: bash on
        // macOS and Linux cannot run a CRLF script (M-0018 A5; packages up to
        // 4.2.0 shipped CRLF). Every other file is copied byte for byte.
        fs.writeFileSync(destPath, stripCarriageReturns(fs.readFileSync(srcPath)));
      } else {
        fs.copyFileSync(srcPath, destPath);
      }
      count++;

      // Make shell scripts executable on Unix
      if (entry.name.endsWith(".sh")) {
        try {
          fs.chmodSync(destPath, "755");
        } catch (_) {
          // Windows doesn't support chmod
        }
      }
    }
  }

  return count;
}

// ─── CI workflow templates (M-0019 C) ───────────────────────────────────────

// The line every template in framework/ci/ carries where setup-node's input
// goes. No template names a Node version; the installer fills this in.
const NODE_SETUP_PLACEHOLDER = "with: { node-version: '__DOS_APES_NODE_VERSION__' }";

// Workflows that need Claude Code in CI. Installed only when the runtime set
// includes claude. weekly-quality.yml runs `claude-code -p` and reads
// CLAUDE.md; an agy-only project has neither. There is no agy equivalent:
// headless agy in GitHub Actions has not been measured.
const CLAUDE_ONLY_WORKFLOWS = Object.freeze(["weekly-quality.yml"]);

/**
 * Where an installed workflow gets its Node version (C1), in this order:
 *   1. .nvmrc or .node-version in the project  → node-version-file: <file>
 *   2. package.json that declares engines.node → node-version-file: package.json
 *   3. the major version of the Node running the installer → node-version: 'N'
 * Returns { kind: "file", file } or { kind: "version", version }.
 */
function resolveNodeVersionSource(projectDir, nodeVersion = process.versions.node) {
  for (const file of [".nvmrc", ".node-version"]) {
    try {
      if (fs.statSync(path.join(projectDir, file)).isFile()) return { kind: "file", file };
    } catch (_) {
      /* not there */
    }
  }
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(projectDir, "package.json"), "utf8"));
    const engine = pkg && pkg.engines && pkg.engines.node;
    if (typeof engine === "string" && engine.trim() !== "") return { kind: "file", file: "package.json" };
  } catch (_) {
    /* no package.json, or not JSON */
  }
  return { kind: "version", version: String(nodeVersion).split(".")[0] };
}

function nodeSetupLine(source) {
  return source.kind === "file"
    ? `with: { node-version-file: '${source.file}' }`
    : `with: { node-version: '${source.version}' }`;
}

function describeNodeSource(source) {
  if (source.kind === "version") {
    return `Node version: ${source.version} (the Node running this installer; the project has no .nvmrc, .node-version or engines.node)`;
  }
  return `Node version: read from ${source.file}${source.file === "package.json" ? " (engines.node)" : ""}`;
}

/**
 * Install the workflow templates in `srcDir` into `destDir` (C1–C3).
 *   - The Node placeholder is filled from resolveNodeVersionSource.
 *   - A workflow in CLAUDE_ONLY_WORKFLOWS is left out unless `runtimeIds`
 *     includes "claude".
 *   - A file that already exists in `destDir` is never overwritten.
 * Returns { written, skipped, excluded, node } (file names, sorted).
 */
function installWorkflows({ srcDir, destDir, projectDir, runtimeIds, nodeVersion } = {}) {
  const node = resolveNodeVersionSource(projectDir, nodeVersion);
  const out = { written: [], skipped: [], excluded: [], node };
  if (!fs.existsSync(srcDir)) return out;
  const forClaude = Array.isArray(runtimeIds) && runtimeIds.includes("claude");
  const names = fs.readdirSync(srcDir, { withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => e.name)
    .sort();
  for (const name of names) {
    if (CLAUDE_ONLY_WORKFLOWS.includes(name) && !forClaude) {
      out.excluded.push(name);
      continue;
    }
    const dest = path.join(destDir, name);
    if (fs.existsSync(dest)) {
      out.skipped.push(name);
      continue;
    }
    fs.mkdirSync(destDir, { recursive: true });
    const text = stripCarriageReturns(fs.readFileSync(path.join(srcDir, name)))
      .toString("utf8")
      .split(NODE_SETUP_PLACEHOLDER)
      .join(nodeSetupLine(node));
    fs.writeFileSync(dest, text);
    out.written.push(name);
  }
  return out;
}

// ─── Verification checks (M-0019 A1) ────────────────────────────────────────

// The package manager a lockfile in `dir` names, or null.
/**
 * The project-relative paths this installer writes that control agents or
 * evidence: every file under scripts/ and lib/ (what copyDir copies from
 * framework/scripts and framework/lib), plus the hook wiring of each
 * runtime. Written to .dos-apes/framework-files.json on every install, so
 * lib/review-policy.js can tell a framework file from a project's own file
 * in scripts/: a mission that changes one of these always goes to a person
 * (M-0020 B1). The list is read from the directories, never kept by hand: a
 * script added to framework/scripts is on it without another edit.
 *
 *   opts.frameworkDir  default: this package's framework/
 *   opts.runtimeIds    ["claude"], ["agy"] or both
 *   opts.scripts       false for --no-hooks: scripts/ and lib/ are not installed
 */
function frameworkFileManifest({ frameworkDir = FRAMEWORK_DIR, runtimeIds = [runtimes.DEFAULT_RUNTIME], scripts = true } = {}) {
  const walk = (dir, prefix) => {
    if (!fs.existsSync(dir)) return [];
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) out.push(...walk(path.join(dir, entry.name), `${prefix}${entry.name}/`));
      else out.push(`${prefix}${entry.name}`);
    }
    return out;
  };
  const files = [];
  if (scripts) {
    files.push(...walk(path.join(frameworkDir, "scripts"), "scripts/"));
    files.push(...walk(path.join(frameworkDir, "lib"), "lib/"));
  }
  if (runtimeIds.includes("claude")) files.push(".claude/settings.json");
  if (runtimeIds.includes("agy") && scripts) files.push(`.agents/${runtimes.RUNTIMES.agy.hooksFile}`);
  return { version: VERSION, files: [...new Set(files)].sort() };
}

function detectPackageManager(dir) {
  if (fs.existsSync(path.join(dir, "bun.lockb")) || fs.existsSync(path.join(dir, "bun.lock"))) return "bun";
  if (fs.existsSync(path.join(dir, "pnpm-lock.yaml"))) return "pnpm";
  if (fs.existsSync(path.join(dir, "yarn.lock"))) return "yarn";
  if (fs.existsSync(path.join(dir, "package-lock.json"))) return "npm";
  return null;
}

/**
 * The content of a new .dos-apes/verification.json: the named checks
 * scripts/verify-run.js will run, each with its pyramid level and command.
 *
 * The set and the levels are the ones the framework already documents:
 * apes-verify.md STEP 1 and STEP 2 (build, typecheck, lint, test, coverage,
 * integration, audit, secrets, e2e, visual) and the testing skill's pyramid
 * (doc-drift, L1.5). L0.5 and L8 are written by their own scripts and L4 has
 * no command, so none of the three is a check here.
 *
 *   opts.packageManager  npm | pnpm | yarn | bun (default npm)
 *   opts.scripts         false when scripts/ was not installed (--no-hooks):
 *                        the three check-*.sh checks are then left out
 */
function defaultVerificationConfig({ packageManager = "npm", scripts = true } = {}) {
  const pm = ["npm", "pnpm", "yarn", "bun"].includes(packageManager) ? packageManager : "npm";
  const run = `${pm} run`;
  const audit = {
    npm: "npm audit --audit-level=high",
    pnpm: "pnpm audit --audit-level=high",
    yarn: "yarn audit --level high",
    bun: "bun audit --audit-level=high",
  }[pm];
  const checks = {};
  checks.build = { level: "L0", command: `${run} build` };
  checks.typecheck = { level: "L1", command: `${run} typecheck` };
  checks.lint = { level: "L1", command: `${run} lint` };
  if (scripts) checks["doc-drift"] = { level: "L1.5", command: "bash scripts/check-doc-drift.sh" };
  checks.test = { level: "L2", command: pm === "bun" ? "bun run test" : `${pm} test` };
  if (scripts) checks.coverage = { level: "L2.5", command: "bash scripts/check-coverage.sh" };
  checks.integration = { level: "L3", command: `${run} test:integration` };
  checks.audit = { level: "L5", command: audit };
  if (scripts) checks.secrets = { level: "L5", command: "bash scripts/check-secrets.sh" };
  checks.e2e = { level: "L6", command: "npx playwright test" };
  checks.visual = { level: "L7", command: "npx playwright test --project=visual-regression" };
  return { checks };
}

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
    return true;
  }
  return false;
}

// ─── Brain file generator (CLAUDE.md, GEMINI.md) ────────────────────────────

// Who reads the brain file, by runtime id.
const BRAIN_FILE_READER = { claude: "Claude", agy: "Antigravity" };

/**
 * The project brain file for one runtime: CLAUDE.md for `claude`, GEMINI.md
 * for `agy` (the file name is the registry's `brainFile`). One generator for
 * both; the two differ only in the line that names the reader.
 */
// The one line the "language" setting of .dos-apes/project-config.json adds
// to a new brain file (M-0020 F). "en-US" has fixed wording; another value
// names that language; null, absent or anything that is not one line of text
// adds nothing.
function languageLine(language) {
  if (typeof language !== "string") return "";
  const value = language.trim();
  if (!value || /[\r\n]/.test(value)) return "";
  if (value === "en-US") {
    return "**Language:** US English only, in user-facing text, code names, comments, missions and docs.";
  }
  return `**Language:** ${value} only, in user-facing text, comments, missions and docs.`;
}

// The language a new brain file is written for: the project's own
// project-config.json when it has one (no "language" key there means no
// line), otherwise the shipped template's (a new install).
function installLanguage(installBase) {
  const own = path.join(installBase, ".dos-apes", "project-config.json");
  const file = fs.existsSync(own) ? own : path.join(FRAMEWORK_DIR, "templates", "project-config.json");
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed.language : null;
  } catch (_) {
    return null;
  }
}

function generateBrainFile(config, runtimeId = runtimes.DEFAULT_RUNTIME) {
  if (!runtimes.getRuntime(runtimeId) || !BRAIN_FILE_READER[runtimeId]) {
    throw new Error(`generateBrainFile: unknown runtime ${JSON.stringify(runtimeId)} — expected one of: ${runtimes.RUNTIME_IDS.join(", ")}`);
  }
  const reader = BRAIN_FILE_READER[runtimeId];
  const {
    projectName,
    description,
    projectType,
    frontend,
    backend,
    database,
    styling,
    testing,
    deployment,
    packageManager,
    productDescription,
    deployTarget,
    testingStrategy,
  } = config;

  const techStackLines = [];
  if (frontend) techStackLines.push(`- **Frontend:** ${frontend}`);
  if (backend) techStackLines.push(`- **Backend:** ${backend}`);
  if (database) techStackLines.push(`- **Database:** ${database}`);
  if (styling) techStackLines.push(`- **Styling:** ${styling}`);
  if (testing) techStackLines.push(`- **Testing:** ${testing}`);
  if (deployment) techStackLines.push(`- **Deployment:** ${deployment}`);

  // Deploy target label mapping
  const deployTargetLabels = {
    vercel: "Vercel",
    railway: "Railway",
    gcp: "Google Cloud (GCP)",
    aws: "AWS",
    azure: "Azure",
    "github-pages": "GitHub Pages (static)",
    docker: "Docker / self-hosted",
    undecided: "Not decided yet",
  };

  // Testing strategy label mapping
  const testingStrategyLabels = {
    localhost: "Local dev server (localhost)",
    preview: "Preview deployments (Vercel/Netlify previews)",
    staging: "Cloud staging environment",
    "ci-only": "CI-only (no manual testing)",
  };

  const deploySection = deployTarget
    ? `## Deployment\n\n- **Target:** ${deployTargetLabels[deployTarget] || deployTarget}`
    : "";

  let testSection = "";
  if (testingStrategy && testingStrategy.length > 0) {
    const strategyLines = testingStrategy.map(s => `- ${testingStrategyLabels[s] || s}`).join("\n");
    testSection = `## Testing Strategy\n\n${strategyLines}`;
    const hasBrowserEnv = testingStrategy.some(s => ["localhost", "preview", "staging"].includes(s));
    if (!hasBrowserEnv) {
      testSection += `\n\n> **Note:** No browser testing environment selected. L6 (E2E/Browser) and L7 (Visual Regression) verification levels are deferred until a test environment is configured.`;
    }
  }

  const pm = packageManager || "npm";
  const run = pm === "yarn" ? "yarn" : pm === "pnpm" ? "pnpm" : pm === "bun" ? "bun" : "npm run";

  let claudeMd = `# ${projectName || "Project"}

> This file is read by ${reader} at the start of every session. Keep it under 2000 tokens.
${languageLine(config.language) ? `\n${languageLine(config.language)}\n` : ""}
## Overview

${description || "[Describe what this project is and its current state]"}

## Tech Stack

${techStackLines.length > 0 ? techStackLines.join("\n") : "- **TBD** — Run /apes-build with a PRD to set up tech stack"}

${deploySection}

${testSection}

## Commands

\`\`\`bash
${run} dev          # Start dev server
${run} build        # Production build
${run} test         # Run tests
${run} lint         # Lint
${run} typecheck    # TypeScript check
\`\`\`

## Dos Apes Commands

\`\`\`bash
# Build
/apes-build          # Full autonomous build from PRD
/apes-feature        # Add feature to existing codebase
/apes-fix            # Test-first bug fix
/apes-refactor       # Behavior-preserving refactor

# Quality
/apes-verify         # 8-level verification pyramid
/apes-review         # Code review with security audit
/apes-test-e2e       # Generate and run E2E tests
/apes-test-visual    # Visual regression testing
/apes-test-a11y      # Accessibility audit
/apes-security-scan  # Full security pipeline

# Info
/apes-status         # Progress and git state
/apes-metrics        # Session and project metrics
/apes-map            # Analyze existing codebase
/apes-help           # All commands
\`\`\`

## Conventions

- TypeScript strict mode · No \`any\`
- Functional components · Named exports
- Co-located tests: \`Component.tsx\` + \`Component.test.tsx\`
- Git: \`feat/\`, \`fix/\`, \`refactor/\` branches · Conventional commits · Squash merge

## Model Guidance

- Solo work / simple tasks: Lead handles directly
- Complex implementation: Spawn builder teammate
- Use teams for parallelizable work only

## Key Decisions

_Add architecture decisions here as the project evolves._

## Known Issues

_Track recurring issues here. Remove when resolved._

---

_Managed by [Dos Apes Super Agent Framework v${VERSION}](https://github.com/dos-apes/dos-apes-super-agent-framework)_
`;

  return claudeMd;
}

// ─── Windows Hook Un-patching ───────────────────────────────────────────────

/**
 * Reverse migration for installs patched by the retired patchHooksForWindows.
 * Claude Code executes hook commands through Git Bash natively on Windows
 * (docs /en/hooks: "sh -c on macOS and Linux, Git Bash on Windows"), so the
 * old `scripts\run-hook.cmd …` rewrite is doubly broken there: bash eats the
 * backslash (`scriptsrun-hook.cmd: command not found`) and the cmd wrapper
 * targets an execution model that no longer exists. Restore the original
 * `bash scripts/*.sh` / inline forms. Returns true if anything changed.
 */
function unpatchWindowsHooks(settings) {
  if (!settings.hooks) return false;
  let changed = false;

  for (const hookGroups of Object.values(settings.hooks)) {
    if (!Array.isArray(hookGroups)) continue;
    for (const group of hookGroups) {
      if (!group.hooks || !Array.isArray(group.hooks)) continue;
      for (const hook of group.hooks) {
        if (hook.type !== "command" || typeof hook.command !== "string") continue;

        // Inline form: scripts\run-hook.cmd -c "escaped command"
        const inlineMatch = hook.command.match(/^scripts\\run-hook\.cmd\s+-c\s+"([\s\S]*)"$/);
        if (inlineMatch) {
          hook.command = inlineMatch[1].replace(/\\"/g, '"');
          changed = true;
          continue;
        }
        // Script form: scripts\run-hook.cmd scripts/foo.sh [args]
        const scriptMatch = hook.command.match(/^scripts\\run-hook\.cmd\s+(scripts\/[\w.-]+\.sh(?:\s+.*)?)$/);
        if (scriptMatch) {
          hook.command = `bash ${scriptMatch[1]}`;
          changed = true;
        }
      }
    }
  }
  return changed;
}

// ─── Settings.json Customizer ───────────────────────────────────────────────

/**
 * Enumerate the shipped command and skill files and emit the Skill permission
 * rules for them. Commands are user-invocable with arguments, so each gets an
 * exact + args pair; domain skills are loaded by teammates without arguments,
 * so each gets an exact rule only. Name globs like Skill(apes-*) are not
 * supported by the permission syntax — enumeration is the only option.
 *
 * Returns [] when neither directory yields a name, so the caller can fall
 * back to the static Skill rules shipped in settings.json.
 */
function generateSkillRules(commandsDir, skillsDir) {
  const mdNames = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir);
    } catch (_) {
      return [];
    }
    return entries
      .filter((f) => f.endsWith(".md") && f.toLowerCase() !== "readme.md")
      .map((f) => path.basename(f, ".md"))
      .sort();
  };

  const rules = [];
  for (const name of mdNames(commandsDir)) {
    rules.push(`Skill(${name})`, `Skill(${name} *)`);
  }
  for (const name of mdNames(skillsDir)) {
    rules.push(`Skill(${name})`);
  }
  return rules;
}

function customizeSettings(config, frameworkDir = FRAMEWORK_DIR) {
  const settingsPath = path.join(frameworkDir, "settings.json");

  if (!fs.existsSync(settingsPath)) {
    printWarn("settings.json template not found — using defaults");
    return JSON.stringify({ permissions: {}, hooks: {} }, null, 2);
  }

  let settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));

  // Remove v1 artifacts if present
  delete settings.contextFiles;
  delete settings._comment;

  // Regenerate Skill allow rules from the shipped command/skill inventory so
  // new skills auto-enroll; the static list in settings.json is the fallback
  // when enumeration comes up empty.
  if (settings.permissions && Array.isArray(settings.permissions.allow)) {
    const generated = generateSkillRules(
      path.join(frameworkDir, "commands"),
      path.join(frameworkDir, "skills")
    );
    if (generated.length > 0) {
      const nonSkillRules = settings.permissions.allow.filter(
        (rule) => typeof rule !== "string" || !rule.startsWith("Skill(")
      );
      settings.permissions.allow = [...generated, ...nonSkillRules];
    } else {
      printWarn("could not enumerate commands/skills — keeping static Skill rules");
    }
  }

  // Stamp the real package version so the shipped value can't drift
  if (settings.env && typeof settings.env.DOS_APES_VERSION === "string") {
    settings.env.DOS_APES_VERSION = VERSION;
  }

  // Hook commands ship unchanged on every platform — Claude Code runs them
  // through Git Bash natively on Windows. The two PreToolUse guards are
  // launched through `node scripts/run-hook.js --blocking` (M-0015), the
  // other hooks as `bash scripts/*.sh`.

  // Add cloud CLI permissions based on deploy target
  if (config.deployTarget === "gcp") {
    settings.permissions.allow.push("Bash(gcloud *)");
  } else if (config.deployTarget === "aws") {
    settings.permissions.allow.push("Bash(aws *)");
  } else if (config.deployTarget === "azure") {
    settings.permissions.allow.push("Bash(az *)");
  }

  return JSON.stringify(settings, null, 2);
}

// ─── Runtimes (M-0017 D) ────────────────────────────────────────────────────
//
// The installer can set a project up for Claude Code (`claude`, the default),
// for Google Antigravity's CLI (`agy`), or for both. The registry of runtimes
// is framework/scripts/runtimes.js; everything that differs per runtime at
// install time is in this section.
//
// framework/commands/*.md and framework/skills/*.md are written for Claude
// Code and are never edited to suit Antigravity. An agy install derives its
// files from them here.

const RUNTIME_CHOICES = [
  { value: "claude", label: "Claude Code", desc: ".claude/ and CLAUDE.md — the default" },
  { value: "agy", label: "Antigravity (agy CLI)", desc: ".agents/ and GEMINI.md" },
  { value: "both", label: "Both", desc: "Claude Code and Antigravity side by side" },
];

/**
 * The runtimes named by --runtime, in registry order, or null when the flag
 * is absent. Accepts `--runtime <list>` and `--runtime=<list>`; the list is
 * comma-separated registry keys, and `both` stands for every runtime.
 * Throws on a missing value, an unknown key, or a repeated flag.
 */
function resolveRuntimes(args) {
  const known = `expected a comma-separated list of: ${runtimes.RUNTIME_IDS.join(", ")} (or "both")`;
  let value = null;
  let seen = 0;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--runtime") {
      seen++;
      const next = args[i + 1];
      if (typeof next !== "string" || next.startsWith("-")) {
        throw new Error(`--runtime needs a value — ${known}`);
      }
      value = next;
      i++;
    } else if (arg.startsWith("--runtime=")) {
      seen++;
      value = arg.slice("--runtime=".length);
    }
  }
  if (seen === 0) return null;
  if (seen > 1) throw new Error(`--runtime was given ${seen} times — give it once. ${known}`);

  const chosen = new Set();
  const parts = value.split(",").map((p) => p.trim()).filter((p) => p !== "");
  if (parts.length === 0) throw new Error(`--runtime needs a value — ${known}`);
  for (const part of parts) {
    if (part === "both") {
      for (const id of runtimes.RUNTIME_IDS) chosen.add(id);
    } else if (runtimes.getRuntime(part)) {
      chosen.add(part);
    } else {
      throw new Error(`--runtime: unknown runtime "${part}" — ${known}`);
    }
  }
  return runtimes.RUNTIME_IDS.filter((id) => chosen.has(id));
}

// Antigravity preloads a skill's SKILL.md and stops reading at this many
// bytes. Longer skills continue in references/part-N.md.
const AGY_MAX_FILE_BYTES = 24000;
const AGY_MAX_PART_LINES = 700;
const AGY_MAX_NAME_CHARS = 64;
const AGY_MAX_DESCRIPTION_CHARS = 1024;

const AGY_CALLOUT = [
  "> **Antigravity Runtime Mapping:**",
  "> This command was written for Claude Code. Under Antigravity, read its tool names this way.",
  "> - `TaskCreate`, `TaskUpdate`, `TaskList` (Tasks API): track steps with `update_steps`, and record progress with `node scripts/mission-cli.js workpad <id> \"<note>\"`.",
  "> - `EnterWorktree`: there is no such tool. Work directly in `.worktrees/<id>`: run commands there and write files under it.",
  "> - Parallel teammates (Agent Teams): start each one with `invoke_subagent`.",
  "> - Everything else applies as written.",
].join("\n") + "\n";

const AGY_CALLOUT_TRIGGER = /\b(TaskCreate|TaskUpdate|TaskList|EnterWorktree)\b/;

function agyPointer(partPaths) {
  return [
    "> **This skill continues in other files.**",
    `> This file is part 1 of ${partPaths.length + 1}. Read every file listed here, in order and in full, before you act on any of it.`,
    ...partPaths.map((p) => `> - \`${p}\``),
    "> The paths are relative to the directory that holds this file.",
  ].join("\n") + "\n";
}

const utf8Bytes = (text) => Buffer.byteLength(text, "utf8");

// A fence opener or closer: ``` or ~~~ (three or more), indented or not.
const FENCE_RE = /^\s*(`{3,}|~{3,})(.*)$/;

// For each line, whether it lies inside a fenced code block. The opening and
// closing fence lines themselves: the opener is outside, the closer inside.
function fenceStates(lines) {
  const inside = new Array(lines.length);
  let open = null;
  for (let i = 0; i < lines.length; i++) {
    inside[i] = open !== null;
    const m = FENCE_RE.exec(lines[i].replace(/\n$/, ""));
    if (!m) continue;
    if (open === null) open = m[1];
    else if (m[1][0] === open[0] && m[1].length >= open.length && m[2].trim() === "") open = null;
  }
  return inside;
}

// One-line scalar from a source frontmatter value: quotes removed.
function unquoteYamlScalar(raw) {
  const v = raw.trim();
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    try { return JSON.parse(v); } catch (_) { return v.slice(1, -1); }
  }
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

// A description as a YAML value: plain when that is unambiguous, otherwise a
// double-quoted string (JSON string syntax, which YAML reads the same way).
function yamlScalar(text) {
  return /^[A-Za-z0-9][A-Za-z0-9 ,.()/_+&;!?'-]*$/.test(text) && !/\s$/.test(text) ? text : JSON.stringify(text);
}

/**
 * Split `body` into chunks at section boundaries, never inside a fenced code
 * block. Chunk 0 may hold up to firstCapBytes; every later chunk up to
 * AGY_MAX_FILE_BYTES and AGY_MAX_PART_LINES. Boundaries are tried in order:
 * "## " lines, then "### " lines, then the line after a blank line. A finer
 * boundary is used only inside a section that is too large to be a chunk by
 * itself. The chunks, joined, are `body`.
 */
function splitAgyBody(body, firstCapBytes, name) {
  const lines = body.match(/[^\n]*\n|[^\n]+$/g) || [];
  const inside = fenceStates(lines);
  const bytesBefore = [0];
  for (const line of lines) bytesBefore.push(bytesBefore[bytesBefore.length - 1] + utf8Bytes(line));
  const size = (start, end) => bytesBefore[end] - bytesBefore[start];

  const isBoundary = [
    (i) => !inside[i] && lines[i].startsWith("## "),
    (i) => !inside[i] && lines[i].startsWith("### "),
    (i) => !inside[i] && i > 0 && lines[i - 1].trim() === "" && lines[i].trim() !== "",
  ];
  const fitsPart = (start, end) => size(start, end) <= AGY_MAX_FILE_BYTES && end - start <= AGY_MAX_PART_LINES;

  const cuts = []; // line indexes where a new chunk starts
  let chunkStart = 0;
  const fitsCurrent = (end) => (cuts.length === 0
    ? size(chunkStart, end) <= firstCapBytes
    : fitsPart(chunkStart, end));
  const startChunkAt = (i) => { cuts.push(i); chunkStart = i; };

  // Place lines [start, end), which follow directly on what is placed so far.
  function place(start, end, level) {
    if (fitsCurrent(end)) return;
    const currentEmpty = chunkStart === start;
    if (!currentEmpty && fitsPart(start, end)) {
      startChunkAt(start);
      return;
    }
    // Too large to be a chunk (or it would leave SKILL.md empty): cut it finer.
    for (let next = level + 1; next < isBoundary.length; next++) {
      const starts = [start];
      for (let i = start + 1; i < end; i++) if (isBoundary[next](i)) starts.push(i);
      if (starts.length === 1) continue;
      for (let s = 0; s < starts.length; s++) {
        place(starts[s], s + 1 < starts.length ? starts[s + 1] : end, next);
      }
      return;
    }
    if (currentEmpty && cuts.length === 0 && start === 0 && fitsPart(start, end)) {
      // Nothing can stay in SKILL.md besides its header.
      startChunkAt(start);
      return;
    }
    const first = lines[start].replace(/\n$/, "").slice(0, 60);
    throw new Error(
      `skill "${name}" cannot be split: the block starting at line ${start + 1} of its body (${JSON.stringify(first)}) ` +
      `is ${size(start, end)} bytes and ${end - start} lines, over the limit of ${AGY_MAX_FILE_BYTES} bytes / ` +
      `${AGY_MAX_PART_LINES} lines for one file, and has no "## " or "### " heading or blank line outside a fenced code block to cut at`
    );
  }

  place(0, lines.length, -1);

  const chunks = [];
  const edges = [0, ...cuts, lines.length];
  for (let i = 0; i + 1 < edges.length; i++) chunks.push(lines.slice(edges[i], edges[i + 1]).join(""));
  return chunks;
}

/**
 * One framework command or skill as an Antigravity skill.
 *
 *   srcMarkdown  the source file's text (framework/commands/<name>.md or
 *                framework/skills/<name>.md)
 *   skillName    the skill's name, which is also its folder name
 *   opts.kind    "command" or "skill" — only commands get the runtime
 *                mapping callout
 *   opts.agyOnly true when Claude Code is not installed beside Antigravity:
 *                CLAUDE.md in the body becomes GEMINI.md
 *
 * Returns { name, description, body, files }. `files` is SKILL.md followed by
 * references/part-2.md, part-3.md, … when the skill is too long for one file;
 * each is { path, content } with LF line endings. `body` is the source's body
 * after the path rewrites: SKILL.md without its header, plus the parts, is
 * exactly `body`.
 */
function emitAntigravitySkill(srcMarkdown, skillName, opts = {}) {
  const { kind = "skill", agyOnly = false } = opts;
  if (typeof skillName !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(skillName)) {
    throw new Error(`skill name ${JSON.stringify(skillName)} must be lowercase letters, digits and hyphens`);
  }
  if (skillName.length > AGY_MAX_NAME_CHARS) {
    throw new Error(`skill name "${skillName}" is ${skillName.length} characters; the limit is ${AGY_MAX_NAME_CHARS}`);
  }

  const source = String(srcMarkdown).replace(/\r\n/g, "\n");
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(source);
  let body = fm ? source.slice(fm[0].length) : source;

  // Description: the source frontmatter's, else the first heading, else the name.
  let description = "";
  if (fm) {
    const line = fm[1].split("\n").find((l) => /^description:/.test(l));
    if (line) description = unquoteYamlScalar(line.slice("description:".length));
  }
  if (!description) {
    const bodyLines = body.split("\n");
    const inside = fenceStates(bodyLines);
    const heading = bodyLines.find((l, i) => !inside[i] && /^#{1,6}\s+\S/.test(l));
    if (heading) description = heading.replace(/^#{1,6}\s+/, "").replace(/\s+#*\s*$/, "").trim();
  }
  if (!description) description = skillName;
  description = description.replace(/\s+/g, " ").trim();
  if (description.length > AGY_MAX_DESCRIPTION_CHARS) {
    description = description.slice(0, AGY_MAX_DESCRIPTION_CHARS - 3).trimEnd() + "...";
  }

  // Paths. Skill files move from .claude/skills/<x>.md to
  // .agents/skills/<x>/SKILL.md; the brain file is GEMINI.md when Claude Code
  // is not installed beside Antigravity.
  body = body.replace(/\.claude\/skills\/([A-Za-z0-9_-]+)\.md/g, ".agents/skills/$1/SKILL.md");
  if (agyOnly) body = body.replace(/\bCLAUDE\.md\b/g, "GEMINI.md");

  const frontmatter = `---\nname: ${skillName}\ndescription: ${yamlScalar(description)}\n---\n`;
  const callout = kind === "command" && AGY_CALLOUT_TRIGGER.test(body) ? `\n${AGY_CALLOUT}` : "";
  const header = (partCount) => frontmatter + callout +
    (partCount > 0 ? "\n" + agyPointer(Array.from({ length: partCount }, (_, i) => `references/part-${i + 2}.md`)) : "");

  // The pointer lists the parts, so its size depends on how many there are.
  // Reserve room for `reserved` parts and split; if that yields more, reserve
  // more and split again. The count only grows, so this ends.
  let reserved = 0;
  let chunks;
  for (;;) {
    const firstCap = AGY_MAX_FILE_BYTES - utf8Bytes(header(reserved));
    chunks = splitAgyBody(body, firstCap, skillName);
    if (chunks.length - 1 <= reserved) break;
    reserved = chunks.length - 1;
  }

  const files = [{ path: "SKILL.md", content: header(chunks.length - 1) + chunks[0] }];
  for (let i = 1; i < chunks.length; i++) files.push({ path: `references/part-${i + 1}.md`, content: chunks[i] });
  return { name: skillName, description, body, files };
}

// The share of a hook's timeout (hooks.json, seconds) the adapter gives the
// script before it answers by itself: timeout 10 → --deadline-ms 8000,
// 5 → 4000. The adapter must answer before Antigravity's timeout, because a
// hook that times out does not block.
const AGY_DEADLINE_SHARE = 0.8;
const AGY_SESSION_HOOK_TIMEOUT_S = 10;
// The Stop handler also runs the delivery gate (M-0020 C4), which asks the
// remote and GitHub: it gets the longest timeout the hook set already uses.
const AGY_STOP_HOOK_TIMEOUT_S = 60;

// Antigravity tool names a Claude Code matcher token stands for, from the
// adapter's own table (Antigravity name → the Claude name the guards are
// given). `Edit` and `Write` are one class there: both become Write.
function agyToolsFor(claudeTool) {
  const wanted = claudeTool === "Edit" ? "Write" : claudeTool;
  return Object.keys(hookAdapter.TOOL_NAMES).filter((agyName) => hookAdapter.TOOL_NAMES[agyName] === wanted);
}

function agyMatcher(claudeMatcher) {
  const names = new Set();
  for (const token of String(claudeMatcher || "").split("|").map((t) => t.trim()).filter(Boolean)) {
    const mapped = agyToolsFor(token);
    if (mapped.length === 0) {
      throw new Error(
        `hooks: the Claude Code matcher "${claudeMatcher}" names "${token}", which has no Antigravity tool name in ` +
        "runtime-hook-adapter.js TOOL_NAMES — the hook cannot be mirrored"
      );
    }
    for (const n of mapped) names.add(n);
  }
  if (names.size === 0) throw new Error(`hooks: empty matcher ${JSON.stringify(claudeMatcher)} cannot be mirrored`);
  return [...names].sort().join("|");
}

/**
 * The content of an Antigravity hooks.json that mirrors the Claude Code hook
 * set in framework/settings.json. Every hook runs through
 * runtime-hook-adapter.js:
 *
 *   PreToolUse  scripts/<guard>.sh   → --mode pre-guard <guard>.sh
 *   PostToolUse scripts/<script>.sh  → --mode post-advisory <script>.sh
 *   SessionStart (all handlers)      → one --mode session-start
 *   Stop (the agent review prompt)   → one --mode stop-review
 *
 *   opts.scope          "local" or "global"
 *   opts.hooksJsonPath  where the hooks.json will be written
 *   opts.scriptsDir     the installed scripts/ directory
 *   opts.settings       parsed settings to mirror (default: the framework's)
 *
 * A local install names the adapter relative to the directory Antigravity
 * starts hook processes in (runtimes.hookCwdFor), so the file can be
 * committed and works in any checkout or worktree. A global install names it
 * by absolute path.
 */
function buildAntigravityHooksJson(opts = {}) {
  const { scope, hooksJsonPath, scriptsDir } = opts;
  if (scope !== "local" && scope !== "global") throw new Error(`hooks: scope must be "local" or "global"`);
  const settings = opts.settings || JSON.parse(fs.readFileSync(path.join(FRAMEWORK_DIR, "settings.json"), "utf8"));
  const claudeHooks = settings.hooks || {};

  const adapterAbs = path.resolve(scriptsDir, "runtime-hook-adapter.js");
  let adapter = scope === "local"
    ? path.relative(runtimes.hookCwdFor(hooksJsonPath), adapterAbs)
    : adapterAbs;
  adapter = adapter.split(path.sep).join("/");
  if (/[\s"&()^%!]/.test(adapter)) adapter = `"${adapter.replace(/"/g, "")}"`;

  const handler = (mode, script, timeout) => ({
    type: "command",
    command: `node ${adapter} --runtime agy --mode ${mode}${script ? ` ${script}` : ""} ` +
      `--deadline-ms ${Math.floor(timeout * 1000 * AGY_DEADLINE_SHARE)}`,
    timeout,
  });

  const grouped = (entries, mode) => {
    const out = [];
    for (const entry of entries || []) {
      const hooks = [];
      for (const h of entry.hooks || []) {
        const m = /scripts\/([\w.-]+\.sh)/.exec(typeof h.command === "string" ? h.command : "");
        if (!m) {
          throw new Error(`hooks: a ${mode} hook in settings.json runs no scripts/*.sh and cannot be mirrored: ${JSON.stringify(h.command || h.type)}`);
        }
        if (!Number.isInteger(h.timeout) || h.timeout <= 0) {
          throw new Error(`hooks: scripts/${m[1]} has no whole-second timeout in settings.json`);
        }
        hooks.push(handler(mode, m[1], h.timeout));
      }
      if (hooks.length > 0) out.push({ matcher: agyMatcher(entry.matcher), hooks });
    }
    return out;
  };

  return {
    "dos-apes": {
      PreToolUse: grouped(claudeHooks.PreToolUse, "pre-guard"),
      PostToolUse: grouped(claudeHooks.PostToolUse, "post-advisory"),
      SessionStart: [handler("session-start", null, AGY_SESSION_HOOK_TIMEOUT_S)],
      Stop: [handler("stop-review", null, AGY_STOP_HOOK_TIMEOUT_S)],
    },
  };
}

/**
 * Write every framework command and skill under <agyDir>/skills/ as
 * <name>/SKILL.md (+ references/part-N.md). Framework-owned, so refreshed on
 * every install; a part file an earlier version wrote and this one does not
 * is removed. Returns { skills, files }.
 */
function installAntigravitySkills(agyDir, { agyOnly, frameworkDir = FRAMEWORK_DIR } = {}) {
  const emitted = [];
  for (const [sub, kind] of [["commands", "command"], ["skills", "skill"]]) {
    const dir = path.join(frameworkDir, sub);
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir).sort()) {
      if (!file.endsWith(".md") || file.toLowerCase() === "readme.md") continue;
      const name = path.basename(file, ".md");
      if (emitted.some((e) => e.name === name)) {
        throw new Error(`a command and a skill are both named "${name}" — Antigravity skill names must be unique`);
      }
      emitted.push(emitAntigravitySkill(fs.readFileSync(path.join(dir, file), "utf8"), name, { kind, agyOnly }));
    }
  }

  let files = 0;
  for (const skill of emitted) {
    const skillDir = path.join(agyDir, "skills", skill.name);
    for (const f of skill.files) {
      const dest = path.join(skillDir, ...f.path.split("/"));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, f.content);
      files++;
    }
    const refs = path.join(skillDir, "references");
    if (fs.existsSync(refs)) {
      const keep = new Set(skill.files.map((f) => f.path));
      for (const entry of fs.readdirSync(refs)) {
        if (/^part-\d+\.md$/.test(entry) && !keep.has(`references/${entry}`)) fs.unlinkSync(path.join(refs, entry));
      }
      if (fs.readdirSync(refs).length === 0) fs.rmdirSync(refs);
    }
  }
  return { skills: emitted.length, files };
}

// ─── Hook upgrade on re-install (M-0021 E) ──────────────────────────────────
//
// The rules are in bin/hook-upgrade.js. These two functions read the file,
// print what the upgrade does, and write it unless `dryRun`. Both return true
// when the file was (or, in a dry run, would be) changed.

function hookHistory() {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, "hook-history.json"), "utf8"));
  } catch (_) {
    // Without the list nothing is recognised as the framework's, so nothing
    // is replaced: the safe side.
    return { versions: [], agy: { groups: [] }, claude: { handlers: [] } };
  }
}

function printChangeLines(lines) {
  for (const line of lines) print(`    ${c.dim}↳ ${line}${c.reset}`);
}

function upgradeAntigravityHooks({ hooksJsonPath, scope, scriptsDir, label, dryRun }) {
  const text = fs.readFileSync(hooksJsonPath, "utf8");
  const current = buildAntigravityHooksJson({ scope, hooksJsonPath, scriptsDir })[hookUpgrade.AGY_GROUP];
  const res = hookUpgrade.upgradeAgyHooksText(text, { current, history: hookHistory() });
  const would = dryRun ? "would be " : "";
  switch (res.status) {
    case "current":
      printSkip("Antigravity hooks", `${label} — the "${hookUpgrade.AGY_GROUP}" group is up to date`);
      return false;
    case "invalid":
      printWarn(`${label} could not be read as JSON (${res.reason}) — left alone. The guards are not installed for Antigravity until it is fixed.`);
      return false;
    case "edited":
      printWarn(`${label}: the "${hookUpgrade.AGY_GROUP}" group was edited (it is not a group any release wrote) — left alone, not changed.`);
      if (res.changes.length > 0) {
        print(`    ${c.dim}This version's group differs from it as follows. Apply by hand, or delete the group and re-install:${c.reset}`);
        printChangeLines(res.changes);
      }
      return false;
    case "absent":
      printWarn(`${label} has no "${hookUpgrade.AGY_GROUP}" group — left alone. The framework's guards are not installed for Antigravity in this file.`);
      print(`    ${c.dim}↳ To get them: move the file aside, re-install, and copy your own groups back in.${c.reset}`);
      return false;
    default:
      if (!dryRun) fs.writeFileSync(hooksJsonPath, res.text);
      printStep("Antigravity hooks", `${label} — the "${hookUpgrade.AGY_GROUP}" group ${would}upgraded` +
        `${res.from.length ? ` from ${res.from.join(" / ")}` : ""} to ${VERSION}; other groups are untouched`);
      printChangeLines(res.changes);
      return true;
  }
}

function upgradeClaudeHooks({ settingsPath, label, dryRun }) {
  const text = fs.readFileSync(settingsPath, "utf8");
  const current = JSON.parse(fs.readFileSync(path.join(FRAMEWORK_DIR, "settings.json"), "utf8"));
  const res = hookUpgrade.upgradeClaudeSettingsText(text, { current, history: hookHistory(), version: VERSION });
  const would = dryRun ? "would be " : "";
  if (res.status === "invalid") return false; // the settings step has already said so
  if (res.status === "newer") {
    printSkip("Hooks", `${label} was written by version ${res.from}, newer than this one (${VERSION}) — hooks left alone`);
    return false;
  }
  if (res.status === "no-hooks") {
    printSkip("Hooks", `${label} has no hooks section — none added`);
    return false;
  }
  if (res.status === "upgraded") {
    if (!dryRun) fs.writeFileSync(settingsPath, res.text);
    printStep("Hooks", `${label} — framework hooks ${would}upgraded to ${VERSION}; permissions and your own hooks are untouched`);
    printChangeLines(res.changes);
  } else if (res.edited.length + res.notAdded.length === 0) {
    printSkip("Hooks", `${label} — framework hooks are up to date`);
  }
  if (res.edited.length + res.notAdded.length > 0) {
    printWarn(`${label}: ${res.edited.length + res.notAdded.length} framework hook(s) left as they are:`);
    printChangeLines([...res.edited, ...res.notAdded]);
  }
  return res.status === "upgraded";
}

// ─── Main Install Flow ──────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);

  // ── Parse flags ──
  const flags = {
    global: args.includes("--global") || args.includes("-g"),
    local: args.includes("--local") || args.includes("-l"),
    greenfield: args.includes("--greenfield"),
    brownfield: args.includes("--brownfield"),
    yes: args.includes("--yes") || args.includes("-y"),
    help: args.includes("--help") || args.includes("-h"),
    version: args.includes("--version") || args.includes("-v"),
    noHooks: args.includes("--no-hooks"),
    noCi: args.includes("--no-ci"),
    dryRun: args.includes("--dry-run"),
  };

  // ── Runtime flag ── validated before anything is printed or written.
  let chosenRuntimes;
  try {
    chosenRuntimes = resolveRuntimes(args);
  } catch (err) {
    console.error(`${c.red}  ${err.message}${c.reset}`);
    process.exit(1);
  }

  // ── Version ──
  if (flags.version) {
    console.log(`dos-apes v${VERSION}`);
    process.exit(0);
  }

  // ── Help ──
  if (flags.help) {
    console.log(`
${c.bold}dos-apes v${VERSION}${c.reset} — Multi-agent framework for Claude Code

${c.bold}Usage:${c.reset}
  npx dos-apes-super-agent              Interactive setup
  npx dos-apes-super-agent --local      Install to ./.claude/ (this project)
  npx dos-apes-super-agent --global     Install to ~/.claude/ (all projects)
  npx dos-apes-super-agent --runtime agy --local
                                        Install for Antigravity's agy CLI

${c.bold}Flags:${c.reset}
  --greenfield      New project (skip prompt)
  --brownfield      Existing project (skip prompt)
  --yes, -y         Accept all defaults and ask nothing. Without --local or
                    --global: this project. Without --greenfield or
                    --brownfield: brownfield when the directory already holds
                    a project manifest (package.json, pyproject.toml,
                    requirements.txt, go.mod, Cargo.toml, pom.xml,
                    build.gradle, build.gradle.kts, Gemfile, composer.json)
                    or a non-empty src/ or app/ directory; otherwise
                    greenfield. The choice is printed.
                    A prompt that reaches the end of its input exits 1.
  --runtime <list>  Agent runtime(s) to install for: claude (default), agy,
                    or both. A comma list works too: --runtime claude,agy
  --no-hooks        Skip hook scripts installation
  --dry-run         Write nothing. Print what a re-install would change in
                    the hooks already in place (.claude/settings.json,
                    .agents/hooks.json), then stop. Nothing else is previewed.
  --no-ci           Skip CI workflow templates
  --version, -v     Print version
  --help, -h        Show this help

${c.bold}What gets installed:${c.reset}
  .claude/
  ├── commands/        13 slash commands (build, test, review, etc.)
  ├── skills/          7 domain skills (architecture, testing, security, etc.)
  └── settings.json    Permissions, hooks, MCP servers

  scripts/             10+ hook scripts (quality gates, metrics, evidence, etc.)
  .planning/
  ├── PROJECT.md       Vision, users, success criteria
  ├── ROADMAP.md       Strategic phases + auto-tracked missions
  ├── MEMORY.md        Cross-session learnings
  └── missions/        Mission files per state (todo/doing/review/done/canceled)
  CLAUDE.md            Project brain (customized for your stack)
  docs/templates/      PRD, ADR, ExecPlan, mission, and pipeline templates

${c.bold}With --runtime agy (Antigravity), instead of .claude/ and CLAUDE.md:${c.reset}
  .agents/
  ├── skills/<name>/SKILL.md   Every command and skill, as an Antigravity skill
  └── hooks.json               The same guards, run through scripts/runtime-hook-adapter.js
  GEMINI.md                    Project brain
  (--global: ~/.gemini/config/ in place of .agents/)

${c.bold}Optional:${c.reset}
  .github/workflows/   CI templates (weekly quality, dep audit, post-merge)
`);
    process.exit(0);
  }

  // ── Banner ──
  printBanner();

  // ── Install Location ──
  let installBase; // The project root
  let claudeDir;   // .claude/ directory

  let scope;       // "local" or "global"
  const homeDir = process.env.HOME || process.env.USERPROFILE;
  const announce = (how) => {
    const ids = chosenRuntimes || [runtimes.DEFAULT_RUNTIME];
    const where = ids.map((id) => runtimes.customizationDir(id, { scope, base: installBase, home: homeDir }));
    print(`  Installing ${how} to ${where.join(" and ")}`, c.blue);
  };

  if (flags.global) {
    const home = homeDir;
    claudeDir = path.join(home, ".claude");
    installBase = home;
    scope = "global";
    announce("globally");
  } else if (flags.local) {
    claudeDir = path.join(process.cwd(), ".claude");
    installBase = process.cwd();
    scope = "local";
    announce("locally");
  } else if (flags.yes) {
    // --yes asks nothing: the default location is this project.
    claudeDir = path.join(process.cwd(), ".claude");
    installBase = process.cwd();
    scope = "local";
    announce("locally");
    print(`  Install location: this project (chosen by --yes; pass --global for ~/)`, c.dim);
  } else {
    const location = await askChoice("Where should the framework be installed?", [
      { value: "local", label: "This project", desc: "./.claude/ — recommended" },
      { value: "global", label: "Global", desc: "~/.claude/ — available everywhere" },
    ]);

    if (location === "global") {
      const home = homeDir;
      claudeDir = path.join(home, ".claude");
      installBase = home;
      scope = "global";
    } else {
      claudeDir = path.join(process.cwd(), ".claude");
      installBase = process.cwd();
      scope = "local";
    }
  }

  // ── Runtime ──
  // --runtime decides. Without it: --yes takes the default (claude), and an
  // interactive install asks.
  if (chosenRuntimes === null) {
    if (flags.yes) {
      chosenRuntimes = [runtimes.DEFAULT_RUNTIME];
    } else {
      const choice = await askChoice("Which agent runtime will execute missions?", RUNTIME_CHOICES);
      chosenRuntimes = choice === "both" ? [...runtimes.RUNTIME_IDS] : [choice];
    }
  }
  const forClaude = chosenRuntimes.includes("claude");
  const forAgy = chosenRuntimes.includes("agy");
  const agyDir = forAgy
    ? runtimes.customizationDir("agy", { scope, base: installBase, home: homeDir })
    : null;
  const rel = (p) => path.relative(installBase, p).split(path.sep).join("/") || p;

  // ── --dry-run (M-0021 E1) ── the hook upgrade only, and no writes.
  if (flags.dryRun) {
    print("");
    print(`  ${c.bold}Dry run${c.reset}: nothing is written. This previews the hook upgrade only.`);
    if (flags.noHooks) {
      printSkip("Hooks", "skipped (--no-hooks)");
    } else {
      if (forClaude) {
        const settingsPath = path.join(claudeDir, "settings.json");
        if (fs.existsSync(settingsPath)) upgradeClaudeHooks({ settingsPath, label: rel(settingsPath), dryRun: true });
        else printSkip("Hooks", `${rel(settingsPath)} does not exist — an install would write it new`);
      }
      if (forAgy) {
        const hooksJsonPath = path.join(agyDir, runtimes.RUNTIMES.agy.hooksFile);
        if (fs.existsSync(hooksJsonPath)) {
          upgradeAntigravityHooks({ hooksJsonPath, scope, scriptsDir: path.join(installBase, "scripts"), label: rel(hooksJsonPath), dryRun: true });
        } else {
          printSkip("Antigravity hooks", `${rel(hooksJsonPath)} does not exist — an install would write it new`);
        }
      }
    }
    print("");
    return;
  }

  // ── Project Type ──
  let projectType;

  if (flags.greenfield) {
    projectType = "greenfield";
  } else if (flags.brownfield) {
    projectType = "brownfield";
  } else if (flags.yes) {
    // --yes asks nothing (M-0019 D): the directory decides.
    const detected = detectProjectType(process.cwd());
    projectType = detected.type;
    print(`  Project type: ${projectType} (chosen by --yes: ${detected.reason})`, c.dim);
  } else {
    projectType = await askChoice("What type of project?", [
      { value: "greenfield", label: "Greenfield", desc: "New project from PRD" },
      { value: "brownfield", label: "Brownfield", desc: "Existing codebase" },
    ]);
  }

  // ── Tech Stack (for CLAUDE.md generation) ──
  let config = {
    projectName: "",
    description: "",
    projectType,
    frontend: "",
    backend: "",
    database: "",
    styling: "",
    testing: "",
    deployment: "",
    packageManager: "npm",
    productDescription: "",
    deployTarget: "",
    testingStrategy: [],
  };

  if (!flags.yes) {
    console.log(`\n${c.bold}  Project details ${c.dim}(press Enter to skip)${c.reset}\n`);

    config.projectName = await ask("Project name", path.basename(process.cwd()));

    if (projectType === "brownfield") {
      config.description = await ask("Brief description");

      console.log(`${c.dim}  Example: A B2B SaaS platform for managing restaurant inventory with real-time supplier integration${c.reset}`);
      config.productDescription = await ask(
        "Describe your product in 1-2 sentences",
        "A web application"
      );

      // Detect package manager
      if (fs.existsSync(path.join(process.cwd(), "bun.lockb"))) {
        config.packageManager = "bun";
      } else if (fs.existsSync(path.join(process.cwd(), "pnpm-lock.yaml"))) {
        config.packageManager = "pnpm";
      } else if (fs.existsSync(path.join(process.cwd(), "yarn.lock"))) {
        config.packageManager = "yarn";
      }
    } else {
      config.description = await ask("What are you building?");

      console.log(`${c.dim}  Example: A B2B SaaS platform for managing restaurant inventory with real-time supplier integration${c.reset}`);
      config.productDescription = await ask(
        "Describe your product in 1-2 sentences",
        "A web application"
      );

      const stack = await askChoice("Tech stack preset?", [
        { value: "react-node", label: "React + Node.js", desc: "TypeScript, Tailwind, Vitest, PostgreSQL" },
        { value: "next", label: "Next.js fullstack", desc: "TypeScript, Tailwind, Vitest, PostgreSQL" },
        { value: "react-python", label: "React + Python", desc: "TypeScript, FastAPI, pytest" },
        { value: "custom", label: "Custom", desc: "I'll configure manually" },
      ]);

      switch (stack) {
        case "react-node":
          config.frontend = "React 18 + TypeScript + Vite";
          config.backend = "Node.js + Express + TypeScript";
          config.database = "PostgreSQL with Prisma";
          config.styling = "Tailwind CSS";
          config.testing = "Vitest + React Testing Library + Playwright";
          break;
        case "next":
          config.frontend = "Next.js 15 + TypeScript";
          config.backend = "Next.js API Routes";
          config.database = "PostgreSQL with Prisma";
          config.styling = "Tailwind CSS";
          config.testing = "Vitest + React Testing Library + Playwright";
          break;
        case "react-python":
          config.frontend = "React 18 + TypeScript + Vite";
          config.backend = "Python + FastAPI";
          config.database = "PostgreSQL with SQLAlchemy";
          config.styling = "Tailwind CSS";
          config.testing = "Vitest + pytest + Playwright";
          break;
        case "custom":
          config.frontend = await ask("Frontend", "React + TypeScript");
          config.backend = await ask("Backend", "Node.js + Express");
          config.database = await ask("Database", "PostgreSQL");
          config.styling = await ask("Styling", "Tailwind CSS");
          config.testing = await ask("Testing", "Vitest + Playwright");
          break;
      }

      config.packageManager = await askChoice("Package manager?", [
        { value: "npm", label: "npm" },
        { value: "pnpm", label: "pnpm" },
        { value: "yarn", label: "yarn" },
        { value: "bun", label: "bun" },
      ]);
    }

    config.deployTarget = await askChoice("Where will this deploy?", [
      { value: "vercel", label: "Vercel" },
      { value: "railway", label: "Railway" },
      { value: "gcp", label: "Google Cloud (GCP)" },
      { value: "aws", label: "AWS" },
      { value: "azure", label: "Azure" },
      { value: "github-pages", label: "GitHub Pages (static)" },
      { value: "docker", label: "Docker / self-hosted" },
      { value: "undecided", label: "Not sure yet" },
    ]);

    config.testingStrategy = await askMultiChoice("How will you test? (select all that apply)", [
      { value: "localhost", label: "Local dev server", desc: "localhost" },
      { value: "preview", label: "Preview deployments", desc: "Vercel/Netlify previews" },
      { value: "staging", label: "Cloud staging environment" },
      { value: "ci-only", label: "CI-only", desc: "no manual testing" },
    ]);
  } else {
    config.projectName = path.basename(process.cwd());
    config.productDescription = "A web application";
    config.deployTarget = "docker";
    config.testingStrategy = ["localhost"];
  }

  // Every question has been asked. Nothing is written before this point.
  closePrompt();

  // ═══════════════════════════════════════════════════════════════════════════
  // INSTALL
  // ═══════════════════════════════════════════════════════════════════════════

  console.log(`\n${c.bold}  Installing framework...${c.reset}\n`);

  let totalFiles = 0;

  // ── 1. Create directory structure ──
  const dirs = forClaude
    ? [claudeDir, path.join(claudeDir, "commands"), path.join(claudeDir, "skills")]
    : [];

  if (!flags.noHooks) {
    dirs.push(path.join(installBase, "scripts"));
  }

  for (const dir of dirs) {
    if (ensureDir(dir)) {
      printStep("Created", path.relative(process.cwd(), dir) || dir);
    }
  }

  if (forClaude) {
  // ── 2. Slash Commands ──
  const cmdCount = copyDir(
    path.join(FRAMEWORK_DIR, "commands"),
    path.join(claudeDir, "commands"),
    "commands"
  );
  printStep("Commands", `${cmdCount} slash commands → .claude/commands/`);
  totalFiles += cmdCount;

  // ── 3. Skills ──
  const skillCount = copyDir(
    path.join(FRAMEWORK_DIR, "skills"),
    path.join(claudeDir, "skills"),
    "skills"
  );
  printStep("Skills", `${skillCount} domain skills → .claude/skills/`);
  totalFiles += skillCount;
  }

  // ── 4. Hook Scripts ──
  if (!flags.noHooks) {
    const scriptCount = copyDir(
      path.join(FRAMEWORK_DIR, "scripts"),
      path.join(installBase, "scripts"),
      "scripts"
    );
    printStep("Scripts", `${scriptCount} hook scripts → scripts/`);
    totalFiles += scriptCount;

    // ── 4b. Mission-tracker library ──
    // Scripts in scripts/ require("../lib/mission-tracker.js"), so the lib
    // must land at <installBase>/lib/. Bound to the same flag as scripts —
    // when scripts aren't installed the lib has no consumer.
    const libCount = copyDir(
      path.join(FRAMEWORK_DIR, "lib"),
      path.join(installBase, "lib"),
      "lib"
    );
    printStep("Library", `${libCount} mission-tracker library file(s) → lib/`);
    totalFiles += libCount;
  } else {
    printSkip("Scripts", "skipped (--no-hooks)");
    printSkip("Library", "skipped (--no-hooks; no script consumers to install for)");
  }

  if (forClaude) {
  // ── 5. Settings.json ──
  const settingsPath = path.join(claudeDir, "settings.json");
  const settingsExist = fs.existsSync(settingsPath);

  if (!settingsExist) {
    const settingsContent = customizeSettings(config);
    fs.writeFileSync(settingsPath, settingsContent);
    printStep("Settings", ".claude/settings.json (hooks, permissions, MCP)");
    totalFiles++;
  } else {
    // Migrate existing settings.json for schema compatibility
    let migrated = false;
    let existingSettings;
    try {
      existingSettings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    } catch (_) {
      printSkip("Settings", ".claude/settings.json exists but could not parse — preserved");
      existingSettings = null;
    }

    if (existingSettings) {
      // Migrate deprecated $schema URL
      const OLD_SCHEMA = "https://raw.githubusercontent.com/anthropics/claude-code/main/schemas/settings.schema.json";
      const NEW_SCHEMA = "https://json.schemastore.org/claude-code-settings.json";
      if (existingSettings.$schema === OLD_SCHEMA) {
        existingSettings.$schema = NEW_SCHEMA;
        migrated = true;
      }

      // Migrate environment → env
      if (existingSettings.environment && !existingSettings.env) {
        existingSettings.env = existingSettings.environment;
        delete existingSettings.environment;
        migrated = true;
      }

      // Remove invalid keys
      if (existingSettings._comment !== undefined) {
        delete existingSettings._comment;
        migrated = true;
      }
      if (existingSettings.contextFiles !== undefined) {
        delete existingSettings.contextFiles;
        migrated = true;
      }

      // Migrate permissions.allowedTools → permissions.allow
      if (existingSettings.permissions?.allowedTools && !existingSettings.permissions?.allow) {
        const allowedTools = existingSettings.permissions.allowedTools;
        const allow = [];

        for (const [tool, config] of Object.entries(allowedTools)) {
          if (tool === "Bash" && config.allowedCommands) {
            for (const cmd of config.allowedCommands) {
              allow.push(`Bash(${cmd})`);
            }
          } else if (config.allowed === true) {
            allow.push(tool);
          }
        }

        delete existingSettings.permissions.allowedTools;
        existingSettings.permissions.allow = allow;
        migrated = true;
      }

      // Migrate /tmp/ paths to project-relative .planning/ paths in hook prompts
      const hooksJson = JSON.stringify(existingSettings.hooks || {});
      if (hooksJson.includes("/tmp/dos-apes-")) {
        for (const hookGroups of Object.values(existingSettings.hooks || {})) {
          if (!Array.isArray(hookGroups)) continue;
          for (const group of hookGroups) {
            if (!group.hooks || !Array.isArray(group.hooks)) continue;
            for (const hook of group.hooks) {
              if (typeof hook.prompt === "string" && hook.prompt.includes("/tmp/dos-apes-modified-files.txt")) {
                hook.type = "agent";
                hook.prompt = "IMPORTANT: Your ENTIRE response must be a single JSON object — nothing else.\nNo text before it, no text after it, no markdown code fences, no explanation.\n\nValid responses (pick exactly one):\n  {\"ok\": true}\n  {\"ok\": false, \"reason\": \"description of issues\"}\n\nIf stop_hook_active is true in the hook input, respond: {\"ok\": true}\n\nSteps:\n1. Read .planning/.modified-files.txt — if it does not exist or is empty, respond: {\"ok\": true}\n   Do NOT read any other files until step 1 succeeds with content.\n2. Read .claude/skills/review.md for review guidelines.\n3. Review each modified file. Only flag issues with confidence >= 80.\n4. No issues >= 80: {\"ok\": true}\n5. Issues found: {\"ok\": false, \"reason\": \"Fix: [file:line - category (N) - desc] ...\"}\n\nCRITICAL: Output ONLY the JSON object. No prose. No markdown. No fences.";
              }
              if (typeof hook.command === "string") {
                hook.command = hook.command.replace(/\/tmp\/dos-apes-modified-files\.txt/g, ".planning/.modified-files.txt");
                hook.command = hook.command.replace(/\/tmp\/dos-apes-current-metrics\.txt/g, ".planning/.current-metrics.txt");
              }
            }
          }
        }
        migrated = true;
      }

      // Migrate broken prompt-type Stop hook to agent-type
      const stopHooks = existingSettings.hooks?.Stop;
      if (Array.isArray(stopHooks)) {
        for (const group of stopHooks) {
          if (!group.hooks || !Array.isArray(group.hooks)) continue;
          for (const hook of group.hooks) {
            if (hook.type === "prompt" && typeof hook.prompt === "string" && hook.prompt.includes("You are a code reviewer")) {
              hook.type = "agent";
              hook.prompt = "IMPORTANT: Your ENTIRE response must be a single JSON object — nothing else.\nNo text before it, no text after it, no markdown code fences, no explanation.\n\nValid responses (pick exactly one):\n  {\"ok\": true}\n  {\"ok\": false, \"reason\": \"description of issues\"}\n\nIf stop_hook_active is true in the hook input, respond: {\"ok\": true}\n\nSteps:\n1. Read .planning/.modified-files.txt — if it does not exist or is empty, respond: {\"ok\": true}\n   Do NOT read any other files until step 1 succeeds with content.\n2. Read .claude/skills/review.md for review guidelines.\n3. Review each modified file. Only flag issues with confidence >= 80.\n4. No issues >= 80: {\"ok\": true}\n5. Issues found: {\"ok\": false, \"reason\": \"Fix: [file:line - category (N) - desc] ...\"}\n\nCRITICAL: Output ONLY the JSON object. No prose. No markdown. No fences.";
              migrated = true;
            }
          }
        }
      }

      // Migrate old v2 Stop hook prompt (ends with "You MUST respond with ONLY JSON") to new resilient version
      if (Array.isArray(stopHooks)) {
        for (const group of stopHooks) {
          if (!group.hooks || !Array.isArray(group.hooks)) continue;
          for (const hook of group.hooks) {
            if (hook.type === "agent" && typeof hook.prompt === "string" && hook.prompt.includes("You MUST respond with ONLY JSON")) {
              hook.prompt = "IMPORTANT: Your ENTIRE response must be a single JSON object — nothing else.\nNo text before it, no text after it, no markdown code fences, no explanation.\n\nValid responses (pick exactly one):\n  {\"ok\": true}\n  {\"ok\": false, \"reason\": \"description of issues\"}\n\nIf stop_hook_active is true in the hook input, respond: {\"ok\": true}\n\nSteps:\n1. Read .planning/.modified-files.txt — if it does not exist or is empty, respond: {\"ok\": true}\n   Do NOT read any other files until step 1 succeeds with content.\n2. Read .claude/skills/review.md for review guidelines.\n3. Review each modified file. Only flag issues with confidence >= 80.\n4. No issues >= 80: {\"ok\": true}\n5. Issues found: {\"ok\": false, \"reason\": \"Fix: [file:line - category (N) - desc] ...\"}\n\nCRITICAL: Output ONLY the JSON object. No prose. No markdown. No fences.";
              migrated = true;
            }
          }
        }
      }

      // Migrate PostToolUse hooks missing || true safety net
      const postToolUseHooks = existingSettings.hooks?.PostToolUse;
      if (Array.isArray(postToolUseHooks)) {
        const needsSafety = ["hook-format-and-stage.sh", "hook-typecheck.sh", "hook-test-related.sh"];
        for (const group of postToolUseHooks) {
          if (!group.hooks || !Array.isArray(group.hooks)) continue;
          for (const hook of group.hooks) {
            if (hook.type === "command" && typeof hook.command === "string") {
              for (const script of needsSafety) {
                if (hook.command.includes(script) && !hook.command.includes("|| true")) {
                  hook.command = hook.command.replace(
                    /bash\s+(scripts\/[\w.-]+\.sh)/,
                    "bash $1 2>/dev/null || true"
                  );
                  // Also handle Windows-patched commands
                  if (hook.command.includes("run-hook.cmd") && !hook.command.includes("|| true")) {
                    hook.command += " 2>/dev/null || true";
                  }
                  migrated = true;
                }
              }
            }
          }
        }
      }

      // Un-break installs patched by the retired run-hook.cmd rewrite: Claude
      // Code runs hooks through Git Bash natively on Windows, where the old
      // cmd-wrapper form silently fails. Unconditional — the damage lives in
      // the settings file, not the platform running the installer.
      if (unpatchWindowsHooks(existingSettings)) {
        migrated = true;
      }

      if (migrated) {
        fs.writeFileSync(settingsPath, JSON.stringify(existingSettings, null, 2));
        printStep("Settings", ".claude/settings.json — migrated to current schema");
      } else {
        printSkip("Settings", ".claude/settings.json already exists — permissions and your own settings preserved");
      }

      // Framework hooks in the existing file are brought up to this version
      // (M-0021 E2). Not with --no-hooks: the scripts they run are not there.
      if (!flags.noHooks) upgradeClaudeHooks({ settingsPath, label: rel(settingsPath) });
    }
  }

  // ── 5b. Settings README ──
  // Framework-owned documentation of the permission policy; always refreshed
  // so the rationale tracks the installed framework version.
  const settingsReadmeSrc = path.join(FRAMEWORK_DIR, "settings.README.md");
  if (fs.existsSync(settingsReadmeSrc)) {
    fs.copyFileSync(settingsReadmeSrc, path.join(claudeDir, "settings.README.md"));
    printStep("Settings README", ".claude/settings.README.md (permission policy rationale)");
    totalFiles++;
  }

  // ── 6. CLAUDE.md ──
  const claudeMdPath = path.join(installBase, "CLAUDE.md");
  const claudeMdExists = fs.existsSync(claudeMdPath);

  // The language line of a new brain file (M-0020 F). An existing brain
  // file is never rewritten, on either runtime.
  config.language = installLanguage(installBase);

  if (!claudeMdExists) {
    const claudeMd = generateBrainFile(config, "claude");
    fs.writeFileSync(claudeMdPath, claudeMd);
    printStep("CLAUDE.md", "Generated project brain file");
    totalFiles++;
  } else {
    printSkip("CLAUDE.md", "already exists — preserved");
  }
  }

  // ── 6b. Antigravity (agy) ──
  if (forAgy) {
    // Skills: framework-owned, refreshed on every install.
    const emitted = installAntigravitySkills(agyDir, { agyOnly: !forClaude });
    printStep("Antigravity", `${emitted.skills} skills (${emitted.files} files) → ${rel(path.join(agyDir, "skills"))}/`);
    totalFiles += emitted.files;

    // GEMINI.md: the project's own file once written. Never overwritten.
    const brainPath = path.join(installBase, runtimes.RUNTIMES.agy.brainFile);
    if (!fs.existsSync(brainPath)) {
      // Set here as well: an agy-only install does not pass through step 6.
      config.language = installLanguage(installBase);
      fs.writeFileSync(brainPath, generateBrainFile(config, "agy"));
      printStep("GEMINI.md", "Generated project brain file");
      totalFiles++;
    } else {
      printSkip("GEMINI.md", "already exists — preserved");
    }

    // hooks.json: the guards, through scripts/runtime-hook-adapter.js. An
    // existing file keeps everything that is not the framework's own group;
    // that group is upgraded when it is one a release wrote (M-0021 E1).
    // Without the scripts (--no-hooks) there is nothing to run.
    if (!flags.noHooks) {
      const hooksJsonPath = path.join(agyDir, runtimes.RUNTIMES.agy.hooksFile);
      if (!fs.existsSync(hooksJsonPath)) {
        const hooksJson = buildAntigravityHooksJson({
          scope,
          hooksJsonPath,
          scriptsDir: path.join(installBase, "scripts"),
        });
        fs.mkdirSync(path.dirname(hooksJsonPath), { recursive: true });
        fs.writeFileSync(hooksJsonPath, JSON.stringify(hooksJson, null, 2) + "\n");
        printStep("Antigravity hooks", `${rel(hooksJsonPath)} (guards via scripts/runtime-hook-adapter.js)`);
        if (scope === "local") {
          print(`    ${c.dim}↳ Commit ${rel(hooksJsonPath)} and scripts/ so every checkout and worktree has the guards.${c.reset}`);
        }
        totalFiles++;
      } else {
        upgradeAntigravityHooks({
          hooksJsonPath,
          scope,
          scriptsDir: path.join(installBase, "scripts"),
          label: rel(hooksJsonPath),
        });
      }
    } else {
      printSkip("Antigravity hooks", "skipped (--no-hooks)");
    }
  }

  // ── 7. .planning/ directory ──
  const planningDir = path.join(installBase, ".planning");

  const planningCreated = ensureDir(planningDir);

  if (planningCreated) {
    // Create PROJECT.md stub
    const projectMd = `# ${config.projectName || "Project"}

## Product Vision

${config.productDescription || config.description || "[Describe the product vision]"}

## Target Users

(To be defined)

## Success Criteria

(To be defined)

## Status

- **Phase:** Not started
- **Initialized:** ${new Date().toISOString().split("T")[0]}
- **Type:** ${projectType}

## Requirements

_Add requirements here or run /apes-build with a PRD._
`;
    fs.writeFileSync(path.join(planningDir, "PROJECT.md"), projectMd);

    // Create MEMORY.md
    fs.writeFileSync(
      path.join(planningDir, "MEMORY.md"),
      `# Memory\n\nCross-session learnings and patterns.\n\n- ${new Date().toISOString().split("T")[0]}: Project initialized with Dos Apes v${VERSION}\n`
    );

    printStep("Planning", ".planning/ (PROJECT.md, MEMORY.md)");
    totalFiles += 2;
  } else {
    printSkip("Planning", ".planning/ already exists — preserved");
  }

  // Mission state directories — scaffold only when the tree does not exist.
  // If .planning/missions/ already exists we leave it entirely alone so that
  // re-running the installer never disturbs in-flight missions.
  const missionsRoot = path.join(planningDir, "missions");
  const missionStates = ["todo", "doing", "review", "done", "canceled"];

  if (!fs.existsSync(missionsRoot)) {
    fs.mkdirSync(missionsRoot, { recursive: true });
    for (const state of missionStates) {
      const stateDir = path.join(missionsRoot, state);
      fs.mkdirSync(stateDir, { recursive: true });
      // .gitkeep keeps the empty state directory tracked by git
      fs.writeFileSync(path.join(stateDir, ".gitkeep"), "");
    }
    printStep(
      "Missions",
      `.planning/missions/{${missionStates.join(",")}}/ (.gitkeep in each)`
    );
    totalFiles += missionStates.length; // count the .gitkeep files
  } else {
    printSkip("Missions", ".planning/missions/ already exists — preserved");
  }

  // ROADMAP.md — copy template only if no roadmap exists
  const roadmapPath = path.join(planningDir, "ROADMAP.md");
  if (!fs.existsSync(roadmapPath)) {
    const roadmapTemplate = path.join(FRAMEWORK_DIR, "templates", "ROADMAP-TEMPLATE.md");
    if (fs.existsSync(roadmapTemplate)) {
      fs.copyFileSync(roadmapTemplate, roadmapPath);
      printStep("Roadmap", ".planning/ROADMAP.md (phase + mission tracker)");
      totalFiles++;
    } else {
      // Fallback if template is missing from the package for any reason
      fs.writeFileSync(
        roadmapPath,
        `# Roadmap\n\n_Run /apes-build to generate phases from PRD._\n`
      );
      printStep("Roadmap", ".planning/ROADMAP.md (stub — template not found)");
      totalFiles++;
    }
  } else {
    printSkip("Roadmap", ".planning/ROADMAP.md already exists — preserved");
  }

  // ── 8. Templates ──
  const docsTemplateDir = path.join(installBase, "docs", "templates");
  ensureDir(docsTemplateDir);

  const templatesToCopy = [
    "PRD-TEMPLATE.md",
    "adr-template.md",
    "execplan-template.md",
    "architecture-rules-template.md",
    "pipeline-test-scenario.md",
    "mission-template.md",
  ];
  let templateCount = 0;

  for (const tmpl of templatesToCopy) {
    const src = path.join(FRAMEWORK_DIR, "templates", tmpl);
    const dest = path.join(docsTemplateDir, tmpl);
    if (fs.existsSync(src) && !fs.existsSync(dest)) {
      fs.copyFileSync(src, dest);
      templateCount++;
    }
  }

  if (templateCount > 0) {
    printStep("Templates", `${templateCount} templates → docs/templates/`);
    totalFiles += templateCount;
  }

  // ── 8b. Codex review config (.dos-apes/) ──
  // L8 (Codex external review) opt-in config + capability cache home.
  // Copy template config and README; never overwrite existing user config.
  const dosApesDir = path.join(installBase, ".dos-apes");
  ensureDir(dosApesDir);

  const codexFiles = [
    "codex-review-config.json",
    "codex-review-config.README.md",
    "codex-review-prompt.md",
    "codex-review-schema.json",
  ];
  let codexCount = 0;

  for (const file of codexFiles) {
    const src = path.join(FRAMEWORK_DIR, "templates", file);
    const dest = path.join(dosApesDir, file);
    if (fs.existsSync(src) && !fs.existsSync(dest)) {
      fs.copyFileSync(src, dest);
      codexCount++;
      // An Antigravity-only project has no `claude` to apply L8 fixes with:
      // a new config names agy as the loop's fixer. Only a config created by
      // this run is touched, and no fixer_model is set.
      if (file === "codex-review-config.json" && forAgy && !forClaude) {
        const text = fs.readFileSync(dest, "utf8");
        const stamped = text.replace(/"fixer":\s*"claude"/, '"fixer": "agy"');
        if (stamped !== text) {
          fs.writeFileSync(dest, stamped);
        } else {
          const parsed = JSON.parse(text);
          parsed.fixer = "agy";
          fs.writeFileSync(dest, JSON.stringify(parsed, null, 2) + "\n");
        }
      }
    }
  }

  // ── 8b-2. Project config (.dos-apes/project-config.json) ──
  // Names the integration branch ("main" in the template). Copied only when
  // absent: a project that set another branch keeps it. No prompt question.
  {
    const src = path.join(FRAMEWORK_DIR, "templates", "project-config.json");
    const dest = path.join(dosApesDir, "project-config.json");
    if (fs.existsSync(src) && !fs.existsSync(dest)) {
      fs.copyFileSync(src, dest);
      printStep("Project config", "project-config.json → .dos-apes/ (integration branch: main, language: en-US)");
      totalFiles += 1;
    }
  }

  // ── 8b-2b. Review policy (.dos-apes/review-policy.json) ──
  // Escalation rules, who adjudicates, the delivery gate and the evidence
  // caps (M-0020). Copied only when absent: a project's policy is never
  // overwritten. Owner mode, so adjudication behaves as it did before.
  {
    const src = path.join(FRAMEWORK_DIR, "templates", "review-policy.json");
    const dest = path.join(dosApesDir, "review-policy.json");
    if (fs.existsSync(src) && !fs.existsSync(dest)) {
      fs.copyFileSync(src, dest);
      printStep("Review policy", "review-policy.json → .dos-apes/ (owner adjudicates; delivery gate on)");
      totalFiles += 1;
    } else if (fs.existsSync(dest)) {
      printSkip("Review policy", ".dos-apes/review-policy.json already exists — preserved");
    }
  }

  // ── 8b-2c. Installed-file list (.dos-apes/framework-files.json) ──
  // Framework-owned and refreshed on every install: the files a mission may
  // not change without a person seeing it (lib/review-policy.js).
  {
    const manifest = frameworkFileManifest({
      runtimeIds: [...(forClaude ? ["claude"] : []), ...(forAgy ? ["agy"] : [])],
      scripts: !flags.noHooks,
    });
    fs.writeFileSync(path.join(dosApesDir, "framework-files.json"), JSON.stringify(manifest, null, 2) + "\n");
    printStep("Installed files", `framework-files.json → .dos-apes/ (${manifest.files.length} paths that always go to a person)`);
    totalFiles += 1;
  }

  // ── 8b-3. Verification checks (.dos-apes/verification.json) ──
  // The named checks scripts/verify-run.js runs. Written only when absent:
  // a project's own checks are never overwritten.
  {
    const dest = path.join(dosApesDir, "verification.json");
    if (!fs.existsSync(dest)) {
      const pm = detectPackageManager(installBase) || config.packageManager || "npm";
      const verification = defaultVerificationConfig({ packageManager: pm, scripts: !flags.noHooks });
      fs.writeFileSync(dest, JSON.stringify(verification, null, 2) + "\n");
      printStep(
        "Verification",
        `verification.json → .dos-apes/ (${Object.keys(verification.checks).length} checks for scripts/verify-run.js, ${pm})`
      );
      totalFiles += 1;
    } else {
      printSkip("Verification", ".dos-apes/verification.json already exists — preserved");
    }
  }

  if (codexCount > 0) {
    printStep("Codex L8", `${codexCount} files → .dos-apes/ (disabled by default)`);
    totalFiles += codexCount;
  }

  // ── 8c. Claude Desktop authoring skills ──
  // Authoring guides (parent + PRD/feature/bugfix workflows) for users to
  // drop into a Claude Desktop project. Skipped entirely if the destination
  // directory already exists — user may have customized.
  const cdsSrc = path.join(FRAMEWORK_DIR, "claude-desktop-skills");
  const cdsDest = path.join(installBase, "claude-desktop-skills");

  if (fs.existsSync(cdsSrc)) {
    if (!fs.existsSync(cdsDest)) {
      const cdsCount = copyDir(cdsSrc, cdsDest, "claude-desktop-skills");
      if (cdsCount > 0) {
        printStep("Claude Desktop", `${cdsCount} authoring skills → claude-desktop-skills/`);
        print(`    ${c.dim}↳ Copy these .md files into your Claude Desktop project's project files.${c.reset}`);
        totalFiles += cdsCount;
      }
    } else {
      printSkip("Claude Desktop", "claude-desktop-skills/ already exists — preserved");
    }
  }

  // ── 9. CI Workflows (optional) ──
  if (!flags.noCi) {
    const ciSrc = path.join(FRAMEWORK_DIR, "ci");
    if (fs.existsSync(ciSrc)) {
      const ciDest = path.join(installBase, ".github", "workflows");
      const ci = installWorkflows({
        srcDir: ciSrc,
        destDir: ciDest,
        projectDir: installBase,
        runtimeIds: chosenRuntimes,
      });
      if (ci.written.length > 0) {
        printStep("CI", `${ci.written.length} workflow template${ci.written.length === 1 ? "" : "s"} → .github/workflows/ (${ci.written.join(", ")})`);
        print(`    ${c.dim}↳ ${describeNodeSource(ci.node)}${c.reset}`);
        totalFiles += ci.written.length;
      }
      // An existing workflow file is never overwritten.
      for (const name of ci.skipped) {
        printSkip("CI", `.github/workflows/${name} already exists — kept as it is, not overwritten`);
      }
      for (const name of ci.excluded) {
        printSkip("CI", `${name} not installed — it runs Claude Code, and this install is for agy only`);
      }
    }
  } else {
    printSkip("CI", "skipped (--no-ci)");
  }

  // ── 10. .gitignore additions ──
  const gitignorePath = path.join(installBase, ".gitignore");
  const gitignoreAdditions = [
    "# Dos Apes",
    ".planning/metrics/",
    ".planning/.modified-files.txt",
    ".planning/.current-metrics.txt",
  ];

  if (fs.existsSync(gitignorePath)) {
    const existing = fs.readFileSync(gitignorePath, "utf8");
    const missing = gitignoreAdditions.filter((line) => !existing.includes(line));
    if (missing.length > 0) {
      fs.appendFileSync(gitignorePath, "\n" + missing.join("\n") + "\n");
      printStep("Gitignore", "Added Dos Apes entries");
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SUMMARY
  // ═══════════════════════════════════════════════════════════════════════════

  // The line that says how to start, padded to the box's inner width (59).
  const startPlain = forClaude ? "Start Claude Code and run /apes-help" : "Start agy here and ask for the apes-help skill";
  const startLine = (forClaude
    ? `${c.white}Start Claude Code and run ${c.bold}/apes-help${c.reset}`
    : `${c.white}${startPlain}${c.reset}`) + " ".repeat(59 - startPlain.length);

  console.log(`
${c.green}╔══════════════════════════════════════════════════════════════╗
║                                                              ║
║   ${c.bold}✅ Dos Apes v${VERSION} installed!${c.reset}${c.green}                              ║
║                                                              ║
║   ${c.white}${totalFiles} files installed${c.green}                                       ║
║                                                              ║
║   ${startLine}${c.green}║
║                                                              ║
║   ${c.cyan}🦍🦍 Ready to ship!${c.green}                                         ║
║                                                              ║
╚══════════════════════════════════════════════════════════════╝${c.reset}`);

  // ── Next Steps ──
  console.log();

  for (const l of nextStepsLines(projectType, chosenRuntimes)) {
    if (l === null) console.log();
    else print(l[0], l[1]);
  }

  console.log();
  print("  Docs: https://github.com/dos-apes/dos-apes-super-agent-framework", c.blue);
  console.log();
}

// ─── Next steps ─────────────────────────────────────────────────────────────

/**
 * The "Next steps" block printed at the end of an install, for the runtimes
 * that were installed (M-0018 B). Returns the lines in order: [text, color],
 * or null for a blank line.
 *
 * For claude alone the block is what 4.2.0 printed, byte for byte. With agy
 * in the set it names GEMINI.md and agy, and points at the README's "Before
 * your first mission" steps (commit the hooks, check the guards once). The
 * Claude Desktop authoring lines are on every install.
 */
function nextStepsLines(projectType, runtimeIds) {
  const ids = runtimes.RUNTIME_IDS.filter((id) => (runtimeIds || []).includes(id));
  if (ids.length === 0) {
    throw new Error("nextStepsLines: at least one runtime is required");
  }
  const forClaude = ids.includes("claude");
  const forAgy = ids.includes("agy");
  const brainFiles = ids.map((id) => runtimes.RUNTIMES[id].brainFile).join(" and ");
  const start = forClaude && forAgy
    ? "Start Claude Code or agy in the project"
    : forAgy ? "Start agy in the project" : "Start Claude Code";

  const desktop = [
    ["    4. (Optional) Enable the Claude Desktop authoring workflow:", c.white],
    ["       Copy ./claude-desktop-skills/*.md into your Claude Desktop project.", c.dim],
    ["       Lets Claude Desktop guide you through PRDs, feature missions, and bug reports.", c.dim],
    null,
  ];
  const agyPointer = forAgy
    ? [["    Before the first mission, follow \"Before your first mission\" in the README (agy).", c.white], null]
    : [];

  if (projectType === "greenfield") {
    return [
      ["  Next steps:", c.bold],
      null,
      [`    1. Review ${brainFiles} and customize for your project`, c.white],
      ["    2. Create your PRD (see docs/templates/PRD-TEMPLATE.md)", c.white],
      [`    3. ${start} and run:`, c.white],
      null,
      ["       /apes-build --prd your-prd.md", c.cyan],
      null,
      ...desktop,
      ...agyPointer,
      ["    The framework will plan, build, test, and ship autonomously. 🚀", c.dim],
    ];
  }
  return [
    ["  Next steps:", c.bold],
    null,
    [`    1. ${start}`, c.white],
    ["    2. Run /apes-map to analyze your codebase", c.white],
    ["    3. Then use:", c.white],
    null,
    ['       /apes-feature "Add user authentication"', c.cyan],
    ['       /apes-fix "Login button not responding"', c.cyan],
    ['       /apes-refactor "Extract API client"', c.cyan],
    null,
    ...desktop,
    ...agyPointer,
    ["    The framework will plan, implement, test, and commit. 🚀", c.dim],
  ];
}

// ─── Run ────────────────────────────────────────────────────────────────────

if (require.main === module) {
  main().catch((err) => {
    console.error(`\n${c.red}  Installation failed:${c.reset}`, err.message);
    process.exit(1);
  });
}

module.exports = {
  generateSkillRules,
  customizeSettings,
  unpatchWindowsHooks,
  // M-0017 D — runtimes
  RUNTIME_CHOICES,
  resolveRuntimes,
  generateBrainFile,
  emitAntigravitySkill,
  buildAntigravityHooksJson,
  // M-0021 E
  upgradeAntigravityHooks,
  upgradeClaudeHooks,
  // M-0018 A5 — exported for the line-ending test
  copyDir,
  // M-0018 B
  nextStepsLines,
  // M-0019 D
  PROJECT_MANIFESTS,
  detectProjectType,
  // M-0019 C
  NODE_SETUP_PLACEHOLDER,
  CLAUDE_ONLY_WORKFLOWS,
  resolveNodeVersionSource,
  installWorkflows,
  // M-0019 A1
  defaultVerificationConfig,
  detectPackageManager,
  // M-0020 B1
  frameworkFileManifest,
};
