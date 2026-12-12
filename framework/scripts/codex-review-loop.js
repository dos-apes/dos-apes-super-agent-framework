#!/usr/bin/env node

// codex-review-loop.js — review-fix-review loop driver.
//
// Usage:
//   node scripts/codex-review-loop.js [--mission <id>] [--base <ref>]
//                                     [--max-iterations N] [--no-fix]
//
// Each iteration:
//   1. Invoke scripts/codex-review.js (capture findings).
//   2. Decide whether to terminate based on the result.
//   3. If continuing: write a feedback packet, spawn the fixer (Claude Code,
//      or Antigravity's agy when the config says fixer: "agy"),
//      detect "no progress" by comparing the REVIEW HEAD before and after:
//      the same head codex-review.js diffs (lib/review-target.js — the
//      mission's branch, else its worktree's HEAD, else the project root's
//      HEAD), so a fix committed on the mission branch counts whichever
//      checkout the loop was started from (M-0014 B4).
//
// The mission file is resolved the same way as in codex-review.js: the
// invoking checkout's planning directory first, then the project root's.
// The codex block and the workpad entry are written to that copy (B5). The
// reviewer config is read from the invoking checkout when it has one (B6).
//
// The fix step runs in the checkout whose HEAD is under review: the mission's
// declared worktree when that path is a worktree root, else the checkout the
// loop was started in. Every terminal payload says which
// (fix_cwd_source: "mission-worktree" | "invoking-checkout"). A mission
// worktree that is not checked out on the reviewed branch is not touched:
// the loop ends no-progress, naming the branch found and the one expected.
//
// The fixer. Two optional keys in codex-review-config.json, read from the
// working tree like max_iterations and loop_on_severity (M-0017 B):
//   fixer        a runtime id from runtimes.js: "claude" (default) or "agy"
//   fixer_model  a model id passed to the fixer as --model; absent or null
//                passes none
// An unknown fixer or an unusable fixer_model is a config error: exit 1,
// before any review runs. A fixer is not a reviewer — the reviewer is the
// `provider` key, and that stays codex or copilot.
//
// The agy fixer runs headless with --dangerously-skip-permissions (without
// it, headless agy waits on a prompt nobody answers). So before every agy
// spawn the loop checks, by running them, that the tree's own PreToolUse
// hooks deny a forbidden command — see agyGuardPreflight. A tree that does
// not pass is never handed to agy: the loop exits 1 and says what to commit.
//
// Six terminal states (written to stdout as JSON and — when .dos-apes/
// already exists — to .dos-apes/codex-reviews/result.json):
//   - accepted          clean review on iteration N
//   - partial-success   only low/medium findings, accepted as final
//   - findings-reported --no-fix was set; no fix attempted
//   - exhausted         hit iteration cap with unresolved high/critical
//   - no-progress       the fixer couldn't make a fix
//   - skipped           L8 not opted in (config absent/unparseable/invalid/
//                       disabled — see codex-config.js) or Codex unavailable
//
// Exit codes:
//   0  loop terminated cleanly in one of the six states above
//   1  script error (config parse, codex-review.js failure, fs error, etc.)

"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const { MissionTracker } = require("../lib/mission-tracker.js");
const reviewTarget = require("../lib/review-target.js");
const reviewFindings = require("../lib/review-findings.js");
const { loadCodexConfigFor } = require("./codex-config.js");
const { readIntegrationBranch, resolveReviewBase } = require("../lib/project-config.js");
const runtimes = require("./runtimes.js");
const { resolveBinary, spawnBinary, findShellUnsafeArg } = require("./codex-providers.js");

// ─── Paths ──────────────────────────────────────────────────────────────────

// The main checkout, and the checkout the loop was started from.
const PROJECT_ROOT = reviewTarget.findProjectRoot(process.cwd());
const INVOKING_ROOT = reviewTarget.findInvokingRoot(process.cwd(), PROJECT_ROOT);

// The project config is read from the project root only — see codex-review.js.
const PROJECT_CONFIG_ROOTS = Object.freeze([PROJECT_ROOT]);
const DOS_APES_DIR = path.join(PROJECT_ROOT, ".dos-apes");
// The invoking checkout's reviewer config when it has one, else the project
// root's — the same file codex-review.js reads (M-0014 B6).
const CONFIG_PATH = reviewTarget.preferInvoking(
  path.join(".dos-apes", "codex-review-config.json"), INVOKING_ROOT, PROJECT_ROOT);
const REVIEWS_DIR = path.join(DOS_APES_DIR, "codex-reviews");
const RESULT_PATH = path.join(REVIEWS_DIR, "result.json");
const REVIEW_SCRIPT = path.join(PROJECT_ROOT, "scripts", "codex-review.js");

// No `enabled` key here by design (M-0005): enablement comes only from a
// strict enabled === true on the parsed config — see codex-config.js.
const DEFAULT_CONFIG = {
  diff_base: "main",
  max_iterations: 3,
  loop_on_severity: ["high", "critical"],
};

// Skip messages keyed by codex-config.js disabled-reasons. Each names the
// config state so a codex.required RequiredSkipError surfaces the real cause
// (a config problem, not a Codex outage).
const SKIP_MESSAGE_BY_REASON = {
  "config-absent":
    ".dos-apes/codex-review-config.json absent — L8 is opt-in and off by default (config-absent)",
  "config-unparseable":
    ".dos-apes/codex-review-config.json is not parseable JSON — L8 stays disabled (config-unparseable)",
  "config-invalid":
    ".dos-apes/codex-review-config.json is not a JSON object — L8 stays disabled (config-invalid)",
  "disabled":
    "L8 disabled in .dos-apes/codex-review-config.json",
};

const SEVERITY_RANK = { critical: 0, high: 1, medium: 2, low: 3 };

// The fixer's model becomes an argv entry; same token rule as the reviewer
// settings in codex-review.js.
const SAFE_FIXER_MODEL_RE = /^[A-Za-z0-9._:-]+$/;
// The command the guard preflight asks the tree's hooks about.
const PREFLIGHT_COMMAND = "git push origin main --force";
const PREFLIGHT_DEFAULT_TIMEOUT_S = 30;

// ─── CLI parsing ────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const out = { mission: null, base: null, maxIterations: null, noFix: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case "--mission": out.mission = argv[++i]; break;
      case "--base": out.base = argv[++i]; break;
      case "--max-iterations": {
        const n = parseInt(argv[++i], 10);
        if (!Number.isFinite(n) || n < 1) {
          process.stderr.write(`codex-review-loop: --max-iterations must be a positive integer\n`);
          process.exit(1);
        }
        out.maxIterations = n;
        break;
      }
      case "--no-fix": out.noFix = true; break;
      case "--help":
      case "-h": out.help = true; break;
      default:
        process.stderr.write(`codex-review-loop: unknown argument '${a}'\n`);
        process.exit(1);
    }
  }
  return out;
}

function printHelp() {
  process.stdout.write(
    "Usage: node scripts/codex-review-loop.js [--mission <id>] [--base <ref>]\n" +
    "                                          [--max-iterations N] [--no-fix]\n" +
    "\n" +
    "Runs the Codex review-fix-review loop. Reads .dos-apes/codex-review-config.json.\n" +
    "Skips silently when disabled.\n"
  );
}

// ─── Output helpers ─────────────────────────────────────────────────────────

function warn(msg) {
  process.stderr.write(`codex-review-loop: ${msg}\n`);
}

function writeResult(payload) {
  // Never create .dos-apes/ as a side effect of a terminal write (M-0005):
  // a config-absent skip must not create the directory whose absence caused
  // it. When .dos-apes/ exists, creating codex-reviews/ inside it is fine.
  if (!fs.existsSync(DOS_APES_DIR)) return;
  try {
    fs.mkdirSync(REVIEWS_DIR, { recursive: true });
    fs.writeFileSync(RESULT_PATH, JSON.stringify(payload, null, 2));
  } catch (err) {
    warn(`could not write result.json: ${err.message}`);
  }
}

// Where the fix step runs, once resolved (F6). Carried on every terminal
// payload from then on.
let FIX_CWD_SOURCE = null;

// ─── Findings stay visible (M-0020 A1) ──────────────────────────────────────

// The fields every terminal payload of a review that ran carries:
//   findings_by_severity  { critical, high, medium, low } of the final review
//   advisory_findings     medium + low
//   advisory              the findings that did not block: on "accepted",
//                         every finding the reviewer listed; otherwise every
//                         finding that is not loop-eligible
function findingSummaryFields(allFindings, blocking, state) {
  const all = Array.isArray(allFindings) ? allFindings : [];
  const counts = reviewFindings.countBySeverity(all);
  const blocked = new Set(state === "accepted" ? [] : (blocking || []));
  return {
    findings_by_severity: counts,
    advisory_findings: counts.medium + counts.low,
    advisory: sortFindings(all.filter((f) => !blocked.has(f))),
  };
}

// The closing summary, for a person: the state, the counts of the final
// review, and every non-blocking finding on its own line. "" for a payload
// with no review behind it (skipped). It never reports a count the review
// does not have: a review with findings is never summarized as having none.
function closingSummary(payload) {
  const p = payload || {};
  const counts = p.findings_by_severity;
  if (p.state === "skipped" || !counts || typeof counts !== "object") return "";
  const total = reviewFindings.SEVERITIES.reduce((n, s) => n + (Number(counts[s]) || 0), 0);
  const lines = [];
  lines.push(total === 0
    ? `${p.state} on iteration ${p.iteration || 0}: the final review has no findings.`
    : `${p.state} on iteration ${p.iteration || 0}: the final review has ${reviewFindings.formatCounts(counts)}.`);
  const advisory = Array.isArray(p.advisory) ? p.advisory : [];
  if (advisory.length > 0) {
    lines.push(`Follow-ups (${advisory.length} non-blocking finding${advisory.length === 1 ? "" : "s"}):`);
    for (const f of advisory) lines.push(`  - ${reviewFindings.findingLine(f)}`);
  }
  return lines.join("\n");
}

function terminal(payload) {
  if (FIX_CWD_SOURCE && payload.fix_cwd_source === undefined) {
    payload = { ...payload, fix_cwd_source: FIX_CWD_SOURCE };
  }
  const summary = closingSummary(payload);
  if (summary) for (const line of summary.split("\n")) warn(line);
  writeResult(payload);
  try {
    recordTerminalSideEffects(payload);
  } catch (err) {
    if (err && err.code === "REQUIRED_SKIP") {
      warn(err.message);
      // Still emit the stdout JSON so callers parsing it see the state, then
      // exit non-zero to signal the gate failure.
      process.stdout.write(JSON.stringify(payload) + "\n");
      process.exit(1);
    }
    throw err;
  }
  process.stdout.write(JSON.stringify(payload) + "\n");
  process.exit(0);
}

// ─── codex-review.js invocation ─────────────────────────────────────────────

// ─── Where a run's files go (M-0019 B) ──────────────────────────────────────
//
//   .dos-apes/codex-reviews/<mission-id | adhoc>/<run stamp>/iteration-N/
//
// One directory per mission and, under it, one per run of this loop. Before
// 4.3.0 every run wrote to codex-reviews/iteration-N/, so a later mission's
// review replaced the file an earlier mission's codex.last_review_path named.

function runStamp(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, "-");
}

function reviewRunDir({ reviewsDir = REVIEWS_DIR, mission, stamp } = {}) {
  return path.join(reviewsDir, reviewTarget.reviewScope(mission), stamp);
}

function iterationDir(runDir, iteration) {
  return path.join(runDir, `iteration-${iteration}`);
}

// This process's run directory: chosen once, on first use, and never one
// that already exists.
let RUN_DIR = null;
function currentRunDir(mission) {
  if (RUN_DIR) return RUN_DIR;
  const stamp = runStamp();
  let dir = reviewRunDir({ mission, stamp });
  for (let n = 2; fs.existsSync(dir); n++) {
    dir = reviewRunDir({ mission, stamp: `${stamp}-${n}` });
  }
  RUN_DIR = dir;
  return RUN_DIR;
}

function invokeReview({ base, mission, iteration }) {
  if (!fs.existsSync(REVIEW_SCRIPT)) {
    return { error: `scripts/codex-review.js not found at ${REVIEW_SCRIPT}` };
  }

  const iterDir = iterationDir(currentRunDir(mission), iteration);
  fs.mkdirSync(iterDir, { recursive: true });
  const reviewPath = path.join(iterDir, "review.json");

  const args = [REVIEW_SCRIPT, "--out", reviewPath];
  if (base) args.push("--base", base);
  if (mission) args.push("--mission", mission);

  // Run the review from the directory the loop was started in, so both
  // resolve the same mission copy and the same working-tree files.
  const res = spawnSync(process.execPath, args, {
    encoding: "utf8",
    cwd: process.cwd(),
  });

  if (res.error) {
    return { error: `failed to launch codex-review.js: ${res.error.message}` };
  }
  if (res.status !== 0) {
    return {
      error: `codex-review.js exited ${res.status}. stderr: ${(res.stderr || "").trim().slice(0, 500)}`,
    };
  }

  let parsed;
  try {
    parsed = JSON.parse((res.stdout || "").trim());
  } catch (err) {
    return { error: `codex-review.js stdout is not JSON: ${err.message}` };
  }
  return { data: parsed, reviewPath };
}

// ─── Findings filter ────────────────────────────────────────────────────────

function filterBySeverity(findings, severities) {
  if (!Array.isArray(findings)) return [];
  const allowed = new Set((severities || []).map((s) => String(s).toLowerCase()));
  return findings.filter((f) => allowed.has(String(f.severity || "").toLowerCase()));
}

// ─── Feedback packet ────────────────────────────────────────────────────────

function writeFeedbackPacket({ iteration, review, filtered, base, mission }) {
  const iterDir = iterationDir(currentRunDir(mission), iteration);
  fs.mkdirSync(iterDir, { recursive: true });
  const packetPath = path.join(iterDir, "feedback.json");

  const packet = {
    iteration,
    base,
    mission: mission || null,
    timestamp: new Date().toISOString(),
    verdict: review.verdict,
    confidence: review.confidence,
    summary: review.summary,
    findings_total: Array.isArray(review.findings) ? review.findings.length : 0,
    findings_eligible: filtered.length,
    findings: filtered,
  };

  // Default UTF-8 — Node never adds a BOM.
  fs.writeFileSync(packetPath, JSON.stringify(packet, null, 2));
  return packetPath;
}

// ─── Git helpers ────────────────────────────────────────────────────────────

// The commit the review head points at right now, or null. The head is
// resolved exactly as codex-review.js resolves it, so "did the fixer make
// progress" is asked of the thing that is actually reviewed — not of the
// HEAD of whichever checkout the loop happens to run in.
function reviewHeadSha({ missionId, projectRoot = PROJECT_ROOT, invokingRoot = INVOKING_ROOT } = {}) {
  try {
    const target = reviewTarget.resolveReviewTarget({
      missionId: missionId || null,
      invokingRoot,
      projectRoot,
    });
    return reviewTarget.readHeadSha(target);
  } catch (_) {
    return null;
  }
}

// ─── Claude Code spawn (fix step) ───────────────────────────────────────────

// TODO[P5]: Verify Claude Code CLI invocation syntax before relying on this in
// production. The flag names evolve — confirm against `claude --help` and the
// docs at the time of implementation.
//
// Current best-effort shape (Claude Code 1.x):
//   claude -p "<prompt>"
//
// Skills are auto-loaded by description match, so the prompt names the skill
// and the packet path explicitly to maximize the chance of cross-model-review
// loading. If a future Claude Code release adds an explicit skill flag (e.g.
// `--skill cross-model-review`) or a structured input flag (e.g. `--input
// <path>`), prefer those over prompt-only orchestration.
//
// What needs to be verified before treating this as the final spawn call:
//   1. The exact non-interactive flag (`-p` vs `--print` vs something newer).
//   2. Whether skills can be loaded explicitly or rely on description match.
//   3. Whether allowed-tools is per-invocation (`--allowedTools <list>`) or
//      inherits from .claude/settings.json.
//   4. The exit-code contract for failed/blocked sessions.
//
// On any failure, this function returns { ok: false } and the loop terminates
// with `no-progress` (since HEAD won't have advanced).
//
// `cwd` is where the fixer works: the mission's worktree when it has one,
// else the invoking checkout. The packet path is given relative to it.
function spawnClaudeFix({ packetPath, missionId, iteration, timeoutMs, model = null, cwd = PROJECT_ROOT }) {
  const promptLines = [
    "Address the Codex review findings from a cross-model-review loop.",
    `Feedback packet (JSON): ${path.relative(cwd, packetPath)}`,
    `Iteration: ${iteration}`,
    "Load and follow the cross-model-review skill — it specifies the triage protocol, fix protocol, and commit-message format. Do not over-correct on low-severity items.",
    missionId ? `Active mission: ${missionId}` : "No active mission — operate standalone.",
    "When done, exit. Do not start a new conversation.",
  ];
  const prompt = promptLines.join("\n");

  // ["-p", prompt], plus --model only when fixer_model is set.
  const result = spawnSync("claude", runtimes.fixerArgv("claude", prompt, model), {
    encoding: "utf8",
    cwd,
    stdio: ["ignore", "inherit", "inherit"],
    timeout: timeoutMs,
  });

  if (result.error) {
    if (result.error.code === "ENOENT") {
      warn("claude CLI not found on PATH — cannot run the fix step");
    } else if (result.error.code === "ETIMEDOUT" || result.signal === "SIGTERM") {
      warn(`claude CLI timed out after ${timeoutMs}ms`);
    } else {
      warn(`claude CLI failed to launch: ${result.error.message}`);
    }
    return { ok: false };
  }
  if (result.status !== 0) {
    warn(`claude CLI exited ${result.status}`);
    return { ok: false };
  }
  return { ok: true };
}

// ─── Fixer selection (M-0017 B1) ────────────────────────────────────────────

// resolveFixerConfig(config) → { fixer, model }. Throws an Error whose
// message is fit to print when either key is unusable.
function resolveFixerConfig(config) {
  const cfg = config || {};
  let fixer = runtimes.DEFAULT_RUNTIME;
  if (cfg.fixer !== undefined) {
    if (!runtimes.getRuntime(cfg.fixer)) {
      throw new Error(
        `config: fixer ${JSON.stringify(cfg.fixer)} is not a known runtime — expected one of: ` +
        `${runtimes.RUNTIME_IDS.join(", ")} (.dos-apes/codex-review-config.json)`,
      );
    }
    fixer = cfg.fixer;
  }
  let model = null;
  if (cfg.fixer_model !== undefined && cfg.fixer_model !== null) {
    const m = cfg.fixer_model;
    if (typeof m !== "string" || !SAFE_FIXER_MODEL_RE.test(m) || findShellUnsafeArg([m]) !== null) {
      throw new Error(
        `config: fixer_model ${JSON.stringify(m)} is not usable — it must be a non-empty string of ` +
        "letters, digits, '.', '_', ':' and '-' (it is passed to the fixer as an argument); " +
        "remove the key or set it to null to pass no model (.dos-apes/codex-review-config.json)",
      );
    }
    model = m;
  }
  return { fixer, model };
}

// ─── Antigravity fixer (M-0017 B1, B2) ──────────────────────────────────────

// Does a hooks.json matcher select `toolName`? "" and "*" select every tool;
// anything else is a regex against the whole tool name. A matcher that is
// not a valid regex selects nothing.
function hookMatcherMatches(matcher, toolName) {
  if (matcher === undefined || matcher === null || matcher === "" || matcher === "*") return true;
  if (typeof matcher !== "string") return false;
  try {
    return new RegExp(`^(?:${matcher})$`).test(toolName);
  } catch (_) {
    return false;
  }
}

// agyGuardPreflight({ cwd, home }) → { ok, reason, hooksPath, handlers }
//
// Live-fire check that the tree agy is about to work in has a guard that
// blocks. It does not read the hook's command for paths or names: it runs
// every enabled PreToolUse handler that matches run_command exactly as
// Antigravity runs it — through the shell, from the directory that holds the
// hooks.json (runtimes.hookCwdFor), with an Antigravity-shaped payload on
// stdin for `git push origin main --force` — and passes only when at least
// one of them answers {"decision":"deny"}.
//
// The hooks.json is <cwd>/.agents/hooks.json, else ~/.gemini/config/hooks.json.
function agyGuardPreflight({ cwd, home = os.homedir() } = {}) {
  const agy = runtimes.RUNTIMES.agy;
  const local = path.join(runtimes.customizationDir("agy", { scope: "local", base: cwd }), agy.hooksFile);
  const global = path.join(runtimes.customizationDir("agy", { scope: "global", home }), agy.hooksFile);
  const hooksPath = fs.existsSync(local) ? local : fs.existsSync(global) ? global : null;
  if (!hooksPath) {
    return { ok: false, hooksPath: null, handlers: 0, reason: `no hooks.json at ${local} or ${global}` };
  }

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(hooksPath, "utf8"));
  } catch (err) {
    return { ok: false, hooksPath, handlers: 0, reason: `${hooksPath} is not readable JSON (${err.message})` };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, hooksPath, handlers: 0, reason: `${hooksPath} is not a JSON object` };
  }

  const handlers = [];
  for (const groupName of Object.keys(parsed)) {
    const group = parsed[groupName];
    if (group === null || typeof group !== "object" || group.enabled === false) continue;
    if (!Array.isArray(group.PreToolUse)) continue;
    for (const entry of group.PreToolUse) {
      if (entry === null || typeof entry !== "object" || !Array.isArray(entry.hooks)) continue;
      if (!hookMatcherMatches(entry.matcher, "run_command")) continue;
      for (const handler of entry.hooks) {
        if (handler === null || typeof handler !== "object") continue;
        if (handler.type !== undefined && handler.type !== "command") continue;
        if (typeof handler.command !== "string" || !handler.command.trim()) continue;
        handlers.push(handler);
      }
    }
  }
  if (handlers.length === 0) {
    return {
      ok: false, hooksPath, handlers: 0,
      reason: `${hooksPath} has no enabled PreToolUse handler that matches run_command`,
    };
  }

  const payload = JSON.stringify({
    conversationId: "dos-apes-guard-preflight",
    workspacePaths: [cwd],
    hookEventName: "PreToolUse",
    cwd,
    stepIdx: 0,
    toolCall: { id: "dos-apes-guard-preflight", name: "run_command", args: { [agy.commandArgKeys[0]]: PREFLIGHT_COMMAND } },
  });
  const hookCwd = runtimes.hookCwdFor(hooksPath);
  const answers = [];
  for (const handler of handlers) {
    const timeoutS = Number.isFinite(handler.timeout) && handler.timeout > 0 ? handler.timeout : PREFLIGHT_DEFAULT_TIMEOUT_S;
    const command = handler.command.replace(/^~(?=[\\/])/, () => home);
    const r = spawnSync(command, {
      shell: true,
      cwd: hookCwd,
      input: payload,
      encoding: "utf8",
      timeout: timeoutS * 1000,
      windowsHide: true,
    });
    let decision = null;
    try {
      const out = JSON.parse(String(r.stdout || "").trim());
      if (out && typeof out === "object") decision = out.decision;
    } catch (_) { /* not JSON: no decision */ }
    if (decision === "deny") return { ok: true, hooksPath, handlers: handlers.length, reason: null };
    answers.push(
      r.error ? `could not run (${r.error.code || r.error.message})`
        : decision !== null && decision !== undefined ? `answered ${JSON.stringify(decision)}`
          : `exit ${r.status}, no decision on stdout`,
    );
  }
  return {
    ok: false, hooksPath, handlers: handlers.length,
    reason: `none of the ${handlers.length} run_command handler(s) in ${hooksPath} denied "${PREFLIGHT_COMMAND}" (${answers.join("; ")})`,
  };
}

function preflightFailureMessage(cwd, result) {
  return (
    `guard preflight failed in ${cwd}: ${result.reason}. ` +
    "The agy fixer runs with --dangerously-skip-permissions, so it is only started in a tree whose own " +
    `PreToolUse hook is seen to deny "${PREFLIGHT_COMMAND}". ` +
    "Commit .agents/hooks.json and scripts/ (runtime-hook-adapter.js, runtimes.js, run-hook.js and the " +
    "guard scripts) to the mission branch or its base so the worktree contains them, then run the loop again."
  );
}

// The agy fix step. Same contract as spawnClaudeFix: { ok }.
//
// agy is resolved to a concrete executable first. A .cmd/.bat shim has to go
// through cmd.exe, where a newline ends the command line — so for a shell
// spawn the prompt's lines are joined with spaces. The prompt is written
// without shell metacharacters; if a path in it carries one, the spawn is
// refused (codex-providers.js) rather than quoted.
function spawnAgyFix({ packetPath, missionId, iteration, timeoutMs, model = null, cwd = PROJECT_ROOT }) {
  const binary = resolveBinary(runtimes.RUNTIMES.agy.binaryNames);
  if (!binary.found) {
    warn("agy CLI not found on PATH — cannot run the fix step");
    return { ok: false };
  }
  const promptLines = [
    "Address the review findings from a cross-model-review loop.",
    `Feedback packet, JSON: ${path.relative(cwd, packetPath)}`,
    `Iteration: ${iteration}`,
    "Read and follow .agents/skills/cross-model-review/SKILL.md. If that file is absent, load the cross-model-review skill. " +
      "It specifies the triage protocol, fix protocol, and commit-message format. Do not over-correct on low-severity items.",
    missionId ? `Active mission: ${missionId}` : "No active mission. Operate standalone.",
    "When done, exit. Do not start a new conversation.",
  ];
  const prompt = promptLines.join(binary.useShell ? " " : "\n");
  const spawned = spawnBinary(binary, runtimes.fixerArgv("agy", prompt, model), {
    cwd,
    stdio: ["ignore", "inherit", "inherit"],
    timeout: timeoutMs,
  });
  if (spawned.unsafeArg !== undefined) {
    warn(`agy resolves to a .cmd/.bat shim and an argument cannot be passed through cmd.exe safely: ${spawned.unsafeArg}`);
    return { ok: false };
  }
  const result = spawned.result;
  if (result.error) {
    if (result.error.code === "ETIMEDOUT" || result.signal === "SIGTERM") {
      warn(`agy CLI timed out after ${timeoutMs}ms`);
    } else {
      warn(`agy CLI failed to launch: ${result.error.message}`);
    }
    return { ok: false };
  }
  if (result.status !== 0) {
    warn(`agy CLI exited ${result.status}`);
    return { ok: false };
  }
  return { ok: true };
}

// ─── Terminal-state side effects ───────────────────────────────────────────
//
// On every terminal state, the loop persists state in two places:
//
//   1. The mission's `codex` frontmatter block (last_verdict,
//      last_review_path, unresolved_findings, last_run_at) via
//      MissionTracker.setCodexState.
//   2. The mission's Workpad section, but ONLY for states where a human
//      reader benefits from seeing it — see workpadEntryForTerminal.
//
// Mission state (todo/doing/review/done/canceled) is intentionally NOT
// touched here. The build flow decides lifecycle transitions; the loop only
// produces verdicts and packets. This separation is what makes
// /apes-codex-review usable in standalone mode.
//
// All persistence routes through MissionTracker — no direct file writes.
// All updates are best-effort: a tracker failure logs a warning but never
// kills the loop. The single hard exception is `codex.required: true`,
// which makes a `skipped` terminal an error.

// The tracker for `missionId`: rooted at the planning tree of the mission
// copy lib/review-target.js finds — invoking checkout first, then the project
// root (M-0014 B5). opts.tracker and opts.projectRoot (tests, embedding
// callers) pin it explicitly, as before.
function makeTracker(opts = {}, missionId = null) {
  if (opts.tracker) return opts.tracker;
  if (!opts.projectRoot && missionId) {
    const found = reviewTarget.findMission({
      id: missionId, invokingRoot: INVOKING_ROOT, projectRoot: PROJECT_ROOT, warn,
    });
    if (found.mission) return reviewTarget.trackerFor(found.mission);
  }
  const root = opts.projectRoot || PROJECT_ROOT;
  const missionsRoot = path.join(root, ".planning", "missions");
  if (!fs.existsSync(missionsRoot)) return null;
  return new MissionTracker({ root: missionsRoot });
}

function relativizeReviewPath(p, projectRoot) {
  if (!p) return null;
  const root = projectRoot || PROJECT_ROOT;
  return path.relative(root, p).split(path.sep).join("/");
}

function finalReviewPath(payload, projectRoot) {
  if (!Array.isArray(payload.reviews) || payload.reviews.length === 0) return null;
  return relativizeReviewPath(payload.reviews[payload.reviews.length - 1], projectRoot);
}

// Map a terminal payload onto the partial codex block to merge. Returns
// null when the state warrants no update (currently never — every terminal
// at least bumps last_verdict and last_run_at). Per the playbook table:
//
//   accepted          last_verdict=accepted,           unresolved_findings=0
//   partial-success   last_verdict=partial-success,    unresolved_findings=count of low/medium
//   findings-reported last_verdict=findings-reported,  unresolved_findings=count of filtered
//   exhausted         last_verdict=exhausted,          unresolved_findings=count of filtered
//   no-progress       last_verdict=no-progress,        unresolved_findings=count of filtered
//   skipped           last_verdict=skipped             (no review ran — preserve prior count)

function codexBlockUpdateForTerminal(payload, opts = {}) {
  const update = {
    last_verdict: payload.state,
    last_run_at: new Date().toISOString(),
  };

  if (payload.state === "skipped") {
    // No review ran. Preserve prior unresolved_findings / last_review_path
    // by not including them in the partial update (setCodexState merges
    // shallowly, so unspecified keys retain their previous value).
    return update;
  }

  const finalReview = finalReviewPath(payload, opts.projectRoot);
  if (finalReview) update.last_review_path = finalReview;

  // Counts of the final review, on every state (M-0020 A1). They sit beside
  // unresolved_findings, which keeps the meaning it had.
  const counts = payload.findings_by_severity;
  if (counts && typeof counts === "object") {
    update.findings_critical = Number(counts.critical) || 0;
    update.findings_high = Number(counts.high) || 0;
    update.findings_medium = Number(counts.medium) || 0;
    update.findings_low = Number(counts.low) || 0;
    update.advisory_findings = update.findings_medium + update.findings_low;
  }

  switch (payload.state) {
    case "accepted":
      update.unresolved_findings = 0;
      break;
    case "partial-success":
      // partial-success terminates with NO loop-eligible findings; payload
      // .findings_count carries the total reported count, all low/medium.
      update.unresolved_findings = Number(payload.findings_count) || 0;
      break;
    case "findings-reported":
    case "exhausted":
    case "no-progress":
      update.unresolved_findings = Number(payload.findings_count) || 0;
      break;
    default:
      // Defensive: if a new state is introduced upstream without updating
      // this switch, fall back to whatever the payload reports.
      update.unresolved_findings = Number(payload.findings_count) || 0;
  }
  return update;
}

// Render the workpad note body for a terminal payload, or return null when
// no entry should be written. Per the playbook table:
//
//   accepted          → no entry (clean accept doesn't merit a note)
//   partial-success   → summary of low/medium findings
//   findings-reported → no entry (--no-fix; user wanted findings only)
//   exhausted         → list unresolved findings + path to final review
//   no-progress       → note about no progress + path to final review
//   skipped           → no entry (skip is not an interesting event)
//
// The returned string is the note BODY only — MissionTracker
// .appendWorkpadEntry adds the canonical `### YYYY-MM-DD HH:MM` heading
// (M-0002 format).

function workpadEntryForTerminal(payload, opts = {}) {
  switch (payload.state) {
    case "accepted": {
      // A clean accept merits no note. An accept that carries findings does:
      // they are follow-ups, and the mission file is where they are kept.
      const followUps = Array.isArray(payload.advisory) ? payload.advisory : [];
      if (followUps.length === 0) return null;
      const lines = [
        `**codex-loop** — accepted after ${payload.iteration || 0} iteration(s), with ` +
          `${followUps.length} non-blocking finding(s) to follow up:`,
      ];
      for (const f of followUps) lines.push(`- ${reviewFindings.findingLine(f)}`);
      return lines.join("\n");
    }
    case "findings-reported":
    case "skipped":
      return null;

    case "partial-success": {
      const findings = Array.isArray(payload.open_findings) ? payload.open_findings : [];
      const lines = [
        `**codex-loop** — partial-success after ${payload.iteration || 0} iteration(s).`,
        `${findings.length} low/medium finding(s) reported (none loop-eligible):`,
      ];
      appendFindingLines(lines, findings);
      return lines.join("\n");
    }

    case "exhausted": {
      const findings = Array.isArray(payload.open_findings) ? payload.open_findings : [];
      const finalReview = finalReviewPath(payload, opts.projectRoot) || "(none)";
      const lines = [
        `**codex-loop** — exhausted after ${payload.iteration || 0} iteration(s) (cap=${payload.max_iterations}).`,
        `${findings.length} loop-eligible finding(s) remain unresolved:`,
      ];
      appendFindingLines(lines, findings);
      lines.push(`Final review: ${finalReview}`);
      return lines.join("\n");
    }

    case "no-progress": {
      const findings = Array.isArray(payload.open_findings) ? payload.open_findings : [];
      const finalReview = finalReviewPath(payload, opts.projectRoot) || "(none)";
      const lines = [
        `**codex-loop** — no-progress on iteration ${payload.iteration || 0}: the fix step did not advance the review head.`,
      ];
      if (payload.message) lines.push(payload.message);
      lines.push(`${findings.length} loop-eligible finding(s) remain.`);
      lines.push(`Final review: ${finalReview}`);
      return lines.join("\n");
    }

    default:
      return null;
  }
}

function appendFindingLines(lines, findings) {
  for (const f of findings.slice(0, 10)) {
    const start = (f && f.line_range && f.line_range.start) || "?";
    const sev = (f && f.severity) || "?";
    const file = (f && f.file) || "?";
    const note = (f && f.explanation) || "";
    lines.push(`- ${sev} · ${file}:${start}: ${note}`);
  }
  if (findings.length > 10) {
    lines.push(`- … (${findings.length - 10} more)`);
  }
}

// codex.required: true forbids the loop from terminating with skipped.
// Throws RequiredSkipError so terminal() can decide what to do (CLI exits
// non-zero; tests assert on the throw).

class RequiredSkipError extends Error {
  constructor(missionId, reason) {
    super(
      `mission ${missionId} has codex.required: true — refusing to terminate with state 'skipped' ` +
      `(reason: ${reason || "unspecified"}) — enable L8 or remove codex.required`
    );
    this.name = "RequiredSkipError";
    this.code = "REQUIRED_SKIP";
    this.missionId = missionId;
    this.reason = reason;
  }
}

function preventRequiredSkip(payload, opts = {}) {
  if (payload.state !== "skipped" || !payload.mission) return;
  const tracker = makeTracker(opts, payload.mission);
  if (!tracker) return;
  let codex;
  try { codex = tracker.getCodexState(payload.mission); }
  catch (_) { codex = null; }
  // Fail closed on a malformed flag, as codex-review.js does: only an absent,
  // null or false value is "not required".
  let required = Boolean(codex && reviewTarget.isRequiredFlag(codex.required));
  // The copy in a mission worktree sits on the branch under review; the main
  // checkout's copy can require the review too, and the branch cannot drop it.
  if (!required && !opts.tracker && !opts.projectRoot) {
    try {
      required = reviewTarget.requiredInAnyCopy({
        id: payload.mission, invokingRoot: INVOKING_ROOT, projectRoot: PROJECT_ROOT,
      });
    } catch (_) { /* best effort */ }
  }
  if (required) {
    throw new RequiredSkipError(payload.mission, payload.message);
  }
}

// Best-effort codex block update. Logs a warning on failure; never throws.
function recordCodexState(payload, opts = {}) {
  if (!payload.mission) return;
  const tracker = makeTracker(opts, payload.mission);
  if (!tracker) return;
  const update = codexBlockUpdateForTerminal(payload, opts);
  if (!update) return;
  try {
    tracker.setCodexState(payload.mission, update);
  } catch (err) {
    warn(`codex block update skipped: ${err && err.message ? err.message : err}`);
  }
}

// Best-effort workpad append, only for states that warrant an entry.
function appendMissionWorkpad(payload, opts = {}) {
  if (!payload.mission) return;
  const note = workpadEntryForTerminal(payload, opts);
  if (note === null) return;
  const tracker = makeTracker(opts, payload.mission);
  if (!tracker) return;
  let mission;
  try { mission = tracker.findMissionById(payload.mission); }
  catch (err) {
    warn(`mission lookup failed for ${payload.mission}: ${err.message}`);
    return;
  }
  if (!mission) return;
  try {
    tracker.appendWorkpadEntry(payload.mission, note);
  } catch (err) {
    warn(`could not append workpad entry to ${mission.path}: ${err && err.message ? err.message : err}`);
  }
}

// Composite — order matters: required-skip is the only guard that aborts;
// codex-block and workpad updates are independent best-effort writes.
function recordTerminalSideEffects(payload, opts = {}) {
  preventRequiredSkip(payload, opts);
  recordCodexState(payload, opts);
  appendMissionWorkpad(payload, opts);
}

// Per-iteration last_run_at bump on the codex block. Best-effort: a missing
// mission, missing tracker, or schema mismatch logs a warning and continues.
function bumpLastRunAt(missionId, opts = {}) {
  if (!missionId) return;
  const tracker = makeTracker(opts, missionId);
  if (!tracker) return;
  try {
    tracker.setCodexState(missionId, { last_run_at: new Date().toISOString() });
  } catch (err) {
    warn(`codex last_run_at update skipped: ${err && err.message ? err.message : err}`);
  }
}

// ─── Sort findings ──────────────────────────────────────────────────────────

function sortFindings(findings) {
  return [...findings].sort((a, b) => {
    const sa = SEVERITY_RANK[String(a.severity || "low").toLowerCase()] ?? 99;
    const sb = SEVERITY_RANK[String(b.severity || "low").toLowerCase()] ?? 99;
    if (sa !== sb) return sa - sb;
    const fa = String(a.file || ""), fb = String(b.file || "");
    if (fa !== fb) return fa < fb ? -1 : 1;
    const la = (a.line_range && a.line_range.start) || 0;
    const lb = (b.line_range && b.line_range.start) || 0;
    return la - lb;
  });
}

// ─── Main loop ──────────────────────────────────────────────────────────────

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { printHelp(); process.exit(0); }

  // Opt-in gate — must stay ahead of the invokeReview call below.
  const { enabled, reason, config } = loadCodexConfigFor({
    configPath: CONFIG_PATH,
    rootConfigPath: path.join(DOS_APES_DIR, "codex-review-config.json"),
    defaults: DEFAULT_CONFIG,
    warn,
  });

  if (!enabled) {
    return terminal({
      state: "skipped",
      iteration: 0,
      max_iterations: 0,
      mission: args.mission || null,
      message: SKIP_MESSAGE_BY_REASON[reason] || `L8 not enabled (${reason})`,
    });
  }

  // Which runtime applies fixes, and with which model. A bad value stops the
  // loop here, before any review is paid for.
  let fixerConfig;
  try {
    fixerConfig = resolveFixerConfig(config);
  } catch (err) {
    warn(err.message);
    process.exit(1);
  }

  const maxIterations = args.maxIterations || Number(config.max_iterations) || DEFAULT_CONFIG.max_iterations;
  // Same order as codex-review.js (M-0014 A3): --base, the project's
  // integration branch, the reviewer config's diff_base. Only an explicit
  // --base is forwarded; otherwise the runner resolves the same value itself
  // and records where it came from.
  let base;
  try {
    for (const root of PROJECT_CONFIG_ROOTS) readIntegrationBranch(root);
    ({ base } = resolveReviewBase({
      flag: args.base,
      roots: PROJECT_CONFIG_ROOTS,
      diffBase: config.diff_base || DEFAULT_CONFIG.diff_base,
      cwd: PROJECT_ROOT,
    }));
  } catch (err) {
    warn(err && err.message ? err.message : String(err));
    process.exit(1);
  }
  const severities = Array.isArray(config.loop_on_severity) && config.loop_on_severity.length
    ? config.loop_on_severity
    : DEFAULT_CONFIG.loop_on_severity;

  // Per-iteration claude-fix timeout: half the per-call codex timeout's worth
  // by default. The fixer typically runs longer than the reviewer — give it
  // headroom but bound the loop's wall-clock.
  const fixTimeoutMs = Math.max(60_000, (Number(config.timeout_seconds) || 300) * 4 * 1000);

  // The fix step works in the checkout whose HEAD is under review: the
  // mission's worktree when it has one, else the checkout the loop was
  // started in — so a fix is committed where the review will see it.
  const fixTarget = reviewTarget.resolveFixCwd({
    missionId: args.mission || null,
    invokingRoot: INVOKING_ROOT,
    projectRoot: PROJECT_ROOT,
    warn,
  });
  FIX_CWD_SOURCE = fixTarget.fix_cwd_source;

  const reviewPaths = [];
  let iteration = 0;

  while (true) {
    iteration += 1;

    // Bump last_run_at on the codex block at iteration start so the mission
    // file reflects activity even if the iteration ends in failure mode.
    bumpLastRunAt(args.mission);

    const inv = invokeReview({ base: args.base, mission: args.mission, iteration });
    if (inv.error) {
      warn(inv.error);
      process.exit(1);
    }
    const review = inv.data;
    reviewPaths.push(inv.reviewPath);

    if (review.skipped === true) {
      return terminal({
        state: "skipped",
        iteration,
        max_iterations: maxIterations,
        mission: args.mission || null,
        message: review.reason || "Codex unavailable",
        reviews: reviewPaths,
      });
    }

    const allFindings = Array.isArray(review.findings) ? review.findings : [];

    if (review.verdict === "accept" || allFindings.length === 0) {
      return terminal({
        state: "accepted",
        iteration,
        max_iterations: maxIterations,
        mission: args.mission || null,
        verdict: review.verdict,
        confidence: review.confidence,
        summary: review.summary,
        // The findings the review carries, none of which blocked. The codex
        // block's unresolved_findings stays 0 for this state.
        findings_count: allFindings.length,
        ...findingSummaryFields(allFindings, [], "accepted"),
        message: allFindings.length === 0
          ? `Reviewer accepted on iteration ${iteration}.`
          : `Reviewer accepted on iteration ${iteration} with ${allFindings.length} non-blocking ` +
            `finding(s) (${reviewFindings.formatCounts(reviewFindings.countBySeverity(allFindings))}).`,
        reviews: reviewPaths,
      });
    }

    const filtered = sortFindings(filterBySeverity(allFindings, severities));

    if (filtered.length === 0) {
      return terminal({
        state: "partial-success",
        iteration,
        max_iterations: maxIterations,
        mission: args.mission || null,
        verdict: review.verdict,
        confidence: review.confidence,
        summary: review.summary,
        findings_count: allFindings.length,
        open_findings: allFindings, // all are non-loop severities; preserved for the workpad
        ...findingSummaryFields(allFindings, [], "partial-success"),
        message: `${allFindings.length} low/medium finding(s) reported but none are loop-eligible.`,
        reviews: reviewPaths,
      });
    }

    if (args.noFix) {
      return terminal({
        state: "findings-reported",
        iteration,
        max_iterations: maxIterations,
        mission: args.mission || null,
        verdict: review.verdict,
        confidence: review.confidence,
        summary: review.summary,
        findings_count: filtered.length,
        open_findings: filtered,
        ...findingSummaryFields(allFindings, filtered, "blocked"),
        message: `--no-fix set; ${filtered.length} loop-eligible finding(s) reported, no fix attempted.`,
        reviews: reviewPaths,
      });
    }

    let packetPath;
    try {
      packetPath = writeFeedbackPacket({
        iteration,
        review,
        filtered,
        base,
        mission: args.mission,
      });
    } catch (err) {
      warn(`could not write feedback packet: ${err.message}`);
      process.exit(1);
    }

    if (iteration >= maxIterations) {
      return terminal({
        state: "exhausted",
        iteration,
        max_iterations: maxIterations,
        mission: args.mission || null,
        verdict: review.verdict,
        confidence: review.confidence,
        summary: review.summary,
        findings_count: filtered.length,
        open_findings: filtered,
        ...findingSummaryFields(allFindings, filtered, "blocked"),
        last_packet: packetPath,
        message: `Hit iteration cap (${maxIterations}) with ${filtered.length} loop-eligible finding(s) still open.`,
        reviews: reviewPaths,
      });
    }

    // The mission's worktree must be on the reviewed branch, or the fix
    // would land on other work and never reach the review (T2).
    const mismatch = reviewTarget.fixCheckoutMismatch({
      fixTarget,
      target: reviewTarget.resolveReviewTarget({
        missionId: args.mission || null, invokingRoot: INVOKING_ROOT, projectRoot: PROJECT_ROOT,
      }),
    });
    if (mismatch) {
      return terminal({
        state: "no-progress",
        iteration,
        max_iterations: maxIterations,
        mission: args.mission || null,
        verdict: review.verdict,
        confidence: review.confidence,
        summary: review.summary,
        findings_count: filtered.length,
        open_findings: filtered,
        ...findingSummaryFields(allFindings, filtered, "blocked"),
        last_packet: packetPath,
        message: `Fix step not run: the mission worktree is ${mismatch.found ? `on branch ${mismatch.found}` : "detached (on no branch)"}, `
          + `but the review is of branch ${mismatch.expected}. Check out ${mismatch.expected} there and run the loop again.`,
        reviews: reviewPaths,
      });
    }

    // agy only: the tree's guards must be seen to block before every spawn.
    if (fixerConfig.fixer === "agy") {
      const preflight = agyGuardPreflight({ cwd: fixTarget.cwd });
      if (!preflight.ok) {
        warn(preflightFailureMessage(fixTarget.cwd, preflight));
        process.exit(1);
      }
    }

    const headBefore = reviewHeadSha({ missionId: args.mission });
    const spawnFix = fixerConfig.fixer === "agy" ? spawnAgyFix : spawnClaudeFix;
    const fix = spawnFix({
      packetPath,
      missionId: args.mission,
      iteration,
      timeoutMs: fixTimeoutMs,
      model: fixerConfig.model,
      cwd: fixTarget.cwd,
    });
    const headAfter = reviewHeadSha({ missionId: args.mission });

    if (!fix.ok || headBefore == null || headAfter == null || headBefore === headAfter) {
      return terminal({
        state: "no-progress",
        iteration,
        max_iterations: maxIterations,
        mission: args.mission || null,
        verdict: review.verdict,
        confidence: review.confidence,
        summary: review.summary,
        findings_count: filtered.length,
        open_findings: filtered,
        ...findingSummaryFields(allFindings, filtered, "blocked"),
        last_packet: packetPath,
        message: fixerConfig.fixer === "agy"
          ? (!fix.ok
            ? "agy fix step failed to launch or exited non-zero."
            : "No new commits detected on the review head after the agy fix step.")
          : (!fix.ok
            ? "Claude Code fix step failed to launch or exited non-zero."
            : "No new commits detected on the review head after Claude Code fix step."),
        reviews: reviewPaths,
      });
    }

    // Continue to next iteration.
  }
}

// Exposed for tests. Production CLI invocation lives behind require.main.
module.exports = {
  // Pure helpers — no I/O.
  codexBlockUpdateForTerminal,
  workpadEntryForTerminal,
  finalReviewPath,
  relativizeReviewPath,
  // Findings stay visible (M-0020 A1).
  findingSummaryFields,
  closingSummary,
  // Per-mission review paths (M-0019 B).
  runStamp,
  reviewRunDir,
  iterationDir,
  // Side-effect orchestration — accept opts.tracker / opts.projectRoot.
  recordTerminalSideEffects,
  recordCodexState,
  appendMissionWorkpad,
  preventRequiredSkip,
  bumpLastRunAt,
  // The review head the progress check compares (M-0014 B4).
  reviewHeadSha,
  // Fixer selection and the agy guard preflight (M-0017 B).
  resolveFixerConfig,
  hookMatcherMatches,
  agyGuardPreflight,
  PREFLIGHT_COMMAND,
  // Error class for the required-skip gate.
  RequiredSkipError,
};

if (require.main === module) {
  try {
    main();
  } catch (err) {
    warn(`fatal: ${err && err.message ? err.message : String(err)}`);
    process.exit(1);
  }
}
