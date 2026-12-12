#!/usr/bin/env node

// codex-review.js — single-shot L8 review pass by an external reviewer CLI.
//
// Usage:
//   node scripts/codex-review.js --base <ref> [--mission <id>] [--out <path>]
//                                [--contract base|working-tree]
//
// Behavior (in order):
//   1. Load .dos-apes/codex-review-config.json via codex-config.js. L8 is
//      opt-in: skip unless the config is a parsed object with enabled:true
//      (absent/unparseable/invalid config all skip — absence is not consent).
//   2. Resolve the review target through lib/review-target.js (M-0014 B):
//      - the mission file, when --mission is given: the invoking checkout's
//        planning directory first, then the project root's (mission_source);
//      - the head to review: the mission's workspace.branch when it
//        resolves, else HEAD of its declared worktree when that path is a
//        worktree root, else the project root's HEAD (head_source). A
//        mission whose merge block says merged: true is not reviewable:
//        exit 2, "already merged as <sha>; review precedes merge". A merge
//        block never changes the head or the base.
//      Without --mission, no mission is loaded and the review runs
//      standalone on the INVOKING checkout's HEAD ("invoking-checkout").
//      Working-tree files (.dos-apes/ config, prompt template, schema) are
//      read from the invoking checkout when it has them, else from the
//      project root.
//      A mission that requires L8 (codex.required true or non-boolean, in
//      any copy) has no working-tree fallback: its reviewer settings, prompt
//      and schema must all be tracked at the base revision, or the run is
//      refused (exit 1, "required_base") naming what is missing. When the
//      main checkout has its own copy of the mission, the reviewed branch
//      comes only from that copy's workspace block; without one the run is
//      refused (exit 1, "workspace"). Its base
//      is the integration branch only (project config, else "main", local
//      then origin): diff_base is ignored and a --base naming any other
//      commit is refused (exit 1, "base").
//   3. Resolve the reviewer settings (provider, model, reasoning_effort,
//      sandbox, timeout_seconds, skip_paths) from the BASE revision: the
//      config as committed at the merge-base of base and the reviewed branch,
//      so a branch cannot choose its own reviewer. When the config is not
//      tracked at the base, the working tree is used and the record says so
//      (settings_source) — except for a required mission, see 2. The settings are validated before any use: an
//      unsafe value, an unknown provider, or a sandbox other than read-only
//      refuses the run.
//   4. Verify readiness of that provider + model (cache-first; see the
//      adapter's checkReady in codex-providers.js). Not ready → skip
//      (fail-open).
//   5. A --mission that cannot be resolved exits 2. Compute diff vs the base:
//      --base, else `integration_branch` from the project root's
//      .dos-apes/project-config.json when it sets the key (the main
//      checkout's copy, never a mission worktree's), else config.diff_base
//      (default 'main').
//      The record says which one supplied it (base_source: flag |
//      integration_branch | diff_base — M-0014 A3). An integration_branch
//      that is not a plain branch name refuses the run. Empty diff without
//      --mission → skip "no changes" (exit 0). With --mission, an empty diff
//      exits 2 unless the mission is done or canceled, which skip
//      "no changes".
//   6. Load the review contract — the prompt template and the review schema.
//      Like the settings, each file comes from the BASE revision when it is
//      tracked there, else from the working tree (M-0013 C2), so a branch
//      cannot rewrite what its reviewer is asked or what counts as a valid
//      answer. `--contract working-tree` forces the working tree for both;
//      it is refused (exit 1) when the mission declares codex.required true
//      or non-boolean (M-0013 G1), before anything is resolved or spawned.
//      Build the prompt, let the provider adapter prepare it, and invoke the
//      reviewer with the prompt on stdin.
//   7. Classify any failure (see FAILURE KINDS), let the adapter read the
//      review, run the shared validator, filter findings against skip_paths.
//   8. Write the review record to --out (or
//      .dos-apes/codex-reviews/<mission-id | adhoc>/<stamp>.json), append an L8 entry to the
//      reviewed mission's own verification log and update its codex block
//      — on the mission copy step 2 found, never on another checkout's or
//      on whichever mission is active — and print the record to stdout.
//      The record carries provider, model, effort_used, settings_source,
//      contract_source, base_source, base_sha, mission_source, head_source
//      and prompt_chars beside the reviewer's own fields.
//
// Exit codes:
//   0  review completed (any verdict) OR skipped (skipped:true in stdout)
//   1  script error, refused settings, or reviewer failure. For the last two
//      stdout carries one JSON line: { error:true, kind, message } for a
//      reviewer failure, { error:true, refused:<field>, message } for a
//      refusal.
//   2  --mission given and either the mission cannot be resolved, or the
//      diff is empty while the mission is not done/canceled
//
// FAILURE KINDS (the `kind` of a reviewer failure):
//   launch_failed    the binary is not on PATH or could not be started
//   timeout          spawnSync reported ETIMEDOUT — and only then
//   terminated       killed by a signal without a timeout; most likely the
//                    output exceeded maxBuffer (64 MiB)
//   input_too_large  the OS or the reviewer rejected the input as too long
//   nonzero_exit     the reviewer ran and exited non-zero
//   invalid_output   the reviewer exited 0 but produced no valid review
//
// Cross-platform note: the prompt always goes on the reviewer's stdin, via
// spawnSync's `input` option. That is Node's OS-level stdin write — not shell
// piping — so it is uniform across PowerShell/cmd/bash, has no argv size
// ceiling, and keeps diff text out of cmd.exe when the binary is a `.cmd`
// shim. Arguments that would meet cmd.exe are refused if they carry a shell
// metacharacter.

"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

const { MissionTracker } = require("../lib/mission-tracker.js");
const reviewTarget = require("../lib/review-target.js");
// Defined in mission-schema beside CODEX_VERDICTS; re-exported below for
// existing consumers of codex-review.js (M-0011 AC-5).
const { VERDICT_TO_LAST_VERDICT } = require("../lib/mission-schema.js");
const reviewFindings = require("../lib/review-findings.js");
const { loadCodexConfigFor } = require("./codex-config.js");
const { readIntegrationBranch, resolveReviewBase, resolveRequiredReviewBase } = require("../lib/project-config.js");
const {
  PROVIDER_NAMES,
  DEFAULT_PROVIDER,
  getProvider,
  resolveBinary,
  spawnBinary,
  findShellUnsafeArg,
} = require("./codex-providers.js");

// ─── Paths ──────────────────────────────────────────────────────────────────

// The main checkout, and the checkout this run was started from (a mission
// worktree's root, or the main checkout itself).
const PROJECT_ROOT = reviewTarget.findProjectRoot(process.cwd());
const INVOKING_ROOT = reviewTarget.findInvokingRoot(process.cwd(), PROJECT_ROOT);

// The project config (integration branch) is read from the project root —
// the main checkout — and only there. A mission worktree carries the branch's
// own copy of the file; reading that one would let the branch under review
// choose the base it is diffed against, and with it the revision its
// reviewer settings and contract are read from.
const PROJECT_CONFIG_ROOTS = Object.freeze([PROJECT_ROOT]);
const DOS_APES_DIR = path.join(PROJECT_ROOT, ".dos-apes");
// Working-tree copies of the reviewer config and the review contract: the
// invoking checkout's file when it has one, else the project root's
// (M-0014 B6). Run artifacts and the capability cache stay under the project
// root. The invoking checkout's files sit on the branch under review, so
// they can tune the review but not switch it off: see loadCodexConfigFor.
const workingTreeFile = (name) =>
  reviewTarget.preferInvoking(path.join(".dos-apes", name), INVOKING_ROOT, PROJECT_ROOT);
const CONFIG_PATH = workingTreeFile("codex-review-config.json");
const PROMPT_PATH = workingTreeFile("codex-review-prompt.md");
const SCHEMA_PATH = workingTreeFile("codex-review-schema.json");
const CAPABILITIES_PATH = path.join(DOS_APES_DIR, "codex-capabilities.json");
const REVIEWS_DIR = path.join(DOS_APES_DIR, "codex-reviews");
const CHECK_SCRIPT = path.join(PROJECT_ROOT, "scripts", "codex-check.js");

// Mission states in which an empty diff under --mission is expected.
const TERMINAL_MISSION_STATES = Object.freeze(["done", "canceled"]);
const CONFIG_REL_PATH = ".dos-apes/codex-review-config.json";
const PROMPT_REL_PATH = ".dos-apes/codex-review-prompt.md";
const SCHEMA_REL_PATH = ".dos-apes/codex-review-schema.json";
// Where the review contract (prompt template + schema) is read from. "base"
// means the base revision for each file tracked there, the working tree for
// the rest; "working-tree" forces the working tree for both (M-0013 C2).
const CONTRACT_MODES = Object.freeze(["base", "working-tree"]);
const REVIEWER_MAX_BUFFER = 64 * 1024 * 1024;

// Settings that flow into the reviewer's command line. Each must be a plain
// token: they become argv entries, and on Windows a `.cmd` shim puts argv
// through cmd.exe (M-0012 H2).
const SAFE_SETTING_RE = /^[A-Za-z0-9._:-]+$/;
const VALIDATED_SETTINGS = Object.freeze(["provider", "model", "reasoning_effort", "sandbox"]);
// The settings that decide who reviews and how. Resolved from the base
// revision as one block (M-0012 H6); `enabled`, `diff_base` and the loop keys
// stay working-tree decisions.
const REVIEWER_SETTING_KEYS = Object.freeze([
  "provider", "model", "reasoning_effort", "sandbox", "timeout_seconds", "skip_paths",
]);
const REQUIRED_SANDBOX = "read-only";
const REVIEW_VERDICTS = Object.freeze(["accept", "revise", "reject"]);
// Used when the schema file declares no `required` list of its own.
const DEFAULT_REQUIRED_KEYS = Object.freeze(["verdict", "confidence", "summary", "findings"]);

// No `enabled` key here by design (M-0005): enablement comes only from a
// strict enabled === true on the parsed config — see codex-config.js.
const DEFAULT_CONFIG = {
  provider: DEFAULT_PROVIDER,
  model: "gpt-6.1-sol",
  reasoning_effort: "high",
  sandbox: "read-only",
  diff_base: "main",
  timeout_seconds: 300,
  skip_paths: [],
};

// ─── CLI parsing ────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const out = { base: null, mission: null, out: null, contract: "base", help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case "--base": out.base = argv[++i]; break;
      case "--mission": out.mission = argv[++i]; break;
      case "--out": out.out = argv[++i]; break;
      case "--contract": {
        const value = argv[++i];
        if (!CONTRACT_MODES.includes(value)) {
          refuse("contract", `--contract must be one of ${CONTRACT_MODES.join(" | ")} — got ${JSON.stringify(value)}`);
        }
        out.contract = value;
        break;
      }
      case "--help":
      case "-h": out.help = true; break;
      default:
        process.stderr.write(`codex-review: unknown argument '${a}'\n`);
        process.exit(1);
    }
  }
  return out;
}

function printHelp() {
  process.stdout.write(
    "Usage: node scripts/codex-review.js --base <ref> [--mission <id>] [--out <path>]\n" +
    "                                    [--contract base|working-tree]\n" +
    "\n" +
    "Single-shot L8 review pass. Reads config from .dos-apes/.\n" +
    "Base: --base, else integration_branch (.dos-apes/project-config.json),\n" +
    "else the reviewer config's diff_base.\n" +
    "Skips silently when disabled, the reviewer is unavailable, or the diff is empty.\n" +
    "\n" +
    "--contract  where the prompt template and review schema are read from.\n" +
    "            base (default): the base revision for each file tracked there,\n" +
    "            else the working tree. working-tree: always the working tree;\n" +
    "            refused when --mission names a mission with codex.required.\n"
  );
}

// ─── Output helpers ─────────────────────────────────────────────────────────

function emit(payload, exitCode) {
  process.stdout.write(JSON.stringify(payload) + "\n");
  process.exit(exitCode);
}

function warn(msg) {
  process.stderr.write(`codex-review: ${msg}\n`);
}

// A setting or argument the runner will not act on. Exit 1, field named.
function refuse(field, message) {
  warn(`refused (${field}): ${message}`);
  return emit({ error: true, refused: field, message }, 1);
}

// A classified reviewer failure. Exit 1, machine-readable kind on stdout.
function failReview(kind, message) {
  warn(`[${kind}] ${message}`);
  return emit({ error: true, kind, message }, 1);
}

// ─── Diff ───────────────────────────────────────────────────────────────────

function computeDiff(range) {
  const args = ["diff", "--unified=5", range];
  let text;
  try {
    text = execFileSync("git", args, {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      cwd: PROJECT_ROOT,
    });
  } catch (err) {
    throw new Error(`git diff failed: ${err.stderr ? err.stderr.toString().trim() : err.message}`);
  }

  let stat;
  try {
    stat = execFileSync("git", ["diff", "--stat", range], {
      encoding: "utf8",
      maxBuffer: 4 * 1024 * 1024,
      cwd: PROJECT_ROOT,
    });
  } catch (err) {
    stat = "";
    warn(`git diff --stat failed: ${err.message}`);
  }

  return { text, stats: stat.trim() };
}

// ─── Mission context ────────────────────────────────────────────────────────
//
// Turns the mission record lib/review-target.js found (B1) into what the
// prompt needs: the body and its Acceptance Criteria section. A null record
// (no --mission, or a mission that was not found) yields empty context.
//
// The lookup itself is more permissive than tracker.findMissionById: it also
// accepts the legacy file names "<id>.md" and "<id>_<slug>.md".

function missionContext(mission) {
  if (!mission) return { context: "", acceptance: "", state: null, frontmatter: null };
  const body = mission.body || "";
  const state = mission.state;
  const frontmatter = mission.frontmatter || null;

  // Extract an Acceptance Criteria section (## or ### heading). The lib's
  // extractBodySection only handles `## ` headings, so we stay with the
  // permissive inline scan here to also catch `### Acceptance Criteria`.
  const lines = body.split(/\r?\n/);
  let inSection = false;
  const accLines = [];
  for (const line of lines) {
    if (/^#{2,}\s+Acceptance\s+Criteria\b/i.test(line)) {
      inSection = true;
      continue;
    }
    if (inSection && /^#{1,}\s/.test(line)) break;
    if (inSection) accLines.push(line);
  }

  return {
    context: body.trim(),
    acceptance: accLines.join("\n").trim(),
    state,
    frontmatter,
  };
}

// ─── Prompt building ────────────────────────────────────────────────────────

// M-0011 AC-3 / R1. Three properties, all load-bearing:
//   - Function replacement, never a string: a string replacement expands
//     `$&`, `$$`, `$1`, `` $` `` and `$'`, and diffs and mission text
//     routinely contain them. The function form inserts the value verbatim.
//   - One pass over the template with one regex: inserted values are never
//     rescanned, so a mission text or diff containing `{{DIFF}}` stays
//     literal instead of receiving the diff.
//   - Only the FIRST occurrence of each placeholder is filled; later ones
//     stay literal. Templates installed before M-0011 repeat every
//     placeholder in a documentation table after the real insertion sites,
//     and the installer never overwrites an existing template — this keeps
//     the diff out of that table on existing installs too.
const PLACEHOLDER_RE = /\{\{(MISSION_CONTEXT|ACCEPTANCE_CRITERIA|DIFF_STATS|DIFF)\}\}/g;

function buildPrompt(template, vars) {
  const values = {
    MISSION_CONTEXT: vars.mission_context || "",
    ACCEPTANCE_CRITERIA: vars.acceptance_criteria || "",
    DIFF_STATS: vars.diff_stats || "",
    DIFF: vars.diff || "",
  };
  const filled = new Set();
  return template.replace(PLACEHOLDER_RE, (match, name) => {
    if (filled.has(name)) return match;
    filled.add(name);
    return values[name];
  });
}

// ─── Glob filter ────────────────────────────────────────────────────────────

// Convert a minimal glob (supports **, *, ?) into a RegExp anchored at full
// match. Sufficient for the documented skip_paths patterns; not a full
// minimatch implementation.
function globToRegex(glob) {
  let re = "^";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          re += "(?:.*/)?";
          i += 2;
        } else {
          re += ".*";
          i += 1;
        }
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else if (".+^$|(){}[]\\".includes(c)) {
      re += "\\" + c;
    } else {
      re += c;
    }
  }
  re += "$";
  return new RegExp(re);
}

function filterFindings(findings, skipPaths) {
  if (!Array.isArray(findings)) return [];
  if (!skipPaths || skipPaths.length === 0) return findings;
  const matchers = skipPaths.map(globToRegex);
  return findings.filter((f) => {
    const file = String(f.file || "").replace(/\\/g, "/");
    return !matchers.some((m) => m.test(file));
  });
}

// ─── Reviewer settings (M-0012 H2, H6, A1) ──────────────────────────────────

function gitOut(args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    cwd: PROJECT_ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 16 * 1024 * 1024,
  });
}

// The reviewer config as committed at `sha`, or null when it is not tracked
// there. Throws when it is tracked but is not a JSON object: the trusted copy
// being broken is a reason to stop, not to fall back to the branch's copy.
function readConfigAtRevision(sha) {
  const spec = `${sha}:${CONFIG_REL_PATH}`;
  const exists = spawnSync("git", ["cat-file", "-e", spec], {
    cwd: PROJECT_ROOT, stdio: "ignore",
  });
  if (exists.status !== 0) return null;

  const text = gitOut(["show", spec]);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(`${CONFIG_REL_PATH} at base ${sha.slice(0, 12)} is not parseable JSON: ${err.message}`);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${CONFIG_REL_PATH} at base ${sha.slice(0, 12)} is not a JSON object`);
  }
  return parsed;
}

function pickReviewerSettings(source) {
  const settings = {};
  for (const key of REVIEWER_SETTING_KEYS) settings[key] = source[key];
  return settings;
}

// Resolve who reviews and how. `workingConfig` is the already-loaded working
// tree config (defaults merged). Returns { settings, settings_source,
// base_sha }; throws on an unresolvable merge-base or a broken base config.
function resolveReviewerSettings({ base, branch, workingConfig }) {
  let baseSha;
  try {
    baseSha = gitOut(["merge-base", base, branch]).trim();
  } catch (err) {
    const e = new Error(`could not resolve the merge-base of ${base} and ${branch}: `
      + ((err.stderr && String(err.stderr).trim()) || err.message));
    e.code = "NO_MERGE_BASE";
    throw e;
  }

  const atBase = readConfigAtRevision(baseSha);
  return {
    settings: pickReviewerSettings(atBase ? { ...DEFAULT_CONFIG, ...atBase } : workingConfig),
    settings_source: atBase ? "base" : "working-tree",
    base_sha: baseSha,
  };
}

// Returns null when the settings are usable, else { field, message }.
function validateReviewerSettings(settings, source) {
  for (const field of VALIDATED_SETTINGS) {
    const value = settings[field];
    if (typeof value !== "string" || !SAFE_SETTING_RE.test(value)) {
      return {
        field,
        message: `${field} must be a string matching ${SAFE_SETTING_RE} — got ${JSON.stringify(value)} `
          + `(settings source: ${source})`,
      };
    }
  }
  // Explicit only: an exact, known key. Never inferred from the model name.
  if (!getProvider(settings.provider)) {
    return {
      field: "provider",
      message: `unknown provider ${JSON.stringify(settings.provider)} — known providers: `
        + `${PROVIDER_NAMES.join(", ")} (settings source: ${source})`,
    };
  }
  if (settings.sandbox !== REQUIRED_SANDBOX) {
    return {
      field: "sandbox",
      message: `sandbox must be "${REQUIRED_SANDBOX}" — the reviewer never writes; got `
        + `${JSON.stringify(settings.sandbox)} (settings source: ${source})`,
    };
  }
  return null;
}

// ─── Review contract (M-0013 C2) ────────────────────────────────────────────

// The text of `relPath` as committed at `sha`, or null when it is not tracked
// there.
function readFileAtRevision(sha, relPath) {
  const spec = `${sha}:${relPath}`;
  const exists = spawnSync("git", ["cat-file", "-e", spec], {
    cwd: PROJECT_ROOT, stdio: "ignore",
  });
  if (exists.status !== 0) return null;
  return gitOut(["show", spec]);
}

// Load the prompt template and the review schema. Each file is resolved on
// its own: from `baseSha` when it is tracked there (and `mode` is "base"),
// else from the working tree — a base that tracks only one of the two must
// still pin that one. Returns
//
//   { template, schemaText, schema, schemaFromBase, contract_source }
//
// where contract_source is "base" (both from the base), "working-tree" (both
// from the working tree) or "mixed". Throws with a message naming the file
// and where it was read from when a file is missing from both places or the
// schema is not JSON; a broken schema at the base is never replaced by the
// branch's copy.
function loadReviewContract({ mode, baseSha }) {
  const read = (relPath, absPath, label) => {
    if (mode === "base" && baseSha) {
      const text = readFileAtRevision(baseSha, relPath);
      if (text !== null) return { text, source: "base" };
    }
    if (!fs.existsSync(absPath)) throw new Error(`${label} missing: ${absPath}`);
    return { text: fs.readFileSync(absPath, "utf8"), source: "working-tree" };
  };

  const prompt = read(PROMPT_REL_PATH, PROMPT_PATH, "prompt template");
  const schemaFile = read(SCHEMA_REL_PATH, SCHEMA_PATH, "schema");

  let schema;
  try {
    schema = JSON.parse(schemaFile.text);
  } catch (err) {
    const where = schemaFile.source === "base"
      ? `${SCHEMA_REL_PATH} at base ${baseSha.slice(0, 12)}`
      : SCHEMA_PATH;
    throw new Error(`schema is not valid JSON: ${where}: ${err.message}`);
  }

  return {
    template: prompt.text,
    schemaText: schemaFile.text,
    schema,
    schemaFromBase: schemaFile.source === "base",
    contract_source: prompt.source === schemaFile.source ? prompt.source : "mixed",
  };
}

// ─── Failure classification (M-0012 H3) ─────────────────────────────────────

const INPUT_TOO_LARGE_RE = new RegExp([
  "context[_ ]length[_ ]exceeded",
  "maximum context length",
  "exceeds? the context window",
  "(?:prompt|input) is too (?:long|large)",
  "command line is too long",
  "argument list too long",
].join("|"), "i");

function seconds(ms) {
  return `${(Math.max(0, Number(ms) || 0) / 1000).toFixed(1)}s`;
}

// Classify a spawnSync result. Runs before anything else looks at the result
// — before the effort-rejection retry, before the output is read. Returns
// null for a clean exit, else { kind, message }. Every message states the
// duration that was OBSERVED; the configured limit appears only as "limit".
//
// Order is load-bearing. spawnSync sets signal SIGTERM both when it kills the
// child for a timeout (error.code ETIMEDOUT) and when the child's output
// overruns maxBuffer (error.code ENOBUFS), so the signal alone can never mean
// "timeout".
function classifyReviewerFailure(result, { elapsedMs, timeoutMs, name = "codex" } = {}) {
  const took = seconds(elapsedMs);
  const err = result.error || null;

  if (err && err.code === "ETIMEDOUT") {
    return {
      kind: "timeout",
      message: `${name} timed out after ${took} (limit ${seconds(timeoutMs)})`,
    };
  }
  if (result.signal || (err && err.code === "ENOBUFS")) {
    return {
      kind: "terminated",
      message: `${name} was terminated by ${result.signal || "the runner"} after ${took} without `
        + `timing out (limit ${seconds(timeoutMs)}) — most likely its output exceeded the runner's `
        + `maxBuffer (${REVIEWER_MAX_BUFFER / (1024 * 1024)} MiB)`
        + (err ? `; ${err.message}` : ""),
    };
  }
  if (err) {
    if (err.code === "E2BIG" || err.code === "ENAMETOOLONG") {
      return {
        kind: "input_too_large",
        message: `${name} could not be started after ${took}: the command was too large for the OS (${err.message})`,
      };
    }
    return {
      kind: "launch_failed",
      message: `${name} failed to launch after ${took}: ${err.message}`,
    };
  }
  if (result.status !== 0) {
    const blob = `${result.stderr || ""}\n${result.stdout || ""}`;
    if (INPUT_TOO_LARGE_RE.test(blob)) {
      return {
        kind: "input_too_large",
        message: `${name} exited ${result.status} after ${took} reporting that the input is too large`,
      };
    }
    return {
      kind: "nonzero_exit",
      message: `${name} exited ${result.status} after ${took}`,
    };
  }
  return null;
}

// ─── Effort-rejection predicate (M-0012 H4) ─────────────────────────────────

const REJECTION_WORD_RE =
  /\b(?:unknown|invalid|unrecogni[sz]ed|unsupported|unexpected|rejected|not\s+(?:supported|recogni[sz]ed|allowed|valid|a\s+valid))\b/i;

// True only for a genuine rejection of the reasoning-effort setting: a
// rejection word and the key (`model_reasoning_effort` for Codex) on the SAME
// output line, on a result that carries neither error nor signal. Merely
// mentioning the key — e.g. a failing reviewer echoing its own argv — is not
// a rejection.
function isReasoningEffortRejection(result, key = "model_reasoning_effort") {
  if (!result || result.error || result.signal) return false;
  const needle = String(key).toLowerCase();
  const lines = `${result.stderr || ""}\n${result.stdout || ""}`.split(/\r?\n/);
  return lines.some((line) => line.toLowerCase().includes(needle) && REJECTION_WORD_RE.test(line));
}

// ─── Shared review validator (M-0012 A4, F1) ────────────────────────────────

const JSON_TYPE_CHECKS = {
  string: (v) => typeof v === "string",
  number: (v) => typeof v === "number" && Number.isFinite(v),
  integer: (v) => Number.isInteger(v),
  boolean: (v) => typeof v === "boolean",
  null: (v) => v === null,
  array: (v) => Array.isArray(v),
  object: (v) => v !== null && typeof v === "object" && !Array.isArray(v),
};

function show(value) {
  const text = JSON.stringify(value);
  return text === undefined ? String(value) : text.slice(0, 80);
}

// Check `value` against the subset of JSON Schema this runner enforces:
// type, enum, minimum, maximum, required — recursing through `properties`
// (declared properties only) and `items`. Every other keyword is ignored,
// including ones a full validator would act on (additionalProperties,
// pattern, maxItems, …). Returns null or a message naming the path.
function checkAgainstSchema(value, node, where) {
  if (node === null || typeof node !== "object" || Array.isArray(node)) return null;
  const at = where || "the review";

  if (node.type !== undefined) {
    const types = (Array.isArray(node.type) ? node.type : [node.type])
      .filter((t) => Object.prototype.hasOwnProperty.call(JSON_TYPE_CHECKS, t));
    if (types.length > 0 && !types.some((t) => JSON_TYPE_CHECKS[t](value))) {
      return `${at} must be of type ${types.join(" | ")} — got ${show(value)}`;
    }
  }
  if (Array.isArray(node.enum) && !node.enum.some((allowed) => allowed === value)) {
    return `${at} must be one of ${node.enum.map(show).join(" | ")} — got ${show(value)}`;
  }
  if (typeof value === "number") {
    if (typeof node.minimum === "number" && value < node.minimum) {
      return `${at} must be >= ${node.minimum} — got ${show(value)}`;
    }
    if (typeof node.maximum === "number" && value > node.maximum) {
      return `${at} must be <= ${node.maximum} — got ${show(value)}`;
    }
  }

  if (JSON_TYPE_CHECKS.object(value)) {
    if (Array.isArray(node.required)) {
      for (const key of node.required) {
        if (!Object.prototype.hasOwnProperty.call(value, key)) {
          return `${at} is missing required key '${key}'`;
        }
      }
    }
    if (JSON_TYPE_CHECKS.object(node.properties)) {
      for (const key of Object.keys(node.properties)) {
        if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
        const problem = checkAgainstSchema(value[key], node.properties[key], where ? `${where}.${key}` : key);
        if (problem) return problem;
      }
    }
  }
  if (Array.isArray(value) && node.items !== undefined) {
    for (let i = 0; i < value.length; i++) {
      const problem = checkAgainstSchema(value[i], node.items, `${where}[${i}]`);
      if (problem) return problem;
    }
  }
  return null;
}

// One validator, after the adapter's readReview, for every provider. Returns
// null when `data` is a usable review, else a message. Three layers:
//
//   1. A floor that holds whatever the schema file says: the review is an
//      object with the required top-level keys, verdict is accept | revise |
//      reject, findings is an array of objects carrying the schema's required
//      keys.
//   2. The schema's own value constraints (checkAgainstSchema): type, enum,
//      minimum, maximum and required, at the top level, per finding, and
//      inside line_range. Codex enforces the schema at the API; Copilot only
//      reads it in the prompt, so without this a wrong-cased severity or a
//      string confidence would be recorded and could slip past the loop's
//      severity gate.
//   3. line_range.start <= line_range.end, which the schema cannot express.
function validateReview(data, schema) {
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    return "review is not a JSON object";
  }
  const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

  const topRequired = schema && Array.isArray(schema.required) ? schema.required : DEFAULT_REQUIRED_KEYS;
  for (const key of topRequired) {
    if (!has(data, key)) return `review is missing required key '${key}'`;
  }
  if (!REVIEW_VERDICTS.includes(data.verdict)) {
    return `review verdict must be one of ${REVIEW_VERDICTS.join(" | ")} — got ${JSON.stringify(data.verdict)}`;
  }
  if (!Array.isArray(data.findings)) {
    return "review findings is not an array";
  }

  const items = schema && schema.properties && schema.properties.findings && schema.properties.findings.items;
  const findingRequired = items && Array.isArray(items.required) ? items.required : [];
  for (let i = 0; i < data.findings.length; i++) {
    const f = data.findings[i];
    if (f === null || typeof f !== "object" || Array.isArray(f)) {
      return `review findings[${i}] is not an object`;
    }
    for (const key of findingRequired) {
      if (!has(f, key)) return `review findings[${i}] is missing required key '${key}'`;
    }
  }

  const problem = checkAgainstSchema(data, schema, "");
  if (problem) return `review: ${problem}`;

  for (let i = 0; i < data.findings.length; i++) {
    const range = data.findings[i].line_range;
    if (range === null || typeof range !== "object") continue;
    if (typeof range.start === "number" && typeof range.end === "number" && range.start > range.end) {
      return `review: findings[${i}].line_range has start ${range.start} after end ${range.end}`;
    }
  }
  return null;
}

// ─── Reviewer invocation ────────────────────────────────────────────────────

// Append the reviewer's own output to a failure message and keep the full
// text in a temp log.
function withReviewerOutput(failure, result) {
  const detail = (result.stderr || result.stdout || "").trim();
  if (!detail) return failure;
  const tail = detail.length > 1000 ? `…${detail.slice(-1000)}` : detail;
  const errPath = path.join(os.tmpdir(), `codex-review-err-${process.pid}.log`);
  try { fs.writeFileSync(errPath, detail); } catch {}
  return { ...failure, message: `${failure.message} (full output: ${errPath}):\n${tail}` };
}

// Run one review through `adapter`. Returns { ok:true, data, effort_used }
// or { ok:false, kind, message } / { ok:false, refused, message }.
//
//   adapter         provider adapter from codex-providers.js
//   settings        resolved + validated reviewer settings
//   prompt          the prepared prompt text (always sent on stdin)
//   schema          parsed review schema, for the shared validator
//   schemaPath      the schema as a file, for adapters that pass it by path
//   forbidDowngrade the mission declares codex.required — a rejected effort
//                   fails the run instead of silently reviewing at the CLI's
//                   default effort (M-0012 H5)
function invokeReviewer({ adapter, settings, prompt, schema, schemaPath = SCHEMA_PATH, forbidDowngrade }) {
  const outFile = path.join(os.tmpdir(), `codex-review-${process.pid}.json`);
  const timeoutMs = (Number(settings.timeout_seconds) || 300) * 1000;
  const name = adapter.name;

  const attempt = (effort) => {
    const binary = resolveBinary(adapter.binaryNames);
    if (!binary.found) {
      return {
        failure: {
          kind: "launch_failed",
          message: `${name} failed to launch after ${seconds(0)}: no ${adapter.binaryNames.join("/")} executable found on PATH`,
        },
      };
    }
    const args = adapter.buildArgs({
      ...settings,
      reasoning_effort: effort,
      schemaPath,
      outFile,
    });
    const run = spawnBinary(binary, args, {
      input: prompt, // the prompt goes on stdin, always (M-0012 H1)
      timeout: timeoutMs,
      maxBuffer: REVIEWER_MAX_BUFFER,
    });
    if (run.unsafeArg !== undefined) {
      return {
        refusal: {
          ok: false,
          refused: "argument",
          message: `refusing to spawn ${name} through a shell: argument ${JSON.stringify(run.unsafeArg)} `
            + `contains one of & | < > ^ % ! ( ). The ${name} on PATH is a .cmd/.bat shim, which runs `
            + `under cmd.exe; move the project or the temp directory to a path without those characters, `
            + `or install ${name} as a native executable`,
        },
      };
    }
    // Classify first — nothing below looks at an unclassified result.
    return {
      result: run.result,
      failure: classifyReviewerFailure(run.result, { elapsedMs: run.elapsedMs, timeoutMs, name }),
    };
  };

  try {
    let effortUsed = settings.reasoning_effort;
    let run = attempt(effortUsed);
    if (run.refusal) return run.refusal;

    if (
      adapter.effortRejectionKey &&
      run.failure && run.failure.kind === "nonzero_exit" &&
      isReasoningEffortRejection(run.result, adapter.effortRejectionKey)
    ) {
      if (forbidDowngrade) {
        return {
          ok: false,
          kind: "nonzero_exit",
          message: `${name} rejected reasoning effort "${effortUsed}" and the mission declares `
            + `codex.required: true — refusing to retry at the CLI's default effort. `
            + withReviewerOutput(run.failure, run.result).message,
        };
      }
      warn(`reasoning effort "${effortUsed}" rejected by the installed ${name} CLI; retrying without it `
        + `(recorded as effort_used: "cli-default")`);
      // Clean any stale output from the rejected attempt before retry.
      try { fs.unlinkSync(outFile); } catch (_) {}
      effortUsed = "cli-default";
      run = attempt(null);
      if (run.refusal) return run.refusal;
    }

    if (run.failure) {
      const failure = run.result ? withReviewerOutput(run.failure, run.result) : run.failure;
      return { ok: false, kind: failure.kind, message: failure.message };
    }

    const read = adapter.readReview({
      stdout: run.result.stdout,
      stderr: run.result.stderr,
      status: run.result.status,
      outFile,
    });
    if (!read.ok) return { ok: false, kind: "invalid_output", message: read.message };

    // Same validator for every provider; a failure is final — no retry.
    const problem = validateReview(read.data, schema);
    if (problem) {
      return {
        ok: false,
        kind: "invalid_output",
        message: `${problem}. First 200 chars: ${JSON.stringify(read.data).slice(0, 200)}`,
      };
    }

    return { ok: true, data: read.data, effort_used: effortUsed };
  } finally {
    try { fs.unlinkSync(outFile); } catch (_) { /* may not exist */ }
  }
}

// ─── Output paths ───────────────────────────────────────────────────────────

// .dos-apes/codex-reviews/<mission-id | adhoc>/<stamp>.json (M-0019 B): one
// directory per mission, so one mission's review never lands on another's.
function defaultOutPath(missionId) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dir = path.join(REVIEWS_DIR, reviewTarget.reviewScope(missionId));
  let file = path.join(dir, `${stamp}.json`);
  for (let n = 2; fs.existsSync(file); n++) file = path.join(dir, `${stamp}-${n}.json`);
  return file;
}

// ─── Mission verification log ───────────────────────────────────────────────

// Appends the L8 entry to the reviewed mission's own verification log — the
// companion directory of the mission copy the resolver found (M-0014 B5). It
// used to be handed to log-verification.js, which logs against whichever
// mission is ACTIVE in the checkout it runs in; a review of M-0002 started
// while M-0001 was active was recorded as M-0001's.
function logMissionVerification(mission, review, outputPath) {
  const verdictToOutcome = { accept: "pass", revise: "fail", reject: "fail" };
  const outcome = verdictToOutcome[review.verdict] || "fail";

  const findingsCount = Array.isArray(review.findings) ? review.findings.length : 0;
  const summary = `Codex L8: ${review.verdict} (confidence ${review.confidence}, ${findingsCount} finding${findingsCount === 1 ? "" : "s"})`;
  const details = {
    mission_id: mission.id,
    verdict: review.verdict,
    confidence: review.confidence,
    findings_count: findingsCount,
    output_path: outputPath,
    provider: review.provider,
    model: review.model,
    effort_used: review.effort_used,
    settings_source: review.settings_source,
    contract_source: review.contract_source,
    base_source: review.base_source,
    base_sha: review.base_sha,
    mission_source: review.mission_source,
    head_source: review.head_source,
    head_sha: review.head_sha,
    head_ref: review.head_ref,
    prompt_chars: review.prompt_chars,
  };

  reviewTarget.appendVerificationRecord(
    mission,
    reviewTarget.buildVerificationRecord({ level: "L8", outcome, summary, details, source: "script" })
  );
}

// ─── Post-review side effects ──────────────────────────────────────────────
//
// After a successful review, two things are recorded against the mission.
// Both are best-effort: by the time we get here the review JSON is already
// on disk and the user is waiting on stdout, so a downstream hiccup must
// never take down the review.
//
// 1. An L8 entry is appended to the mission's verification.jsonl, in the
//    companion directory of the mission copy that was reviewed. A write
//    failure is a warning.
//
// 2. MissionTracker.setCodexState writes the codex block onto the mission
//    frontmatter (M-0005). This routes through the schema validation gate
//    and can throw on a missing mission, schema version mismatch, or
//    invalid field values. Same defense applies.
//
// Both wrappers live here so the defensive pattern is discoverable in one
// place rather than scattered across main(). New post-review side effects
// should follow the same shape: small dedicated try/catch, one stderr line
// on failure, no rethrow.

function countUnresolvedFindings(findings) {
  if (!Array.isArray(findings)) return 0;
  let count = 0;
  for (const f of findings) {
    if (!f || typeof f !== "object") continue;
    const sev = String(f.severity || "").toLowerCase();
    if (sev === "high" || sev === "critical") count++;
  }
  return count;
}

// `mission` is the record from lib/review-target.js: both side effects are
// written to that copy's planning tree. A caller that has only an id (older
// callers, tests) gets the project root's copy looked up; an explicit
// `tracker` still overrides where the codex block goes.
function recordCodexReview({ missionId, mission, review, outputPath, projectRoot, tracker } = {}) {
  // No mission target — nothing to record against.
  if (!missionId) return;

  const root = projectRoot || PROJECT_ROOT;
  let target = mission || null;
  if (!target && !tracker) {
    target = reviewTarget.findMission({
      id: missionId, invokingRoot: root, projectRoot: root, warn,
    }).mission;
  }

  // Side effect 1: append L8 verification log entry.
  if (target) {
    try {
      logMissionVerification(target, review, outputPath);
    } catch (err) {
      warn(`mission verification log skipped: ${err && err.message ? err.message : err}`);
    }
  }

  // Side effect 2: update the codex block on the mission's frontmatter.
  try {
    const last_verdict = VERDICT_TO_LAST_VERDICT[review.verdict];
    if (!last_verdict) {
      warn(`codex block update skipped: unrecognized verdict "${review.verdict}"`);
      return;
    }
    const t = tracker || (target
      ? reviewTarget.trackerFor(target)
      : new MissionTracker({ root: path.join(root, ".planning", "missions") }));
    const relativePath = path.relative(root, outputPath).split(path.sep).join("/");
    t.setCodexState(missionId, {
      last_verdict,
      last_review_path: relativePath,
      unresolved_findings: countUnresolvedFindings(review.findings),
      // Every finding stays counted, whatever the verdict (M-0020 A1).
      ...reviewFindings.codexCountFields(review.findings),
      last_run_at: new Date().toISOString(),
    });
  } catch (err) {
    warn(`codex block update skipped: ${err && err.message ? err.message : err}`);
  }
}

// ─── Main ───────────────────────────────────────────────────────────────────

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    process.exit(0);
  }

  // Opt-in gate — must stay ahead of the readiness gate below.
  const { enabled, reason, config } = loadCodexConfigFor({
    configPath: CONFIG_PATH,
    rootConfigPath: path.join(DOS_APES_DIR, "codex-review-config.json"),
    defaults: DEFAULT_CONFIG,
    warn,
  });

  if (!enabled) {
    return emit({ skipped: true, reason }, 0);
  }

  // The base: --base, then the project's integration branch, then the
  // reviewer config's diff_base (M-0014 A3). The integration branch is
  // validated even when --base makes it unused here — a project config that
  // carries an unsafe value is a reason to stop, not something to step around.
  let base;
  let base_source;
  try {
    for (const root of PROJECT_CONFIG_ROOTS) readIntegrationBranch(root);
    ({ base, base_source } = resolveReviewBase({
      flag: args.base,
      roots: PROJECT_CONFIG_ROOTS,
      diffBase: config.diff_base || DEFAULT_CONFIG.diff_base,
      cwd: PROJECT_ROOT,
    }));
  } catch (err) {
    if (err && (err.code === "INVALID_INTEGRATION_BRANCH" || err.code === "INTEGRATION_BRANCH_UNRESOLVED")) {
      return refuse("integration_branch", err.message);
    }
    throw err;
  }

  // Resolve the mission file and the head to review in one place (M-0014 B).
  // The mission is looked up in the invoking checkout first, then the project
  // root; the head is pinned to the mission's branch (or its worktree, or the
  // project root's HEAD) rather than to wherever this process happens to sit,
  // so the review is the same from the main checkout, a worktree, or CI.
  const target = reviewTarget.resolveReviewTarget({
    missionId: args.mission,
    invokingRoot: INVOKING_ROOT,
    projectRoot: PROJECT_ROOT,
    warn,
  });
  const { mission_source, head_source, head_sha, head_ref } = target;
  const mission = missionContext(target.mission);

  const branch = target.head;

  // Review precedes merge. A mission that records a merge is not reviewable,
  // and its merge block never changes what is reviewed.
  if (target.merged_as) {
    warn(`mission ${args.mission}: already merged as ${target.merged_as}; review precedes merge`);
    process.exit(2);
  }

  // Does the mission require L8? Fail closed on a non-boolean value (M-0011
  // AC-6 semantics): only an absent, null or false flag is "not required".
  // The flag is the most restrictive of the mission copy that was found and
  // the project root's: a branch cannot drop codex.required from its own copy.
  const requiredFlag = target.required_flag;
  const missionRequiresL8 = requiredFlag !== undefined && requiredFlag !== null && requiredFlag !== false;

  // A required review's branch comes only from the main checkout's copy of
  // the mission (T1). When that copy declares no workspace, the head would
  // rest on the reviewed branch's own declaration: refuse.
  if (missionRequiresL8 && target.root_workspace_missing) {
    return refuse("workspace",
      `mission ${args.mission} requires L8 (codex.required) and the main checkout's copy of it declares no `
      + "workspace block, so the branch to review would be chosen by the branch under review. Declare "
      + "workspace.branch in the main checkout's copy of the mission, then run the review again");
  }

  // The base of a required review is the integration branch only (S2): the
  // reviewer config's diff_base is ignored, and --base is accepted only when
  // it names the same commit. Otherwise "the base" that the settings and the
  // contract are read from could itself be chosen by the branch.
  if (missionRequiresL8) {
    try {
      ({ base, base_source } = resolveRequiredReviewBase({
        flag: args.base, root: PROJECT_ROOT, cwd: PROJECT_ROOT,
      }));
    } catch (err) {
      if (err && err.code === "REQUIRED_BASE_MISMATCH") return refuse("base", err.message);
      if (err && err.code === "INTEGRATION_BRANCH_UNRESOLVED") return refuse("integration_branch", err.message);
      throw err;
    }
  }

  // A required review must not be shaped by the branch it reviews: with
  // --contract working-tree the branch's own template and schema would decide
  // what the reviewer is asked and what counts as a valid answer, and the
  // result would still count toward codex.required (M-0013 G1). Refused before
  // anything is resolved or spawned.
  if (args.contract === "working-tree" && missionRequiresL8) {
    return refuse("contract",
      `--contract working-tree is not allowed for mission ${args.mission}: it declares codex.required `
      + `(${JSON.stringify(requiredFlag)}), and a required review uses the contract from the base revision. `
      + `Drop the flag, or run the review without --mission`);
  }

  // Reviewer settings come from the base revision, not from the branch under
  // review (M-0012 H6) — and are validated before anything is spawned (H2).
  //
  // When base and branch have no merge-base (no such ref, unrelated
  // histories) there is no base revision to read. The working-tree settings
  // then serve the readiness gate only: the three-dot diff below needs the
  // same merge-base and fails, so no review ever runs on them. That keeps the
  // gate order of earlier releases — an unavailable reviewer is a skip
  // whatever state git is in.
  let resolved;
  let noMergeBase = null;
  try {
    resolved = resolveReviewerSettings({ base, branch, workingConfig: config });
  } catch (err) {
    if (err.code !== "NO_MERGE_BASE") {
      warn(err.message);
      process.exit(1);
    }
    noMergeBase = err;
    resolved = {
      settings: pickReviewerSettings(config),
      settings_source: "working-tree",
      base_sha: null,
    };
  }
  const { settings, settings_source, base_sha } = resolved;

  // A required review is not shaped by the branch it reviews (F1): the
  // reviewer settings AND the prompt and schema must be tracked at the base
  // revision. There is no working-tree fallback for it — a checkout's
  // untracked copies would decide who reviews, what is asked and what counts
  // as an answer, and the result would still open the completion gate.
  if (missionRequiresL8 && base_sha) {
    const missing = [];
    if (settings_source !== "base") missing.push(CONFIG_REL_PATH);
    for (const rel of [PROMPT_REL_PATH, SCHEMA_REL_PATH]) {
      if (readFileAtRevision(base_sha, rel) === null) missing.push(rel);
    }
    if (missing.length > 0) {
      return refuse("required_base",
        `mission ${args.mission} requires L8 (codex.required: ${JSON.stringify(requiredFlag)}), so its reviewer `
        + "settings, prompt and schema must come from the base revision — and "
        + `${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not tracked at the base `
        + `(${base_sha.slice(0, 12)}, from ${base}). Commit ${missing.length === 1 ? "it" : "them"} to the `
        + "integration branch first, then run the review again");
    }
  }

  const invalid = validateReviewerSettings(settings, settings_source);
  if (invalid) return refuse(invalid.field, invalid.message);

  const adapter = getProvider(settings.provider);

  // Readiness of the reviewer that will actually run: this provider, this
  // model. Fail-open: not ready → skip.
  const ready = adapter.checkReady({
    settings,
    cachePath: CAPABILITIES_PATH,
    checkScript: CHECK_SCRIPT,
  });
  if (!ready.ok) {
    return emit({ skipped: true, reason: ready.message }, 0);
  }

  // An explicit --mission that resolves to nothing is a caller error, not a
  // standalone review: continuing would diff HEAD and record no L8 entry
  // against the mission the caller named (M-0011 AC-4).
  if (args.mission && !mission.state) {
    warn(`mission ${args.mission} could not be resolved under .planning/missions/ — `
       + `refusing to review without the mission the caller named`);
    process.exit(2);
  }

  // `branch` is a branch name or a commit SHA from the resolver, never a
  // bare "HEAD" that depends on the cwd, so the single range form is correct
  // from main checkout, worktree, and CI alike.
  const diffRange = `${base}...${branch}`;

  let diff;
  try {
    diff = computeDiff(diffRange);
  } catch (err) {
    warn(err.message);
    process.exit(1);
  }
  if (noMergeBase) {
    // Unreachable in practice (the diff above needs the same merge-base), but
    // a review must never run on settings that were not resolved.
    warn(noMergeBase.message);
    process.exit(1);
  }

  if (!diff.text.trim()) {
    // An explicit --mission with an empty diff is a hard error, not a silent
    // skip, in every state except the terminal ones (done, canceled), whose
    // branch has legitimately been merged. The misconfiguration (stale
    // branch, wrong base, branch not reachable) needs to surface —
    // /apes-build was treating it as success and advancing missions with no
    // L8 record. Originally doing/ only; widened by M-0011 AC-4.
    if (args.mission && !TERMINAL_MISSION_STATES.includes(mission.state)) {
      warn(`mission ${args.mission} is in ${mission.state}/ but the diff vs ${base} is empty — `
         + `check the mission's branch is reachable and up to date`);
      process.exit(2);
    }
    return emit({ skipped: true, reason: "no changes" }, 0);
  }

  // The review contract: base revision per file when tracked there, else the
  // working tree; --contract working-tree forces the working tree (M-0013 C2).
  let contract;
  try {
    contract = loadReviewContract({ mode: args.contract, baseSha: base_sha });
  } catch (err) {
    warn(err.message);
    process.exit(1);
  }
  const { template, schemaText, schema, contract_source } = contract;

  const prompt = adapter.preparePrompt(
    buildPrompt(template, {
      mission_context: mission.context,
      acceptance_criteria: mission.acceptance,
      diff_stats: diff.stats,
      diff: diff.text,
    }),
    schemaText
  );

  // A mission that requires L8 must not be reviewed at a weaker effort than
  // configured.
  const forbidDowngrade = missionRequiresL8;

  // An adapter that passes the schema by path (codex --output-schema) needs a
  // file. A base-revision schema exists only in git, so it is written to a
  // temporary copy for the duration of the call; a working-tree schema is
  // handed over in place, as before. The copy goes into a private directory
  // from mkdtemp (unpredictable name, created exclusively) rather than a
  // guessable file name in the shared temp directory, so nothing else can
  // pre-create or swap the schema the reviewer and validator are bound to.
  let schemaPath = SCHEMA_PATH;
  let tempSchemaDir = null;
  if (contract.schemaFromBase) {
    try {
      tempSchemaDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-review-schema-"));
      schemaPath = path.join(tempSchemaDir, "schema.json");
      fs.writeFileSync(schemaPath, schemaText, { flag: "wx", mode: 0o600 });
    } catch (err) {
      warn(`could not write the base schema to a temporary file: ${err.message}`);
      if (tempSchemaDir) {
        try { fs.rmSync(tempSchemaDir, { recursive: true, force: true }); } catch (_) { /* best-effort */ }
      }
      process.exit(1);
    }
  }

  let review;
  try {
    review = invokeReviewer({ adapter, settings, prompt, schema, schemaPath, forbidDowngrade });
  } finally {
    if (tempSchemaDir) {
      try { fs.rmSync(tempSchemaDir, { recursive: true, force: true }); } catch (_) { /* best-effort */ }
    }
  }
  if (!review.ok) {
    if (review.refused) return refuse(review.refused, review.message);
    return failReview(review.kind, review.message);
  }

  review.data.findings = filterFindings(review.data.findings, settings.skip_paths || []);
  // Provenance: what actually ran, not what was asked for (M-0012 H5, A6).
  // Verdicts are only comparable between records that agree on these.
  Object.assign(review.data, {
    provider: adapter.name,
    model: settings.model,
    effort_used: review.effort_used,
    settings_source,
    contract_source,
    base_source,
    base_sha,
    mission_source,
    head_source,
    head_sha,
    head_ref,
    prompt_chars: prompt.length,
    findings_by_severity: reviewFindings.countBySeverity(review.data.findings),
  });

  const outPath = args.out ? path.resolve(PROJECT_ROOT, args.out) : defaultOutPath(args.mission);
  try {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(review.data, null, 2));
  } catch (err) {
    warn(`could not write review output to ${outPath}: ${err.message}`);
    process.exit(1);
  }

  // Best-effort post-review side effects (verification log + codex block).
  // The audit trail at outPath is already on disk; a failure here MUST NOT
  // change that or the exit code.
  recordCodexReview({
    missionId: args.mission,
    mission: target.mission,
    review: review.data,
    outputPath: outPath,
  });

  emit({ ...review.data, output_path: outPath }, 0);
}

// Exposed for tests. Production CLI invocation lives behind require.main.
module.exports = {
  recordCodexReview,
  countUnresolvedFindings,
  buildPrompt,
  classifyReviewerFailure,
  isReasoningEffortRejection,
  findShellUnsafeArg,
  validateReviewerSettings,
  validateReview,
  VERDICT_TO_LAST_VERDICT,
  DEFAULT_CONFIG,
};

if (require.main === module) {
  try {
    main();
  } catch (err) {
    warn(`fatal: ${err && err.message ? err.message : String(err)}`);
    process.exit(1);
  }
}
