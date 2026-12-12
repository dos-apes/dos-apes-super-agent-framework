"use strict";
//
// review-policy.js — the review policy and the escalation rules (M-0020 B).
//
// A script decides what a person must see. A model never overrides it.
//
//   .dos-apes/review-policy.json      the project's policy
//   .dos-apes/framework-files.json    the files the installer wrote, by path
//
// Both are read from the MERGE-BASE of the integration branch and the mission
// head, the same base-pinning contract as the reviewer settings: a mission
// branch cannot change the policy that judges it, and editing either file on
// the branch is itself a reason to escalate.
//
// Exports:
//   POLICY_REL_PATH, MANIFEST_REL_PATH
//   DEFAULT_POLICY            what the installer writes (owner mode)
//   FIXED_CONTROL_PATHS       always escalate, whatever the policy says
//   DEFAULT_BLOCKING_BAR      the "Blocking bar" text of the default prompt
//   normalizePolicy(parsed)   → { policy, problems }
//   matchesPath(file, entries)
//   resolveBase({ cwd, projectRoot, head })   → { base_ref, base_sha, head, head_sha } (throws)
//   missionHead({ cwd, frontmatter })         → { head, head_source }
//   loadPolicyFor({ cwd, projectRoot, head })
//        → { policy, source: "base" | "default" | "invalid" | "unresolved",
//            base_sha, sha256, problems }
//   controlPaths({ cwd, baseSha, scriptsDir }) → { paths, source }
//   readLatestReview({ roots, frontmatter })
//        → { recorded: false } | { recorded: true, rel, review } | { recorded: true, rel, problem }
//   blockingBarFor({ cwd, baseSha })           → text
//   evaluateMission({ cwd, projectRoot, frontmatter, scriptsDir })
//        → { must_escalate, reasons, policy, policy_source, policy_sha256,
//            policy_problems, base_sha, head, head_sha, review, changed_files, diff_lines }
//
// Rules, in the order the reasons are listed:
//   1. the base or the policy cannot be resolved (fails closed)
//   2. the diff base..head touches a fixed control path, an installed
//      framework file, or a path in escalation.always_escalate_paths
//   3. the diff has more changed lines than escalation.max_diff_lines
//      (.planning/ is not counted: mission files and evidence packets)
//   4. the latest review has a finding whose category is listed in
//      escalation.finding_categories, or the recorded review cannot be read
//   5. the latest verdict is "exhausted"
//
// Zero npm dependencies. Reads only; never writes.
//

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const { resolveIntegrationRef } = require("./project-config.js");

const POLICY_REL_PATH = ".dos-apes/review-policy.json";
const MANIFEST_REL_PATH = ".dos-apes/framework-files.json";
const PROMPT_REL_PATH = ".dos-apes/codex-review-prompt.md";

const MODES = Object.freeze(["owner", "delegate"]);
const REVIEW_MAX_BYTES = 8 * 1024 * 1024;

function deepFreeze(value) {
  if (value !== null && typeof value === "object") {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

// What the installer writes. Kept identical to
// framework/templates/review-policy.json (review-policy.test.js checks it).
const DEFAULT_POLICY = deepFreeze({
  escalation: {
    always_escalate_paths: ["package.json", "package-lock.json", ".github/workflows/"],
    max_diff_lines: null,
    finding_categories: ["security", "privacy"],
  },
  adjudication: {
    mode: "owner",
    delegate: {
      provider: "codex",
      model: null,
      reasoning_effort: "high",
      max_rulings_per_mission: 2,
      authorized_by: "",
      authorized_on: "",
    },
  },
  delivery: { require_pushed: true, require_ci_green: true },
  evidence: { max_file_mb: 10, max_total_mb: 50 },
});

// A project with no policy file behaves as 4.3.0 did: the owner adjudicates
// and nothing asks for a push or for CI. The evidence caps and the escalation
// defaults still apply.
const ABSENT_POLICY = deepFreeze({
  ...JSON.parse(JSON.stringify(DEFAULT_POLICY)),
  delivery: { require_pushed: false, require_ci_green: false },
});

// Every path the framework installs to control agents or evidence, apart
// from the installed scripts (see controlPaths). A trailing "/" means the
// directory and everything beneath it. No policy can remove these.
// .claude/settings.local.json is not installed by the framework, but it
// overrides the permissions .claude/settings.json sets, so it is the same
// control surface.
const FIXED_CONTROL_PATHS = Object.freeze([
  ".dos-apes/", ".agents/hooks.json", ".claude/settings.json", ".claude/settings.local.json",
]);

// The "Blocking bar" section of framework/templates/codex-review-prompt.md,
// without its heading and without the "Project examples" subsection. Used in
// an adjudication packet when the project's prompt at the base has no such
// section (a project that installed before 4.4.0 keeps its own prompt file).
const DEFAULT_BLOCKING_BAR = [
  "A finding blocks the change only when it is rated `high` or `critical`. Before",
  "you rate a finding `high` or `critical`, its `explanation` must answer two",
  "questions:",
  "",
  "1. **Who is hurt, and how?** Name the user-visible result.",
  "2. **How does it happen in normal use?** Give the ordinary steps, or the",
  "   realistic attacker action. Chains of rare timing, unusual device states or",
  "   future edits are not normal use.",
  "",
  "Then apply the bar:",
  "",
  "- **`critical` / `high`**: a reachable failure in normal use with a named user",
  "  impact, or an acceptance criterion that is not met.",
  "- **Security and privacy** are the exception to \"normal use\": any reachable",
  "  exposure of user data, credentials or secrets is `high` or `critical` even",
  "  when uncommon. Never downgrade these.",
  "- **`medium` at most**: rare or theoretical cases, gaps in test or build",
  "  tooling, checks that might miss a future change, developer-machine",
  "  configuration risks, missing tests for behavior that already works.",
  "  These are follow-ups, not fix rounds.",
  "- **`low`**: documentation, naming, polish.",
  "",
  "Report at most five findings, most important first. If nothing meets the bar,",
  "return `accept`. Listing `medium` or `low` follow-ups with an `accept` is",
  "expected.",
].join("\n");

// ─── git ────────────────────────────────────────────────────────────────────

function git(cwd, args) {
  const r = spawnSync("git", args, {
    cwd, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return { ok: !r.error && r.status === 0, stdout: r.stdout || "", stderr: r.stderr || "" };
}

function commitOf(cwd, rev) {
  const r = git(cwd, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${rev}^{commit}`]);
  return r.ok ? r.stdout.trim() : null;
}

// The text of `relPath` as committed at `sha`, or null when it is not there.
function showAt(cwd, sha, relPath) {
  const spec = `${sha}:${relPath}`;
  if (!git(cwd, ["cat-file", "-e", spec]).ok) return null;
  const r = git(cwd, ["show", spec]);
  return r.ok ? r.stdout : null;
}

function projectRootOf(cwd) {
  const r = git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const common = r.ok ? r.stdout.trim() : "";
  if (common && path.basename(common) === ".git") return path.dirname(common);
  const top = git(cwd, ["rev-parse", "--show-toplevel"]);
  return top.ok ? top.stdout.trim() : cwd;
}

// ─── The policy ─────────────────────────────────────────────────────────────

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStringList = (v) => Array.isArray(v) && v.every((s) => typeof s === "string" && s !== "");
const SAFE_TOKEN_RE = /^[A-Za-z0-9._:-]+$/;

// Merge a parsed policy file over the no-file defaults and check every value.
// Any problem makes the whole file unusable: the caller then falls back to
// the strictest reading rather than to a half-applied policy.
function normalizePolicy(parsed) {
  const problems = [];
  if (!isObject(parsed)) return { policy: null, problems: ["the policy is not a JSON object"] };

  const section = (name) => {
    if (parsed[name] === undefined) return {};
    if (!isObject(parsed[name])) {
      problems.push(`${name} must be an object`);
      return {};
    }
    return parsed[name];
  };
  const esc = { ...ABSENT_POLICY.escalation, ...section("escalation") };
  const adjIn = section("adjudication");
  const delegateIn = adjIn.delegate === undefined ? {} : adjIn.delegate;
  if (!isObject(delegateIn)) problems.push("adjudication.delegate must be an object");
  const delegate = { ...ABSENT_POLICY.adjudication.delegate, ...(isObject(delegateIn) ? delegateIn : {}) };
  const mode = adjIn.mode === undefined ? "owner" : adjIn.mode;
  const delivery = { ...ABSENT_POLICY.delivery, ...section("delivery") };
  const evidence = { ...ABSENT_POLICY.evidence, ...section("evidence") };

  if (!isStringList(esc.always_escalate_paths)) {
    problems.push("escalation.always_escalate_paths must be a list of non-empty strings");
  }
  if (!(esc.max_diff_lines === null || (Number.isInteger(esc.max_diff_lines) && esc.max_diff_lines > 0))) {
    problems.push("escalation.max_diff_lines must be null or a positive integer");
  }
  if (!isStringList(esc.finding_categories)) {
    problems.push("escalation.finding_categories must be a list of non-empty strings");
  }
  if (!MODES.includes(mode)) {
    problems.push(`adjudication.mode must be one of ${MODES.join(" | ")} — got ${JSON.stringify(mode)}`);
  }
  if (typeof delegate.provider !== "string" || !SAFE_TOKEN_RE.test(delegate.provider)) {
    problems.push("adjudication.delegate.provider must be a provider name");
  }
  if (!(delegate.model === null || (typeof delegate.model === "string" && SAFE_TOKEN_RE.test(delegate.model)))) {
    problems.push("adjudication.delegate.model must be null or a model name");
  }
  if (!(delegate.reasoning_effort === null ||
        (typeof delegate.reasoning_effort === "string" && SAFE_TOKEN_RE.test(delegate.reasoning_effort)))) {
    problems.push("adjudication.delegate.reasoning_effort must be null or a single word");
  }
  if (!Number.isInteger(delegate.max_rulings_per_mission) || delegate.max_rulings_per_mission < 0) {
    problems.push("adjudication.delegate.max_rulings_per_mission must be a non-negative integer");
  }
  for (const key of ["authorized_by", "authorized_on"]) {
    if (typeof delegate[key] !== "string") problems.push(`adjudication.delegate.${key} must be a string`);
  }
  for (const key of ["require_pushed", "require_ci_green"]) {
    if (typeof delivery[key] !== "boolean") problems.push(`delivery.${key} must be true or false`);
  }
  for (const key of ["max_file_mb", "max_total_mb"]) {
    if (!(evidence[key] === null || (typeof evidence[key] === "number" && Number.isFinite(evidence[key]) && evidence[key] > 0))) {
      problems.push(`evidence.${key} must be null or a positive number`);
    }
  }
  if (problems.length > 0) return { policy: null, problems };
  return {
    policy: deepFreeze({
      escalation: {
        always_escalate_paths: [...esc.always_escalate_paths],
        max_diff_lines: esc.max_diff_lines,
        finding_categories: [...esc.finding_categories],
      },
      adjudication: { mode, delegate: { ...delegate } },
      delivery: { require_pushed: delivery.require_pushed, require_ci_green: delivery.require_ci_green },
      evidence: { max_file_mb: evidence.max_file_mb, max_total_mb: evidence.max_total_mb },
    }),
    problems,
  };
}

const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");

// The mission's head: its declared branch when that resolves, else the tip
// its merge record names (the branch may be gone after a merge), else HEAD.
function missionHead({ cwd, frontmatter }) {
  const fm = frontmatter || {};
  const branch = isObject(fm.workspace) ? fm.workspace.branch : undefined;
  if (typeof branch === "string" && /^[A-Za-z0-9._/-]+$/.test(branch) && !branch.startsWith("-")) {
    if (commitOf(cwd, `refs/heads/${branch}`)) return { head: `refs/heads/${branch}`, head_source: "workspace-branch" };
  }
  const tip = isObject(fm.merge) ? fm.merge.branch_tip : undefined;
  if (typeof tip === "string" && /^[0-9a-f]{40,64}$/.test(tip) && commitOf(cwd, tip)) {
    return { head: tip, head_source: "merge-record" };
  }
  return { head: "HEAD", head_source: "checkout" };
}

// The branch tip a mission's merge record names, or null. Only a head that
// IS that tip may lie on the integration branch (see resolveBase): a merge
// block alone does not lift the rule.
function isMerged(frontmatter) {
  const merge = isObject(frontmatter) ? frontmatter.merge : undefined;
  return isObject(merge) && typeof merge.branch_tip === "string" && /^[0-9a-f]{40,64}$/.test(merge.branch_tip)
    ? merge.branch_tip
    : null;
}

// The integration branch (from the project root's config, local then origin)
// and its merge-base with `head`. Throws with a plain message when either
// does not resolve.
//
// A branch must not choose its own base. The integration branch's name is
// read from .dos-apes/project-config.json in the checkout, so a branch that
// names itself there (or any ref at its own tip) would get a merge-base equal
// to its head: an empty diff, and its own copy of the policy. So a merge-base
// that IS the head is refused unless the mission has recorded its merge and
// the recorded branch tip is that very head (`merged` is the recorded tip),
// which is the one case where the head is expected to be on the integration
// branch. A mission branch with no commit of its own is refused
// the same way; it has nothing to judge yet.
function resolveBase({ cwd, projectRoot, head = "HEAD", merged = null }) {
  const root = projectRoot || projectRootOf(cwd);
  const ref = resolveIntegrationRef(root, { cwd });
  if (!ref) throw new Error("the integration branch does not resolve (neither the local branch nor origin's exists)");
  const headSha = commitOf(cwd, head);
  if (!headSha) throw new Error(`the mission head ${head} does not resolve`);
  const mb = git(cwd, ["merge-base", ref.ref, headSha]);
  if (!mb.ok || !mb.stdout.trim()) {
    throw new Error(`no merge-base between ${ref.ref} and ${head}`);
  }
  if (mb.stdout.trim() === headSha && merged !== headSha) {
    throw new Error(
      `the merge-base is the mission head itself (${ref.ref} contains ${head}): the mission branch has no commit of ` +
        "its own, or the integration_branch setting points at the mission's own branch"
    );
  }
  return { base_ref: ref.ref, base_sha: mb.stdout.trim(), head, head_sha: headSha };
}

// The policy that judges `head`. Never throws:
//   source "base"        the file at the merge-base, valid
//   source "default"     no file at the merge-base: 4.3.0 behavior
//   source "invalid"     a file at the merge-base that is unusable: owner
//                        mode and the strictest defaults, with `problems`
//   source "unresolved"  no merge-base, or a merge-base that is the head of
//                        an unmerged mission: the same strict fallback
function loadPolicyFor({ cwd, projectRoot, head = "HEAD", merged = null }) {
  let base;
  try {
    base = resolveBase({ cwd, projectRoot, head, merged });
  } catch (err) {
    return { policy: DEFAULT_POLICY, source: "unresolved", base_sha: null, sha256: sha256(""), problems: [err.message] };
  }
  const text = showAt(cwd, base.base_sha, POLICY_REL_PATH);
  if (text === null) {
    return { policy: ABSENT_POLICY, source: "default", base_sha: base.base_sha, sha256: sha256(""), problems: [] };
  }
  let parsed;
  let problems = [];
  try {
    parsed = JSON.parse(text.replace(/^﻿/, ""));
  } catch (err) {
    problems = [`${POLICY_REL_PATH} at base ${base.base_sha.slice(0, 12)} is not parseable JSON: ${err.message}`];
  }
  if (problems.length === 0) {
    const normal = normalizePolicy(parsed);
    if (normal.policy) {
      return { policy: normal.policy, source: "base", base_sha: base.base_sha, sha256: sha256(text), problems: [] };
    }
    problems = normal.problems.map((p) => `${POLICY_REL_PATH} at base ${base.base_sha.slice(0, 12)}: ${p}`);
  }
  return { policy: DEFAULT_POLICY, source: "invalid", base_sha: base.base_sha, sha256: sha256(text), problems };
}

// ─── Paths ──────────────────────────────────────────────────────────────────

const normalizeRel = (p) => String(p).replace(/\\/g, "/").replace(/^\.\//, "");

// Does `file` fall under one of `entries`? An entry ending in "/" is a
// directory; any other entry names one file exactly.
function matchesPath(file, entries) {
  const f = normalizeRel(file);
  for (const raw of entries || []) {
    const e = normalizeRel(raw);
    if (e === "") continue;
    if (e.endsWith("/") ? f.startsWith(e) : f === e) return e;
  }
  return null;
}

function listInstalled(dir, prefix) {
  let names;
  try {
    names = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return [];
  }
  const out = [];
  for (const entry of names) {
    if (entry.isDirectory()) out.push(...listInstalled(path.join(dir, entry.name), `${prefix}${entry.name}/`));
    else out.push(`${prefix}${entry.name}`);
  }
  return out;
}

// The paths that always escalate: the fixed three, plus every file the
// installer wrote. The installer records that list in MANIFEST_REL_PATH; the
// copy at the merge-base is used, so a branch cannot shorten it. A project
// with no manifest at the base (installed before 4.4.0) falls back to the
// files that sit beside the running script: scripts/ and lib/ as installed.
function controlPaths({ cwd, baseSha, scriptsDir }) {
  const fixed = [...FIXED_CONTROL_PATHS];
  const text = baseSha ? showAt(cwd, baseSha, MANIFEST_REL_PATH) : null;
  if (text !== null) {
    try {
      const parsed = JSON.parse(text.replace(/^﻿/, ""));
      if (isObject(parsed) && isStringList(parsed.files)) {
        return { paths: [...new Set([...fixed, ...parsed.files.map(normalizeRel)])], source: "manifest" };
      }
    } catch (_) {
      /* an unreadable manifest falls through to the installed files */
    }
  }
  const scripts = scriptsDir || path.join(__dirname, "..", "scripts");
  const installed = [
    ...listInstalled(scripts, "scripts/"),
    ...listInstalled(path.join(path.dirname(scripts), "lib"), "lib/"),
  ];
  return { paths: [...new Set([...fixed, ...installed])], source: "installed-files" };
}

// ─── The latest review ──────────────────────────────────────────────────────

function readLatestReview({ roots, frontmatter }) {
  const codex = frontmatter && frontmatter.codex;
  const rel = isObject(codex) ? codex.last_review_path : undefined;
  if (typeof rel !== "string" || rel === "") return { recorded: false };
  if (path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel) || rel.split(/[\\/]/).includes("..")) {
    return { recorded: true, rel, problem: "the path is not inside the project" };
  }
  let problem = "the review file is missing";
  for (const root of roots.filter(Boolean)) {
    const file = path.join(root, rel);
    let stat;
    try {
      stat = fs.lstatSync(file);
    } catch (_) {
      continue;
    }
    if (!stat.isFile() || stat.size > REVIEW_MAX_BYTES) {
      problem = "the path is not a regular file of review size";
      continue;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
      if (!isObject(parsed) || typeof parsed.verdict !== "string" || !Array.isArray(parsed.findings)) {
        throw new Error("not a review");
      }
      return { recorded: true, rel, file, review: parsed };
    } catch (_) {
      problem = "the file is not a review (a JSON object with a verdict and a findings list)";
    }
  }
  return { recorded: true, rel, problem };
}

// The blocking bar the project's own prompt carries at the base, else the
// default text.
function blockingBarFor({ cwd, baseSha }) {
  const text = baseSha ? showAt(cwd, baseSha, PROMPT_REL_PATH) : null;
  if (text !== null) {
    const m = /^## Blocking bar[ \t]*\n([\s\S]*?)(?=^## )/m.exec(text.replace(/\r\n/g, "\n") + "\n## ");
    if (m) {
      // The template's placeholder comment is not part of the bar; a
      // "Project examples" heading with nothing under it is dropped.
      // Comments are removed until none is left, so that removing one
      // cannot put another together from the text around it.
      let bar = m[1];
      for (let previous = null; previous !== bar; ) {
        previous = bar;
        bar = bar.replace(/<!--[\s\S]*?-->/g, "");
      }
      const body = bar.replace(/\n### Project examples\s*$/, "\n").trim();
      if (body !== "") return body;
    }
  }
  return DEFAULT_BLOCKING_BAR;
}

// ─── The decision ───────────────────────────────────────────────────────────

function evaluateMission({ cwd, projectRoot, frontmatter, scriptsDir }) {
  const fm = frontmatter || {};
  const root = projectRoot || projectRootOf(cwd);
  const { head } = missionHead({ cwd, frontmatter: fm });
  const loaded = loadPolicyFor({ cwd, projectRoot: root, head, merged: isMerged(fm) });
  const policy = loaded.policy;
  const reasons = [];
  const out = {
    must_escalate: false,
    reasons,
    policy,
    policy_source: loaded.source,
    policy_sha256: loaded.sha256,
    policy_problems: loaded.problems,
    base_sha: loaded.base_sha,
    head,
    head_sha: commitOf(cwd, head),
    review: null,
    changed_files: [],
    diff_lines: 0,
  };

  for (const p of loaded.problems) reasons.push(`the review policy cannot be used: ${p}`);

  if (loaded.base_sha && out.head_sha) {
    const names = git(cwd, ["diff", "--name-only", "--no-renames", "-z", loaded.base_sha, out.head_sha]);
    if (!names.ok) {
      reasons.push(`the mission diff could not be read: ${names.stderr.trim()}`);
    } else {
      out.changed_files = names.stdout.split("\0").filter(Boolean).map(normalizeRel);
      const control = controlPaths({ cwd, baseSha: loaded.base_sha, scriptsDir });
      for (const file of out.changed_files) {
        if (matchesPath(file, control.paths)) {
          reasons.push(`the diff touches ${file}, a file the framework installs to control agents or evidence`);
        } else if (matchesPath(file, policy.escalation.always_escalate_paths)) {
          reasons.push(`the diff touches ${file}, which escalation.always_escalate_paths lists`);
        }
      }
      const stat = git(cwd, ["diff", "--numstat", "--no-renames", loaded.base_sha, out.head_sha, "--", ".", ":(exclude).planning"]);
      if (stat.ok) {
        for (const line of stat.stdout.split("\n")) {
          const m = /^(\d+|-)\t(\d+|-)\t/.exec(line);
          if (m) out.diff_lines += (m[1] === "-" ? 0 : Number(m[1])) + (m[2] === "-" ? 0 : Number(m[2]));
        }
      }
      const max = policy.escalation.max_diff_lines;
      if (max !== null && out.diff_lines > max) {
        reasons.push(`the diff changes ${out.diff_lines} lines, more than escalation.max_diff_lines (${max})`);
      }
    }
  }

  const latest = readLatestReview({ roots: [cwd, root], frontmatter: fm });
  if (latest.recorded && latest.review) {
    out.review = latest.review;
    const listed = policy.escalation.finding_categories;
    latest.review.findings.forEach((f, i) => {
      if (f && listed.includes(f.category)) {
        reasons.push(`finding ${i + 1} of the latest review is a ${f.category} finding (${f.severity}, ${f.file})`);
      }
    });
  } else if (latest.recorded) {
    reasons.push(`the latest review (${latest.rel}) cannot be read: ${latest.problem}`);
  }

  const verdict = isObject(fm.codex) ? fm.codex.last_verdict : undefined;
  if (verdict === "exhausted") {
    reasons.push('the latest review verdict is "exhausted": the review budget ran out with blocking findings open');
  }

  out.must_escalate = reasons.length > 0;
  return out;
}

module.exports = {
  isMerged,
  POLICY_REL_PATH,
  MANIFEST_REL_PATH,
  DEFAULT_POLICY,
  ABSENT_POLICY,
  FIXED_CONTROL_PATHS,
  DEFAULT_BLOCKING_BAR,
  normalizePolicy,
  matchesPath,
  missionHead,
  resolveBase,
  loadPolicyFor,
  controlPaths,
  readLatestReview,
  blockingBarFor,
  evaluateMission,
  projectRootOf,
};
