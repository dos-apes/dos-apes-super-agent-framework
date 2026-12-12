"use strict";
//
// delivery.js — is a mission's work delivered? (M-0020 Part C)
//
// "Delivered" means the work is where other people and CI can see it: the
// mission branch's checkout has no uncommitted work, the branch tip is on
// the remote, a pull request exists for it, and every CI check on that tip
// finished green. The check is LIVE: it asks git and the remote, and GitHub
// through the `gh` CLI, every time. It writes no log entry and caches
// nothing.
//
// Exports:
//   RESULTS
//   checkDelivery({ cwd, projectRoot, frontmatter, env, timeoutMs })
//        → { result, delivered, branch, head, checkout, tree_clean, upstream,
//            remote, remote_head, pushed, pull_request, ci, reasons }
//   waitForDelivery(options, { waitSeconds, pollMs, graceMs, sleep })
//   gateDecision(check, deliveryPolicy)     → { ok, reason }
//   stopGate({ cwd, env, timeoutMs })       → { fire, capped, id, attempt, message }
//   STOP_GATE_MAX_ASKS
//
// The six results, in the order they are decided:
//   no-remote      the repository has no remote: delivery does not apply
//   not-pushed     uncommitted work in the branch's checkout, or the branch
//                  tip is not the remote's, or no pull request exists for it
//   cannot-verify  the remote could not be reached, or gh is missing, not
//                  signed in or failed: nothing is assumed either way
//   ci-failed      a check on the tip failed, was cancelled or timed out
//   ci-pending     a check on the tip has not finished, or the pull request
//                  has not picked the tip up yet
//   delivered      everything above holds
//
// A pull request that was merged with the branch tip as its head counts as
// pushed even when the remote branch has since been deleted.
//
// THE STOP GATE (C4). stopGate() answers "should this stop be held back?"
// for the Stop hook of either runtime. It fires only when ALL of these hold:
//   1. the checkout the session is in is on a named branch B;
//   2. that checkout has a mission file under .planning/missions/review/
//      whose workspace.branch is B and which has no merge record: the
//      mission was moved to review on its own branch and is not merged;
//   3. the policy at the mission's merge-base asks for delivery
//      (delivery.require_pushed or delivery.require_ci_green);
//   4. the live check says not-pushed, ci-pending or ci-failed
//      (ci-* only when require_ci_green);
//   5. it has fired fewer than STOP_GATE_MAX_ASKS times for this mission.
// A mission in doing/, a session on the integration branch, a merged
// mission, a project with no delivery policy, "no remote" and "cannot
// verify" never hold a stop back. After the cap the stop goes through once
// with a "needs the owner" message, and later stops are silent. The count
// lives in the repository's git directory (<git-common-dir>/dos-apes/
// delivery-stop/<id>.json), not in the work tree, so keeping it never makes
// the tree dirty. It is removed when the mission is delivered.
//
// Zero npm dependencies.
//

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const reviewPolicy = require("./review-policy.js");
const parser = require("./mission-parser.js");
const { resolveBinary, spawnBinary } = require("../scripts/codex-providers.js");

const RESULTS = Object.freeze(["delivered", "not-pushed", "ci-pending", "ci-failed", "no-remote", "cannot-verify"]);
const STOP_GATE_MAX_ASKS = 3;
const DEFAULT_TIMEOUT_MS = 30000;
const BRANCH_RE = /^[A-Za-z0-9._/-]+$/;
const PR_FIELDS = "number,url,state,headRefOid,statusCheckRollup";

const FAILED_STATES = Object.freeze([
  "FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "STALE",
]);
const GREEN_STATES = Object.freeze(["SUCCESS", "NEUTRAL", "SKIPPED"]);

function git(cwd, args, { timeoutMs = DEFAULT_TIMEOUT_MS, env } = {}) {
  const r = spawnSync("git", args, {
    cwd, encoding: "utf8", windowsHide: true, timeout: timeoutMs,
    env: { ...(env || process.env), GIT_TERMINAL_PROMPT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  return { ok: !r.error && r.status === 0, stdout: r.stdout || "", stderr: r.stderr || (r.error ? r.error.message : "") };
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const oneLine = (s) => String(s).replace(/\s+/g, " ").trim();

// The checkout a branch is checked out in, or null.
function checkoutOf(cwd, branch) {
  const r = git(cwd, ["worktree", "list", "--porcelain"]);
  if (!r.ok) return null;
  let current = null;
  for (const line of r.stdout.split(/\r?\n/)) {
    if (line.startsWith("worktree ")) current = line.slice("worktree ".length);
    else if (line === `branch refs/heads/${branch}` && current) return current;
  }
  return null;
}

// One check of a GitHub check rollup entry: "failed" | "pending" | "green".
function classifyCheck(entry) {
  if (!isObject(entry)) return "pending";
  // A commit status has `state`; a check run has `status` and `conclusion`.
  const state = String(entry.state || "").toUpperCase();
  const status = String(entry.status || "").toUpperCase();
  const conclusion = String(entry.conclusion || "").toUpperCase();
  if (state) {
    if (FAILED_STATES.includes(state)) return "failed";
    return GREEN_STATES.includes(state) ? "green" : "pending";
  }
  if (status && status !== "COMPLETED") return "pending";
  if (FAILED_STATES.includes(conclusion)) return "failed";
  return GREEN_STATES.includes(conclusion) ? "green" : "pending";
}

const checkName = (entry) => oneLine((entry && (entry.name || entry.context || entry.workflowName)) || "(unnamed check)");

// Ask gh for the pull requests of `branch`. { ok: true, prs } | { ok: false, why }.
function listPullRequests({ cwd, branch, env, timeoutMs }) {
  const name = (env && env.DOS_APES_GH) || "gh";
  const binary = resolveBinary([name], { env });
  if (!binary.found) {
    return { ok: false, why: `the GitHub CLI (${name}) is not installed or not on PATH` };
  }
  const run = spawnBinary(
    binary,
    ["pr", "list", "--head", branch, "--state", "all", "--json", PR_FIELDS, "--limit", "20"],
    { cwd, env, timeout: timeoutMs, input: "" }
  );
  if (run.unsafeArg !== undefined) return { ok: false, why: `the branch name cannot be passed to ${name} safely` };
  const r = run.result;
  if (r.error) return { ok: false, why: `${name} could not be run: ${r.error.message}` };
  if (r.status !== 0) {
    const detail = oneLine(r.stderr || r.stdout || "").slice(0, 300);
    return { ok: false, why: `${name} exited ${r.status}${detail ? `: ${detail}` : ""} (not signed in? run \`gh auth login\`)` };
  }
  try {
    const parsed = JSON.parse(String(r.stdout).trim() || "[]");
    if (!Array.isArray(parsed)) throw new Error("not a list");
    return { ok: true, prs: parsed.filter(isObject) };
  } catch (err) {
    return { ok: false, why: `${name} did not return a list of pull requests (${err.message})` };
  }
}

function pickPullRequest(prs, head) {
  const state = (p) => String(p.state || "").toUpperCase();
  return (
    prs.find((p) => state(p) === "OPEN") ||
    prs.find((p) => state(p) === "MERGED" && p.headRefOid === head) ||
    prs.find((p) => state(p) === "MERGED") ||
    null
  );
}

function checkDelivery({ cwd, projectRoot, frontmatter, env = process.env, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const fm = frontmatter || {};
  const out = {
    result: "cannot-verify",
    delivered: false,
    branch: null,
    head: null,
    checkout: null,
    tree_clean: null,
    upstream: null,
    remote: null,
    remote_head: null,
    pushed: false,
    pull_request: null,
    ci: { state: "unknown", total: 0, failed: [], pending: [] },
    reasons: [],
  };
  const done = (result, reason) => {
    if (reason) out.reasons.push(reason);
    out.result = result;
    out.delivered = result === "delivered";
    return out;
  };
  const gitOpts = { timeoutMs, env };

  // ── The branch and its tip ──
  const declared = isObject(fm.workspace) ? fm.workspace.branch : undefined;
  if (typeof declared === "string" && BRANCH_RE.test(declared) && !declared.startsWith("-")) {
    out.branch = declared;
  } else {
    const current = git(cwd, ["branch", "--show-current"], gitOpts);
    out.branch = current.ok ? current.stdout.trim() || null : null;
  }

  const remotes = git(cwd, ["remote"], gitOpts);
  const remoteNames = remotes.ok ? remotes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
  if (remoteNames.length === 0) {
    return done("no-remote", "this repository has no remote: there is nowhere to push and no CI to wait for");
  }
  if (!out.branch) {
    return done("cannot-verify", "the checkout is not on a branch and the mission names none (workspace.branch)");
  }

  const tip = git(cwd, ["rev-parse", "--verify", "--quiet", `refs/heads/${out.branch}^{commit}`], gitOpts);
  if (tip.ok) {
    out.head = tip.stdout.trim();
  } else if (isObject(fm.merge) && typeof fm.merge.branch_tip === "string" && /^[0-9a-f]{40,64}$/.test(fm.merge.branch_tip)) {
    out.head = fm.merge.branch_tip; // the local branch is gone after a merge
  }

  // ── Uncommitted work, in the checkout that has the branch ──
  out.checkout = checkoutOf(cwd, out.branch);
  if (out.checkout) {
    const status = git(out.checkout, ["status", "--porcelain"], gitOpts);
    if (status.ok) {
      const dirty = status.stdout.split(/\r?\n/).filter(Boolean);
      out.tree_clean = dirty.length === 0;
      if (!out.tree_clean) {
        return done("not-pushed",
          `uncommitted work in ${out.checkout}: ${dirty.length} path(s), first ${oneLine(dirty[0])}`);
      }
    }
  }
  if (!out.head) {
    return done("cannot-verify", `the branch ${out.branch} does not exist locally and the mission records no merged tip`);
  }

  // ── The remote ──
  const configured = git(cwd, ["config", "--get", `branch.${out.branch}.remote`], gitOpts);
  const configuredRemote = configured.ok ? configured.stdout.trim() : "";
  out.remote = remoteNames.includes(configuredRemote)
    ? configuredRemote
    : (remoteNames.includes("origin") ? "origin" : remoteNames[0]);
  const up = git(cwd, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", `${out.branch}@{upstream}`], gitOpts);
  out.upstream = up.ok ? up.stdout.trim() || null : null;

  const ls = git(cwd, ["ls-remote", "--heads", out.remote, `refs/heads/${out.branch}`], gitOpts);
  let remoteKnown = false;
  if (ls.ok) {
    remoteKnown = true;
    const m = /^([0-9a-f]{40,64})\s/m.exec(ls.stdout);
    out.remote_head = m ? m[1] : null;
  }

  // ── The pull request (also settles "pushed" for a merged branch) ──
  const listed = listPullRequests({ cwd: out.checkout || cwd, branch: out.branch, env, timeoutMs });
  const pr = listed.ok ? pickPullRequest(listed.prs, out.head) : null;
  if (pr) {
    out.pull_request = { number: pr.number, url: pr.url, state: String(pr.state || "").toUpperCase(), head: pr.headRefOid };
  }
  const mergedAtHead = Boolean(pr) && out.pull_request.state === "MERGED" && pr.headRefOid === out.head;

  out.pushed = out.remote_head === out.head || mergedAtHead;
  if (!out.pushed) {
    if (!remoteKnown) {
      return done("cannot-verify", `the remote ${out.remote} could not be reached: ${oneLine(ls.stderr).slice(0, 300)}`);
    }
    if (out.remote_head === null) {
      return done("not-pushed", `the branch ${out.branch} is not on ${out.remote}: push it (git push -u ${out.remote} HEAD)`);
    }
    return done("not-pushed",
      `${out.remote}/${out.branch} is at ${out.remote_head.slice(0, 12)} but the local branch is at ` +
      `${out.head.slice(0, 12)}: there are commits to push`);
  }
  if (!out.upstream && !mergedAtHead) {
    out.reasons.push(`the branch has no upstream set (git push -u ${out.remote} HEAD sets it); the remote tip does match`);
  }

  if (!listed.ok) return done("cannot-verify", `the pull request and CI could not be checked: ${listed.why}`);
  if (!pr) {
    return done("not-pushed", `no pull request exists for ${out.branch}: open one (gh pr create --fill)`);
  }

  // ── CI on the tip ──
  if (pr.headRefOid !== out.head) {
    out.ci.state = "pending";
    return done("ci-pending",
      `pull request #${pr.number} is at ${String(pr.headRefOid).slice(0, 12)}, not yet at the pushed tip ${out.head.slice(0, 12)}`);
  }
  const rollup = Array.isArray(pr.statusCheckRollup) ? pr.statusCheckRollup : [];
  out.ci.total = rollup.length;
  for (const entry of rollup) {
    const c = classifyCheck(entry);
    if (c === "failed") out.ci.failed.push(checkName(entry));
    else if (c === "pending") out.ci.pending.push(checkName(entry));
  }
  if (out.ci.failed.length > 0) {
    out.ci.state = "failed";
    return done("ci-failed", `CI failed on ${out.head.slice(0, 12)}: ${out.ci.failed.join(", ")}`);
  }
  if (out.ci.pending.length > 0) {
    out.ci.state = "pending";
    return done("ci-pending", `CI has not finished on ${out.head.slice(0, 12)}: ${out.ci.pending.join(", ")}`);
  }
  if (rollup.length === 0) {
    out.ci.state = "none";
    return done("delivered", `no CI check is reported for pull request #${pr.number}`);
  }
  out.ci.state = "green";
  return done("delivered");
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Poll while CI is pending, for at most waitSeconds. A pull request with no
// check reported yet is polled for a short grace period first: checks take a
// few seconds to register after a push.
function waitForDelivery(options, { waitSeconds = 0, pollMs = 10000, graceMs = 30000, sleep = sleepSync } = {}) {
  let check = checkDelivery(options);
  // The wait is counted from the end of the first check, so a slow first
  // check cannot use up the whole wait before anything is polled.
  const started = Date.now();
  const deadline = started + Math.max(0, waitSeconds) * 1000;
  for (;;) {
    const noChecksYet = check.result === "delivered" && check.ci.state === "none" &&
      Date.now() - started < Math.min(graceMs, waitSeconds * 1000);
    if (check.result !== "ci-pending" && !noChecksYet) return check;
    const left = deadline - Date.now();
    if (left <= 0) return check;
    sleep(Math.min(pollMs, left));
    check = checkDelivery(options);
  }
}

// Does `check` satisfy the delivery policy? { ok, reason }.
function gateDecision(check, deliveryPolicy) {
  const policy = deliveryPolicy || {};
  const why = check.reasons.length > 0 ? check.reasons.join("; ") : check.result;
  if (!policy.require_pushed && !policy.require_ci_green) return { ok: true, reason: "the policy asks for no delivery check" };
  switch (check.result) {
    case "delivered":
      return { ok: true, reason: "delivered" };
    case "no-remote":
      return { ok: true, reason: `delivery check not applicable: ${why}` };
    case "cannot-verify":
      return {
        ok: false,
        reason:
          `delivery cannot be verified (${why}). Install the GitHub CLI and sign in (\`gh auth login\`), make ` +
          "sure the remote is reachable, then try again; or the owner turns the requirement off in " +
          `${reviewPolicy.POLICY_REL_PATH} (delivery.require_pushed / delivery.require_ci_green) on the integration branch`,
      };
    case "not-pushed":
      return { ok: false, reason: `the work is not delivered (not pushed): ${why}` };
    case "ci-pending":
    case "ci-failed":
      if (!policy.require_ci_green) return { ok: true, reason: `pushed; CI is not required by the policy (${check.result})` };
      return {
        ok: false,
        reason: `the work is not delivered (${check.result === "ci-failed" ? "CI failed" : "CI pending"}): ${why}`,
      };
    default:
      return { ok: false, reason: `unknown delivery result ${JSON.stringify(check.result)}` };
  }
}

// ─── The stop gate ──────────────────────────────────────────────────────────

function counterFile(cwd, id) {
  const r = git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (!r.ok || !r.stdout.trim()) return null;
  return path.join(r.stdout.trim(), "dos-apes", "delivery-stop", `${id}.json`);
}

function readCount(file) {
  try {
    const n = JSON.parse(fs.readFileSync(file, "utf8")).count;
    return Number.isInteger(n) && n >= 0 ? n : 0;
  } catch (_) {
    return 0;
  }
}

function writeCount(file, count) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ count, at: new Date().toISOString() }) + "\n");
    return true;
  } catch (_) {
    return false;
  }
}

// The mission in review/ whose branch is the one this checkout is on.
function missionInReviewOn(root, branch) {
  const dir = path.join(root, ".planning", "missions", "review");
  let names;
  try {
    names = fs.readdirSync(dir).filter((n) => /^M-\d{4}.*\.md$/.test(n)).sort();
  } catch (_) {
    return null;
  }
  for (const name of names) {
    try {
      const { frontmatter } = parser.parseFrontmatter(fs.readFileSync(path.join(dir, name), "utf8"));
      if (!isObject(frontmatter) || !isObject(frontmatter.workspace)) continue;
      if (frontmatter.workspace.branch !== branch) continue;
      if (frontmatter.merge !== undefined && frontmatter.merge !== null) continue;
      if (typeof frontmatter.id !== "string" || !/^M-\d{4}$/.test(frontmatter.id)) continue;
      return { id: frontmatter.id, frontmatter };
    } catch (_) {
      /* an unreadable mission file never holds a stop back */
    }
  }
  return null;
}

const QUIET = Object.freeze({ fire: false, capped: false, id: null, attempt: 0, message: "" });

function stopGate({ cwd, env = process.env, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const top = git(cwd, ["rev-parse", "--show-toplevel"]);
  if (!top.ok) return QUIET;
  const root = top.stdout.trim();
  const current = git(root, ["branch", "--show-current"]);
  const branch = current.ok ? current.stdout.trim() : "";
  if (!branch) return QUIET;

  const mission = missionInReviewOn(root, branch);
  if (!mission) return QUIET;

  const projectRoot = reviewPolicy.projectRootOf(root);
  const loaded = reviewPolicy.loadPolicyFor({ cwd: root, projectRoot, head: `refs/heads/${branch}` });
  const delivery = loaded.policy.delivery;
  // A policy that could not be read is not a reason to hold a stop back.
  if (loaded.source !== "base" || (!delivery.require_pushed && !delivery.require_ci_green)) return QUIET;

  const check = checkDelivery({ cwd: root, projectRoot, frontmatter: mission.frontmatter, env, timeoutMs });
  const file = counterFile(root, mission.id);
  const decision = gateDecision(check, delivery);
  if (decision.ok || check.result === "cannot-verify") {
    if (check.result === "delivered" && file) {
      try { fs.rmSync(file, { force: true }); } catch (_) { /* nothing to remove */ }
    }
    return QUIET;
  }
  // Without somewhere to count, never hold a stop back: an uncounted gate
  // could loop.
  if (!file) return QUIET;

  const asked = readCount(file);
  const state = `${check.result}: ${check.reasons.join("; ")}`;
  if (asked >= STOP_GATE_MAX_ASKS) {
    if (asked > STOP_GATE_MAX_ASKS) return { ...QUIET, id: mission.id };
    writeCount(file, asked + 1); // said once; later stops are silent
    return {
      fire: false,
      capped: true,
      id: mission.id,
      attempt: asked,
      message:
        `Delivery of ${mission.id} is still incomplete after ${STOP_GATE_MAX_ASKS} reminders (${state}). ` +
        "This needs the owner.",
    };
  }
  if (!writeCount(file, asked + 1)) return QUIET;
  return {
    fire: true,
    capped: false,
    id: mission.id,
    attempt: asked + 1,
    message:
      `${mission.id} is in review but its delivery is not complete (${state}). Finish delivery before stopping ` +
      `(reminder ${asked + 1} of ${STOP_GATE_MAX_ASKS}): commit any remaining work, push the branch ` +
      `(git push -u origin HEAD), open a pull request if there is none (gh pr create --fill), then run ` +
      `node scripts/check-delivery.js ${mission.id} --wait 900 and fix what it reports. If it cannot be ` +
      "finished, say so plainly: it then needs the owner.",
  };
}

module.exports = {
  RESULTS,
  STOP_GATE_MAX_ASKS,
  checkDelivery,
  waitForDelivery,
  gateDecision,
  stopGate,
  classifyCheck,
};
