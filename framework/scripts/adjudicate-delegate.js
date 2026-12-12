#!/usr/bin/env node
//
// adjudicate-delegate.js — ask the configured delegate for one ruling on the
// findings a review left open (M-0020 B3).
//
//   node scripts/adjudicate-delegate.js <mission-id> --why "<one line>" [--dry-run]
//
// A script decides what a person must see; the delegate is asked only when
// every rule below lets it be. The delegate is a model run through the
// reviewer provider seam (scripts/codex-providers.js) in a read-only
// sandbox. It never edits the project and it never writes the mission
// record: this script does, and only for an "accept" that is within the
// delegate's authority.
//
// REFUSALS — exit 3, "needs the owner", no model is run, nothing is written:
//   - the policy at the merge-base (.dos-apes/review-policy.json) does not
//     have adjudication.mode "delegate";
//   - adjudication.delegate.authorized_by is empty;
//   - the latest review verdict is "exhausted", or no finished review is
//     recorded;
//   - the escalation check (scripts/escalation-check.js) says a person must
//     see the mission;
//   - this would be more than adjudication.delegate.max_rulings_per_mission.
//
// OTHERWISE it writes a packet to .planning/adjudication/<id>-<UTC stamp>.md
// (the mission, its acceptance criteria, every finding of the last L8 run,
// the diff summary, the blocking bar), runs the delegate on it and appends
// the ruling to the same file. --dry-run writes the packet only: no model,
// no ruling, and it does not count against the ruling budget.
//
// THE RULING is exactly one of:
//   accept          nothing blocks under the bar, judged on the proof already
//                   produced; the follow-ups are listed
//   fix             the named findings block; one fix round for those only
//   targeted-test   one named test decides it; the ruling names the test and
//                   what result closes the question
//   refer-to-owner  resolving it would change acceptance, what the user
//                   gets, or accepted risk
//
// THE DELEGATE MAY NOT change acceptance criteria or accepted risk, extend
// the review budget, rewrite a reviewer verdict, or accept a security or
// privacy finding as a follow-up.
//
// DISPUTES go to the owner — exit 3, the ruling in the file is marked
// "needs the owner", and nothing is recorded as the delegate's decision:
//   - the delegate rates a finding the reviewer rated high or critical as a
//     follow-up;
//   - the delegate rules that a finding the reviewer rated medium or low
//     blocks;
//   - a security or privacy finding is called a follow-up;
//   - the ruling leaves a finding without a disposition, or contradicts its
//     own dispositions, or accepts a review that is not partial-success.
// A disputed ruling still counts against the budget. The count is kept in
// the mission record (delegate_rulings) as well as in the ruling files.
//
// ON "accept" for a partial-success review this script writes the mission's
// delegated_adjudication record itself (MissionTracker
// .setDelegatedAdjudication). Nobody types it; mission-cli.js update refuses
// the field. Commit the ruling file with the mission: the done gate and the
// evidence packet both read it.
//
// stdout: one JSON object. Exit codes:
//   0  a ruling was written (accept | fix | targeted-test), or --dry-run
//   1  usage error, or the delegate could not be run or answered with
//      something that is not a ruling (nothing recorded, budget not spent)
//   2  mission not found
//   3  needs the owner (a refusal, a dispute, or a refer-to-owner ruling)
//

"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const reviewTarget = require("../lib/review-target.js");
const reviewPolicy = require("../lib/review-policy.js");
const reviewFindings = require("../lib/review-findings.js");
const { ADJUDICABLE_VERDICT } = require("../lib/mission-schema.js");
const { getProvider, PROVIDER_NAMES, resolveBinary, spawnBinary } = require("./codex-providers.js");

const PREFIX = "adjudicate-delegate:";
const MISSION_ID_REGEX = /^M-\d{4}$/;
const ADJUDICATION_DIR = ".planning/adjudication";
const RULINGS = Object.freeze(["accept", "fix", "targeted-test", "refer-to-owner"]);
const DISPOSITIONS = Object.freeze(["blocks", "follow-up"]);
const BLOCKING_SEVERITIES = Object.freeze(["critical", "high"]);
const NEVER_FOLLOW_UP_CATEGORIES = Object.freeze(["security", "privacy"]);
const NOT_RULABLE_VERDICTS = Object.freeze(["none", "skipped", "accepted"]);
const DEFAULT_MODEL = "gpt-6.1-sol";
const DEFAULT_TIMEOUT_SECONDS = 300;
const MAX_BUFFER = 64 * 1024 * 1024;
const RULING_HEADING = "## Ruling";

// What the delegate must return. Every key is required and no other key is
// allowed, which is what a provider that enforces the schema needs.
const RULING_SCHEMA = Object.freeze({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  additionalProperties: false,
  required: ["ruling", "rationale", "findings", "targeted_test", "accepted_obligations"],
  properties: {
    ruling: { type: "string", enum: RULINGS },
    rationale: { type: "string" },
    findings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["number", "disposition", "reason"],
        properties: {
          number: { type: "integer", minimum: 1 },
          disposition: { type: "string", enum: DISPOSITIONS },
          reason: { type: "string" },
        },
      },
    },
    targeted_test: {
      type: ["object", "null"],
      additionalProperties: false,
      required: ["name", "closing_result"],
      properties: { name: { type: "string" }, closing_result: { type: "string" } },
    },
    accepted_obligations: { type: "array", items: { type: "string" } },
  },
});

// ─── Output ─────────────────────────────────────────────────────────────────

function emit(payload, code) {
  process.stdout.write(JSON.stringify(payload) + "\n");
  process.exit(code);
}

function fail(message, code = 1) {
  process.stderr.write(`${PREFIX} ${message}\n`);
  process.exit(code);
}

function usage(message) {
  if (message) process.stderr.write(`${PREFIX} ${message}\n`);
  process.stderr.write('usage: node scripts/adjudicate-delegate.js <mission-id> --why "<one line>" [--dry-run]\n');
  process.exit(1);
}

function needsOwner(id, reasons, extra = {}) {
  for (const r of reasons) process.stderr.write(`${PREFIX} needs the owner: ${r}\n`);
  emit({ id, needs_owner: true, recorded: false, reasons, ...extra }, 3);
}

// ─── Arguments ──────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const out = { id: null, why: null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") {
      out.dryRun = true;
    } else if (a === "--why") {
      if (argv[i + 1] === undefined) usage("--why takes a value");
      out.why = argv[++i];
    } else if (a.startsWith("--why=")) {
      out.why = a.slice("--why=".length);
    } else if (a === "-h" || a === "--help") {
      process.stderr.write('usage: node scripts/adjudicate-delegate.js <mission-id> --why "<one line>" [--dry-run]\n' +
        "exit codes: 0 ruling written or dry run, 1 usage or delegate failure, 2 mission not found, 3 needs the owner\n");
      process.exit(0);
    } else if (a.startsWith("-")) {
      usage(`unknown flag ${a}`);
    } else if (out.id === null) {
      out.id = a;
    } else {
      usage(`unexpected argument "${a}"`);
    }
  }
  if (out.id === null) usage("a mission ID is required");
  if (!MISSION_ID_REGEX.test(out.id)) usage(`invalid mission ID "${out.id}" — must match M-NNNN`);
  if (typeof out.why !== "string" || out.why.trim() === "") usage('--why "<one line>" is required: say why a ruling is being asked for');
  out.why = out.why.replace(/\s+/g, " ").trim();
  return out;
}

// ─── The packet ─────────────────────────────────────────────────────────────

function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true, maxBuffer: MAX_BUFFER });
  return !r.error && r.status === 0 ? r.stdout : "";
}

function acceptanceLines(mission) {
  const out = [];
  const listed = mission.frontmatter.acceptance;
  if (Array.isArray(listed)) for (const a of listed) out.push(`- ${String(a)}`);
  const m = /^##+ Acceptance[^\n]*\n([\s\S]*?)(?=^## |\s*$(?![\s\S]))/m.exec(String(mission.body || "") + "\n");
  if (m && m[1].trim() !== "") {
    if (out.length > 0) out.push("");
    out.push(m[1].trim());
  }
  return out.length > 0 ? out : ["_The mission lists no acceptance criteria._"];
}

function findingBlock(f, number) {
  const lines = [`${number}. ${reviewFindings.findingLine(f)}`];
  if (typeof f.suggested_fix === "string" && f.suggested_fix.trim() !== "") {
    lines.push(`   Suggested fix: ${f.suggested_fix.replace(/\s+/g, " ").trim()}`);
  }
  return lines;
}

function buildPacket({ id, why, mission, evaluation, rulingNumber, actor, stamp }) {
  const fm = mission.frontmatter;
  const codex = fm.codex || {};
  const delegate = evaluation.policy.adjudication.delegate;
  const findings = evaluation.review.findings;
  const counts = reviewFindings.countBySeverity(findings);
  const stat = git(mission.root, ["diff", "--stat", evaluation.base_sha, evaluation.head_sha]).trimEnd();
  const lines = [
    `# Adjudication packet: ${id}`,
    "",
    `- Written: ${stamp}`,
    `- Why a ruling is asked for: ${why}`,
    `- Ruling ${rulingNumber} of at most ${delegate.max_rulings_per_mission} for this mission`,
    `- Delegate: ${actor}, under standing authority from ${delegate.authorized_by} (${delegate.authorized_on})`,
    `- Policy: \`${reviewPolicy.POLICY_REL_PATH}\` at ${evaluation.base_sha.slice(0, 12)}, sha256 ${evaluation.policy_sha256}`,
    "",
    "## Mission",
    "",
    `- ID: ${id}`,
    `- Title: ${fm.title}`,
    `- State: ${mission.state}`,
    `- Head: ${evaluation.head_sha}`,
    `- Latest review verdict: ${codex.last_verdict} (${reviewFindings.formatCounts(counts)})`,
    `- Review file: \`${codex.last_review_path}\``,
    "",
    "## Acceptance criteria",
    "",
    ...acceptanceLines(mission),
    "",
    "## Findings of the last review",
    "",
    ...(findings.length > 0
      ? findings.flatMap((f, i) => findingBlock(f, i + 1))
      : ["_The review reported no findings._"]),
    "",
    "## Diff summary",
    "",
    "```",
    stat || "(no changes)",
    "```",
    "",
    "## Blocking bar",
    "",
    evaluation.blocking_bar,
    "",
    "## What the delegate decides",
    "",
    "Give exactly one ruling, judged on the proof already produced:",
    "",
    "- `accept`: nothing blocks under the bar. List each follow-up as an accepted obligation.",
    "- `fix`: the findings you mark `blocks` block; one fix round for those only.",
    "- `targeted-test`: one named test decides it. Name the test and the result that closes the question.",
    "- `refer-to-owner`: resolving it would change acceptance, what the user gets, or accepted risk.",
    "",
    "Give every finding above one disposition, by its number: `blocks` or `follow-up`.",
    "",
    "You may not change the acceptance criteria or the accepted risk, extend the review budget,",
    "rewrite the reviewer's verdict, or call a security or privacy finding a follow-up. If you",
    "disagree with the reviewer's severity for a finding, say so in its reason: the question then",
    "goes to the owner. When in doubt, rule `refer-to-owner`.",
    "",
  ];
  return lines.join("\n");
}

// Rulings already given for this mission: the larger of the count the
// mission record keeps (delegate_rulings, written by this script after every
// ruling) and the number of packet files that carry a ruling. Removing a
// ruling file therefore does not give the budget back.
// A third copy is kept in the repository's git directory, outside the work
// tree, where the file tools do not reach. A recorded count that is present
// but is not a non-negative integer reads as "budget spent". None of this is
// tamper-proof against a shell; it makes a quiet reset take three edits.
function ledgerFile(cwd, id) {
  const r = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, encoding: "utf8", windowsHide: true });
  const dir = !r.error && r.status === 0 ? r.stdout.trim() : "";
  return dir ? path.join(dir, "dos-apes", "delegate-rulings", `${id}.json`) : null;
}

function ledgerCount(cwd, id) {
  const file = ledgerFile(cwd, id);
  if (!file || !fs.existsSync(file)) return 0;
  try {
    const n = JSON.parse(fs.readFileSync(file, "utf8")).count;
    return Number.isInteger(n) && n >= 0 ? n : Infinity;
  } catch (_) {
    return Infinity;
  }
}

function rulingsGiven(roots, id, frontmatter) {
  const raw = frontmatter.delegate_rulings;
  const recorded = raw === undefined || raw === null ? 0 : (Number.isInteger(raw) && raw >= 0 ? raw : Infinity);
  return Math.max(recorded, ledgerCount(roots[0], id), countRulings(roots, id));
}

function recordRulingCount(mission, id, n) {
  const file = ledgerFile(mission.root, id);
  if (file) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ count: n, at: new Date().toISOString() }) + "\n");
    } catch (err) {
      process.stderr.write(`${PREFIX} could not record the ruling count in the git directory: ${err.message}\n`);
    }
  }
  try {
    reviewTarget.trackerFor(mission).updateFrontmatter(id, { delegate_rulings: n });
  } catch (err) {
    process.stderr.write(`${PREFIX} could not record the ruling count in the mission file: ${err.message}\n`);
  }
}

function countRulings(roots, id) {
  const seen = new Set();
  for (const root of roots) {
    const dir = path.join(root, ADJUDICATION_DIR);
    let names;
    try {
      names = fs.readdirSync(dir);
    } catch (_) {
      continue;
    }
    for (const name of names) {
      if (!name.startsWith(`${id}-`) || !name.endsWith(".md") || seen.has(name)) continue;
      try {
        const text = fs.readFileSync(path.join(dir, name), "utf8");
        if (text.split(/\r?\n/).includes(RULING_HEADING)) seen.add(name);
      } catch (_) {
        /* unreadable: not counted */
      }
    }
  }
  return seen.size;
}

// ─── The delegate ───────────────────────────────────────────────────────────

function readJsonObject(text) {
  try {
    const parsed = JSON.parse(String(text).replace(/^﻿/, ""));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch (_) {
    return null;
  }
}

// The delegate's model and time limit. policy.model wins; null means the
// reviewer's model, read from the reviewer config at the merge-base (then the
// project root's working copy, then the built-in default).
function delegateSettings({ evaluation, mission, projectRoot }) {
  const delegate = evaluation.policy.adjudication.delegate;
  const rel = ".dos-apes/codex-review-config.json";
  let config = null;
  const r = spawnSync("git", ["show", `${evaluation.base_sha}:${rel}`], { cwd: mission.root, encoding: "utf8", windowsHide: true });
  if (!r.error && r.status === 0) config = readJsonObject(r.stdout);
  if (!config) {
    try {
      config = readJsonObject(fs.readFileSync(path.join(projectRoot, rel), "utf8"));
    } catch (_) {
      config = null;
    }
  }
  const token = (v) => typeof v === "string" && /^[A-Za-z0-9._:-]+$/.test(v);
  const model = delegate.model || (config && token(config.model) ? config.model : DEFAULT_MODEL);
  const timeout = config && Number.isFinite(Number(config.timeout_seconds)) && Number(config.timeout_seconds) > 0
    ? Number(config.timeout_seconds) : DEFAULT_TIMEOUT_SECONDS;
  return {
    provider: delegate.provider,
    model,
    reasoning_effort: delegate.reasoning_effort,
    sandbox: "read-only", // the delegate never writes; not configurable
    timeout_seconds: timeout,
  };
}

// Run the delegate once. { ok: true, data } | { ok: false, message }.
function runDelegate({ adapter, settings, prompt, projectRoot }) {
  const ready = adapter.checkReady({
    settings,
    cachePath: path.join(projectRoot, ".dos-apes", "codex-capabilities.json"),
    checkScript: path.join(projectRoot, "scripts", "codex-check.js"),
  });
  if (!ready.ok) return { ok: false, message: `the delegate is not ready: ${ready.message}` };

  const binary = resolveBinary(adapter.binaryNames);
  if (!binary.found) {
    return { ok: false, message: `no ${adapter.binaryNames.join("/")} executable found on PATH` };
  }
  const schemaText = JSON.stringify(RULING_SCHEMA, null, 2);
  const schemaPath = path.join(os.tmpdir(), `adjudication-schema-${process.pid}.json`);
  const outFile = path.join(os.tmpdir(), `adjudication-ruling-${process.pid}.json`);
  try {
    fs.writeFileSync(schemaPath, schemaText);
    const args = adapter.buildArgs({ ...settings, schemaPath, outFile });
    const run = spawnBinary(binary, args, {
      input: adapter.preparePrompt(prompt, schemaText), // on stdin, like every review
      timeout: settings.timeout_seconds * 1000,
      maxBuffer: MAX_BUFFER,
    });
    if (run.unsafeArg !== undefined) {
      return { ok: false, message: `refusing to spawn ${adapter.name} through a shell: argument ${JSON.stringify(run.unsafeArg)} carries a shell metacharacter` };
    }
    const r = run.result;
    if (r.error) return { ok: false, message: `${adapter.name} could not be run: ${r.error.message}` };
    if (r.signal || r.status !== 0) {
      const detail = String(r.stderr || r.stdout || "").trim().slice(-600);
      return { ok: false, message: `${adapter.name} exited ${r.signal || r.status}${detail ? `: ${detail}` : ""}` };
    }
    const read = adapter.readReview({ stdout: r.stdout, stderr: r.stderr, status: r.status, outFile });
    if (!read.ok) return { ok: false, message: read.message };
    return { ok: true, data: read.data };
  } finally {
    for (const f of [schemaPath, outFile]) {
      try { fs.unlinkSync(f); } catch (_) { /* may not exist */ }
    }
  }
}

// Is the answer a ruling at all? Returns a problem string, or null.
function rulingShapeProblem(data) {
  const text = (v) => typeof v === "string" && v.trim() !== "";
  if (data === null || typeof data !== "object" || Array.isArray(data)) return "the answer is not a JSON object";
  if (!RULINGS.includes(data.ruling)) {
    return `ruling must be one of ${RULINGS.join(" | ")} — got ${JSON.stringify(data.ruling)}`;
  }
  if (!text(data.rationale)) return "rationale must be a non-empty string";
  if (!Array.isArray(data.findings)) return "findings must be an array";
  for (const f of data.findings) {
    if (f === null || typeof f !== "object" || !Number.isInteger(f.number) || f.number < 1 ||
        !DISPOSITIONS.includes(f.disposition) || typeof f.reason !== "string") {
      return "every entry of findings needs a number, a disposition (blocks | follow-up) and a reason";
    }
  }
  if (!(data.targeted_test === null || data.targeted_test === undefined ||
        (typeof data.targeted_test === "object" && !Array.isArray(data.targeted_test)))) {
    return "targeted_test must be an object or null";
  }
  if (!Array.isArray(data.accepted_obligations) || !data.accepted_obligations.every((o) => typeof o === "string")) {
    return "accepted_obligations must be an array of strings";
  }
  return null;
}

// Where the ruling steps outside the delegate's authority or disagrees with
// the reviewer. An empty list means the ruling stands.
function disputes(data, findings, verdict) {
  const out = [];
  const byNumber = new Map();
  for (const d of data.findings) {
    if (d.number > findings.length) out.push(`the ruling names finding ${d.number}, which the review does not have`);
    else if (byNumber.has(d.number)) out.push(`finding ${d.number} is given two dispositions`);
    else byNumber.set(d.number, d.disposition);
  }
  const blocking = [];
  findings.forEach((f, i) => {
    const n = i + 1;
    const disposition = byNumber.get(n);
    if (disposition === undefined) {
      out.push(`finding ${n} has no disposition in the ruling`);
      return;
    }
    const reviewerBlocks = BLOCKING_SEVERITIES.includes(f.severity);
    if (disposition === "blocks") blocking.push(n);
    if (reviewerBlocks && disposition === "follow-up") {
      out.push(`finding ${n}: the reviewer rated it ${f.severity} and the delegate calls it a follow-up`);
    }
    if (!reviewerBlocks && disposition === "blocks") {
      out.push(`finding ${n}: the reviewer rated it ${f.severity} and the delegate rules that it blocks`);
    }
    if (NEVER_FOLLOW_UP_CATEGORIES.includes(f.category) && disposition === "follow-up") {
      out.push(`finding ${n} is a ${f.category} finding: a delegate may not accept it as a follow-up`);
    }
  });
  if (data.ruling === "accept") {
    if (blocking.length > 0) out.push(`the ruling is "accept" but it marks finding ${blocking.join(", ")} as blocking`);
    if (verdict !== ADJUDICABLE_VERDICT) {
      out.push(`the ruling is "accept" but the review verdict is "${verdict}": a delegate accepts "${ADJUDICABLE_VERDICT}" only`);
    }
    if (data.accepted_obligations.filter((o) => o.trim() !== "").length === 0) {
      out.push('the ruling is "accept" but lists no accepted obligation for the findings left open');
    }
  }
  if (data.ruling === "fix" && blocking.length === 0) {
    out.push('the ruling is "fix" but names no finding that blocks');
  }
  if (data.ruling === "targeted-test") {
    const t = data.targeted_test;
    if (!t || typeof t.name !== "string" || t.name.trim() === "" ||
        typeof t.closing_result !== "string" || t.closing_result.trim() === "") {
      out.push('the ruling is "targeted-test" but does not name the test and the result that closes the question');
    }
  }
  return { reasons: out, blocking };
}

function rulingSection({ data, label, rulingNumber, max, actor, delegate, policySha, at, effort, ownerReasons }) {
  const oneLine = (s) => String(s).replace(/\s+/g, " ").trim();
  const lines = [
    RULING_HEADING,
    "",
    `- Ruling: ${label}`,
    `- Ruling number: ${rulingNumber} of at most ${max}`,
    `- Delegate: ${actor}${effort ? ` (reasoning effort ${effort})` : ""}`,
    `- Under standing authority from: ${delegate.authorized_by} (${delegate.authorized_on})`,
    `- Policy sha256: ${policySha}`,
    `- At: ${at}`,
    "",
    "### Rationale",
    "",
    oneLine(data.rationale),
    "",
    "### Findings",
    "",
    ...(data.findings.length > 0
      ? data.findings.map((d) => `${d.number}. ${d.disposition}${d.reason.trim() ? `: ${oneLine(d.reason)}` : ""}`)
      : ["_None._"]),
    "",
  ];
  if (data.targeted_test && typeof data.targeted_test === "object") {
    lines.push("### Targeted test", "",
      `- Test: ${oneLine(data.targeted_test.name)}`,
      `- Closing result: ${oneLine(data.targeted_test.closing_result)}`, "");
  }
  if (data.accepted_obligations.length > 0) {
    lines.push("### Accepted obligations", "", ...data.accepted_obligations.map((o) => `- ${oneLine(o)}`), "");
  }
  if (ownerReasons && ownerReasons.length > 0) {
    lines.push("### Why this needs the owner", "", ...ownerReasons.map((r) => `- ${r}`), "",
      "Nothing in this ruling is recorded as the delegate's decision.", "");
  }
  return lines.join("\n");
}

// ─── Main ───────────────────────────────────────────────────────────────────

function main() {
  const args = parseArgs(process.argv.slice(2));
  const id = args.id;

  let projectRoot;
  let invokingRoot;
  try {
    projectRoot = reviewTarget.findProjectRoot(process.cwd());
    invokingRoot = reviewTarget.findInvokingRoot(process.cwd(), projectRoot);
  } catch (err) {
    usage(`not inside a git repository (${err.message})`);
  }
  const { mission } = reviewTarget.findMission({ id, invokingRoot, projectRoot });
  if (!mission || !mission.frontmatter) fail(`mission ${id} not found`, 2);
  if (!mission.root) mission.root = invokingRoot;

  const evaluation = reviewPolicy.evaluateMission({ cwd: mission.root, projectRoot, frontmatter: mission.frontmatter });
  const adjudication = evaluation.policy.adjudication;
  const delegate = adjudication.delegate;
  const codex = mission.frontmatter.codex && typeof mission.frontmatter.codex === "object" ? mission.frontmatter.codex : {};
  const verdict = typeof codex.last_verdict === "string" ? codex.last_verdict : "none";

  // ── Refusals: decided before any model runs ──
  if (adjudication.mode !== "delegate") {
    needsOwner(id, [
      `the policy that judges this mission (${reviewPolicy.POLICY_REL_PATH} at the merge-base` +
        `${evaluation.base_sha ? ` ${evaluation.base_sha.slice(0, 12)}` : ""}) has adjudication.mode ` +
        `"${adjudication.mode}", not "delegate"` +
        (evaluation.policy_source === "default" ? " (no policy file is committed there)" : ""),
    ]);
  }
  if (delegate.authorized_by.trim() === "") {
    needsOwner(id, ["adjudication.delegate.authorized_by is empty: nobody has authorized a delegate for this project"]);
  }
  if (verdict === "exhausted") {
    needsOwner(id, ['the latest review verdict is "exhausted": the review budget ran out with blocking findings open, and a delegate may not extend it']);
  }
  if (NOT_RULABLE_VERDICTS.includes(verdict) && verdict !== "accepted") {
    needsOwner(id, [`no finished review is recorded for ${id} (verdict "${verdict}"): run the review before asking for a ruling`]);
  }
  if (verdict === "accepted") {
    fail(`${id} has an accepted review: there is nothing to rule on`, 1);
  }
  if (evaluation.must_escalate) needsOwner(id, evaluation.reasons);
  if (!evaluation.review) {
    needsOwner(id, [`no review file is recorded for ${id} (codex.last_review_path): the findings to rule on cannot be located`]);
  }
  const given = rulingsGiven([mission.root, projectRoot], id, mission.frontmatter);
  if (given >= delegate.max_rulings_per_mission) {
    needsOwner(id, [
      `${Number.isFinite(given) ? given : "an unreadable number of"} ruling(s) already given for ${id}; adjudication.delegate.max_rulings_per_mission is ` +
        `${delegate.max_rulings_per_mission}`,
    ]);
  }

  const adapter = getProvider(delegate.provider);
  if (!adapter) {
    fail(`adjudication.delegate.provider ${JSON.stringify(delegate.provider)} is not a known provider (${PROVIDER_NAMES.join(", ")})`, 1);
  }
  const settings = delegateSettings({ evaluation, mission, projectRoot });
  const actor = `${settings.provider}/${settings.model}`;
  const rulingNumber = given + 1;

  // ── The packet ──
  const now = new Date();
  const stamp = now.toISOString();
  evaluation.blocking_bar = reviewPolicy.blockingBarFor({ cwd: mission.root, baseSha: evaluation.base_sha });
  const packet = buildPacket({ id, why: args.why, mission, evaluation, rulingNumber, actor, stamp });
  const rel = `${ADJUDICATION_DIR}/${id}-${stamp.replace(/[:.]/g, "-")}.md`;
  const file = path.join(mission.root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, packet);

  if (args.dryRun) {
    emit({ id, dry_run: true, packet_path: rel, ruling_number: rulingNumber, delegate: actor }, 0);
  }

  // ── The delegate ──
  const prompt = `${packet}\nReturn one JSON object and nothing else: your ruling, in the shape of the schema you were given.\n`;
  const ran = runDelegate({ adapter, settings, prompt, projectRoot });
  if (!ran.ok) {
    fail(`the delegate gave no ruling: ${ran.message}. The packet is at ${rel}; nothing was recorded.`, 1);
  }
  const shape = rulingShapeProblem(ran.data);
  if (shape) {
    fail(`the delegate's answer is not a ruling (${shape}). The packet is at ${rel}; nothing was recorded.`, 1);
  }
  const data = {
    ruling: ran.data.ruling,
    rationale: ran.data.rationale,
    findings: ran.data.findings,
    targeted_test: ran.data.targeted_test || null,
    accepted_obligations: ran.data.accepted_obligations.map((o) => o.trim()).filter(Boolean),
  };

  const findings = evaluation.review.findings;
  const check = disputes(data, findings, verdict);
  const ownerReasons = [...check.reasons];
  if (ownerReasons.length === 0 && data.ruling === "refer-to-owner") {
    ownerReasons.push("the delegate referred the question to the owner");
  }
  const disputed = check.reasons.length > 0;
  const base = {
    data,
    rulingNumber,
    max: delegate.max_rulings_per_mission,
    actor,
    delegate,
    policySha: evaluation.policy_sha256,
    at: stamp,
    effort: settings.reasoning_effort,
  };
  const result = {
    id,
    ruling: data.ruling,
    ruling_number: rulingNumber,
    ruling_path: rel,
    delegate: actor,
    blocking_findings: check.blocking,
    targeted_test: data.targeted_test,
    accepted_obligations: data.accepted_obligations,
  };

  if (ownerReasons.length > 0) {
    const label = disputed
      ? `needs the owner (the delegate answered "${data.ruling}", which is disputed)`
      : "refer-to-owner (needs the owner)";
    fs.appendFileSync(file, "\n" + rulingSection({ ...base, label, ownerReasons }));
    recordRulingCount(mission, id, rulingNumber);
    needsOwner(id, ownerReasons, { ...result, disputed });
  }

  fs.appendFileSync(file, "\n" + rulingSection({ ...base, label: data.ruling }));
  recordRulingCount(mission, id, rulingNumber);

  if (data.ruling !== "accept") {
    emit({ ...result, needs_owner: false, recorded: false }, 0);
  }

  // accept, within authority, for a partial-success review: write the record.
  const counts = reviewFindings.countBySeverity(findings);
  const tracker = reviewTarget.trackerFor(mission);
  try {
    tracker.setDelegatedAdjudication(id, {
      actor,
      authorized_by: delegate.authorized_by,
      authorized_on: delegate.authorized_on,
      policy_sha256: evaluation.policy_sha256,
      ruling_path: rel,
      ruling_number: rulingNumber,
      at: stamp,
      remaining_low: counts.low,
      remaining_medium: counts.medium,
      accepted_obligations: data.accepted_obligations,
    });
  } catch (err) {
    const why = `the accept could not be recorded: ${err.message}`;
    fs.appendFileSync(file, `\n### Why this needs the owner\n\n- ${why}\n\nNothing in this ruling is recorded as the delegate's decision.\n`);
    needsOwner(id, [why], result);
  }
  try {
    tracker.appendWorkpadEntry(id,
      `Delegated adjudication: ${actor} accepted ${counts.medium} medium and ${counts.low} low finding(s) of the ` +
      `partial-success review under standing authority from ${delegate.authorized_by} (ruling ${rulingNumber}, ${rel}).`);
  } catch (_) {
    /* the record is written; the workpad note is a courtesy */
  }
  emit({ ...result, needs_owner: false, recorded: true }, 0);
}

main();
