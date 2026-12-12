"use strict";
//
// mission-schema.js — frozen constants and validation/migration helpers for
// mission frontmatter. Single source of truth for schema versioning.
//
// Exports:
//   CURRENT_SCHEMA_VERSION   — integer; bump when adding a migration
//   STATES                   — frozen array of valid state names
//   LEVEL_IDS                — frozen array of valid verification level IDs
//   CODEX_VERDICTS           — frozen array of valid codex.last_verdict values
//   VERDICT_TO_LAST_VERDICT  — frozen map: single-shot verdict → last_verdict
//   validateFrontmatter(fm)  → { valid, errors }
//   validateMergeBlock(merge, errors) — pushes problems with a `merge` block
//   migrateFrontmatter(fm)   → migrated frontmatter (idempotent; v1 → v2)
//
// Zero dependencies. No I/O.
//

// ─── Schema version ─────────────────────────────────────────────────────────
//
// Every mission carries an implicit (or explicit) schema_version field.
// Missions written before versioning are treated as version 1. Bump this
// constant in lockstep with adding a migration step in migrateFrontmatter.

const CURRENT_SCHEMA_VERSION = 2;

// ─── Enumerations ───────────────────────────────────────────────────────────

const STATES = Object.freeze(["todo", "doing", "review", "done", "canceled"]);

const LEVEL_IDS = Object.freeze([
  "L0",
  "L0.5",
  "L1",
  "L1.5",
  "L2",
  "L2.5",
  "L3",
  "L4",
  "L5",
  "L6",
  "L7",
  "L8",
]);

// Terminal verdicts emitted by the L8 (Codex adversarial review) loop. Stored
// on the mission's `codex.last_verdict` so the gate can reason about whether
// a review→done transition is allowed.
const CODEX_VERDICTS = Object.freeze([
  "none", // no L8 run yet
  "accepted", // reviewer signed off
  "partial-success", // accepted with caveats; non-blocking findings
  "findings-reported", // findings exist; resolution pending
  "exhausted", // hit max_rounds without convergence
  "no-progress", // loop terminated due to lack of forward progress
  "skipped", // explicitly skipped (e.g., not required for this mission)
]);

// The only reviewer verdict a human may adjudicate (M-0007).
//
// `partial-success` means the review RAN TO COMPLETION and left only low/medium
// findings. Every other non-accepted terminal means the review is unfinished —
// `exhausted` hit the budget with critical/high still open, `no-progress` stalled,
// `skipped` never ran, `findings-reported` reported without resolving. Unfinished
// is not the same as finished-with-acceptable-residue, and adjudication is only
// for the second.
const ADJUDICABLE_VERDICT = "partial-success";

// Single-shot reviewer verdict (codex-review.js output) → codex.last_verdict.
// Lives here, beside CODEX_VERDICTS, so the mapping and the enumeration it
// targets cannot drift apart (M-0011 AC-5). codex-review.js re-exports it.
const VERDICT_TO_LAST_VERDICT = Object.freeze({
  accept: "accepted",
  revise: "findings-reported",
  reject: "findings-reported",
});

// Optional counts on the codex block, by severity, from the final review
// (M-0020 A1). advisory_findings is medium + low.
const CODEX_COUNT_FIELDS = Object.freeze([
  "findings_critical",
  "findings_high",
  "findings_medium",
  "findings_low",
  "advisory_findings",
]);

const REQUIRED_FIELDS = Object.freeze([
  "id",
  "title",
  "state",
  "created",
  "updated",
]);
const MISSION_ID_REGEX = /^M-\d{4}$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
// Accepts the JS toISOString() form plus shorter variants without ms / TZ.
const ISO_DATETIME_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/;

// ─── Validation ─────────────────────────────────────────────────────────────

// Surface every problem at once instead of throwing on the first one — a
// reviewer reading the error list should see all the gaps in a single pass.
function validateFrontmatter(fm) {
  const errors = [];
  if (!fm || typeof fm !== "object" || Array.isArray(fm)) {
    return { valid: false, errors: ["frontmatter must be a plain object"] };
  }

  for (const key of REQUIRED_FIELDS) {
    if (fm[key] === undefined || fm[key] === null || fm[key] === "") {
      errors.push(`missing required field: ${key}`);
    }
  }

  if (fm.id !== undefined && fm.id !== null && fm.id !== "") {
    if (typeof fm.id !== "string" || !MISSION_ID_REGEX.test(fm.id)) {
      errors.push(
        `invalid id "${fm.id}" — must match M-NNNN (exactly four digits)`,
      );
    }
  }

  if (fm.state !== undefined && fm.state !== null && fm.state !== "") {
    if (!STATES.includes(fm.state)) {
      errors.push(
        `invalid state "${fm.state}" — must be one of: ${STATES.join(", ")}`,
      );
    }
  }

  for (const dateField of ["created", "updated"]) {
    const v = fm[dateField];
    if (v !== undefined && v !== null && v !== "") {
      if (typeof v !== "string" || !ISO_DATE_REGEX.test(v)) {
        errors.push(
          `${dateField} must be an ISO date (YYYY-MM-DD), got "${v}"`,
        );
      }
    }
  }

  if (fm.priority !== undefined && fm.priority !== null) {
    if (!Number.isInteger(fm.priority) || fm.priority < 1 || fm.priority > 5) {
      errors.push(
        `priority must be an integer between 1 and 5, got ${JSON.stringify(fm.priority)}`,
      );
    }
  }

  if (fm.depends_on !== undefined && fm.depends_on !== null) {
    if (!Array.isArray(fm.depends_on)) {
      errors.push("depends_on must be an array of mission IDs");
    } else {
      for (const dep of fm.depends_on) {
        if (typeof dep !== "string" || !MISSION_ID_REGEX.test(dep)) {
          errors.push(`invalid mission ID in depends_on: "${dep}"`);
        }
      }
    }
  }

  if (fm.verification !== undefined && fm.verification !== null) {
    if (typeof fm.verification !== "object" || Array.isArray(fm.verification)) {
      errors.push("verification must be an object");
    } else {
      validateLevelArray(
        fm.verification.required_levels,
        "verification.required_levels",
        errors,
      );
      validateLevelArray(
        fm.verification.optional_levels,
        "verification.optional_levels",
        errors,
      );
    }
  }

  if (fm.schema_version !== undefined && fm.schema_version !== null) {
    if (!Number.isInteger(fm.schema_version) || fm.schema_version < 1) {
      errors.push(
        `schema_version must be a positive integer, got ${JSON.stringify(fm.schema_version)}`,
      );
    }
  }

  if (fm.codex !== undefined && fm.codex !== null) {
    validateCodexBlock(fm.codex, errors);
  }

  if (fm.human_adjudication !== undefined && fm.human_adjudication !== null) {
    validateHumanAdjudication(fm.human_adjudication, fm.codex, errors);
  }

  // How many rulings scripts/adjudicate-delegate.js has given for this
  // mission (M-0020 B3). Kept here as well as in the ruling files, so that
  // removing a file does not give the delegate's budget back.
  if (fm.delegate_rulings !== undefined && fm.delegate_rulings !== null) {
    if (!Number.isInteger(fm.delegate_rulings) || fm.delegate_rulings < 0) {
      errors.push(`delegate_rulings must be a non-negative integer, got ${JSON.stringify(fm.delegate_rulings)}`);
    }
  }

  if (fm.delegated_adjudication !== undefined && fm.delegated_adjudication !== null) {
    validateDelegatedAdjudication(fm.delegated_adjudication, fm.codex, errors);
  }

  if (fm.merge !== undefined && fm.merge !== null) {
    validateMergeBlock(fm.merge, errors);
  }

  return { valid: errors.length === 0, errors };
}

// ─── Merge provenance (M-0014 C1) ───────────────────────────────────────────
//
// How a mission left review. Exactly one of two shapes:
//
//   merge:                               merge:
//     merged: true                         merged: false
//     commit: <full object id>             reason: <non-empty text>
//     branch_tip: <full object id>
//     integration_branch: <branch name>
//     merged_at: <ISO 8601 datetime>
//
// The block is optional on a mission; `review -> done` requires a valid one
// (MissionTracker.canTransition). It is written only by
// MissionTracker.recordMerge / recordNoMerge.

const OBJECT_ID_REGEX = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const BRANCH_NAME_REGEX = /^[A-Za-z0-9._/-]+$/;
const MERGED_KEYS = Object.freeze(["merged", "commit", "branch_tip", "integration_branch", "merged_at"]);
const NOT_MERGED_KEYS = Object.freeze(["merged", "reason"]);

function validateMergeBlock(merge, errors) {
  if (typeof merge !== "object" || Array.isArray(merge)) {
    errors.push(`merge must be an object, got ${JSON.stringify(merge)}`);
    return;
  }
  if (typeof merge.merged !== "boolean") {
    errors.push(`merge.merged must be a boolean, got ${JSON.stringify(merge.merged)}`);
    return;
  }

  const allowed = merge.merged ? MERGED_KEYS : NOT_MERGED_KEYS;
  const other = merge.merged ? NOT_MERGED_KEYS : MERGED_KEYS;
  for (const key of Object.keys(merge)) {
    if (allowed.includes(key)) continue;
    if (other.includes(key)) {
      errors.push(`merge.${key} is not allowed when merge.merged is ${merge.merged}`);
    } else {
      errors.push(`merge.${key} is not a recognised key`);
    }
  }

  if (!merge.merged) {
    if (typeof merge.reason !== "string" || merge.reason.trim() === "") {
      errors.push(`merge.reason must be a non-empty string when merge.merged is false, got ${JSON.stringify(merge.reason)}`);
    }
    return;
  }

  for (const key of ["commit", "branch_tip"]) {
    if (typeof merge[key] !== "string" || !OBJECT_ID_REGEX.test(merge[key])) {
      errors.push(`merge.${key} must be a full lowercase hex object id, got ${JSON.stringify(merge[key])}`);
    }
  }
  const ib = merge.integration_branch;
  if (typeof ib !== "string" || !BRANCH_NAME_REGEX.test(ib) || ib.startsWith("-")) {
    errors.push(`merge.integration_branch must be a plain branch name, got ${JSON.stringify(ib)}`);
  }
  if (typeof merge.merged_at !== "string" || !ISO_DATETIME_REGEX.test(merge.merged_at)) {
    errors.push(`merge.merged_at must be an ISO 8601 datetime, got ${JSON.stringify(merge.merged_at)}`);
  }
}

function validateLevelArray(value, fieldName, errors) {
  if (value === undefined || value === null) return;
  if (!Array.isArray(value)) {
    errors.push(`${fieldName} must be an array`);
    return;
  }
  for (const lvl of value) {
    if (!LEVEL_IDS.includes(lvl)) {
      errors.push(
        `invalid level in ${fieldName}: "${lvl}" (valid: ${LEVEL_IDS.join(", ")})`,
      );
    }
  }
}

// Codex (L8) state block — added by L8 the first time it runs, or written
// up-front when a mission opts in via `required: true` / a custom max_rounds.
// All fields are optional; absence is normal for missions that haven't yet
// engaged the adversarial loop.
function validateCodexBlock(codex, errors) {
  if (typeof codex !== "object" || Array.isArray(codex)) {
    errors.push("codex must be an object");
    return;
  }

  if (codex.required !== undefined && typeof codex.required !== "boolean") {
    errors.push(
      `codex.required must be a boolean, got ${JSON.stringify(codex.required)}`,
    );
  }

  if (codex.max_rounds !== undefined) {
    if (!Number.isInteger(codex.max_rounds) || codex.max_rounds < 1) {
      errors.push(
        `codex.max_rounds must be a positive integer, got ${JSON.stringify(codex.max_rounds)}`,
      );
    }
  }

  if (codex.last_verdict !== undefined) {
    if (!CODEX_VERDICTS.includes(codex.last_verdict)) {
      errors.push(
        `invalid codex.last_verdict "${codex.last_verdict}" — must be one of: ${CODEX_VERDICTS.join(", ")}`,
      );
    }
  }

  if (codex.last_review_path !== undefined && codex.last_review_path !== null) {
    if (
      typeof codex.last_review_path !== "string" ||
      codex.last_review_path === ""
    ) {
      errors.push("codex.last_review_path must be a non-empty string when set");
    }
  }

  if (codex.unresolved_findings !== undefined) {
    if (
      !Number.isInteger(codex.unresolved_findings) ||
      codex.unresolved_findings < 0
    ) {
      errors.push(
        `codex.unresolved_findings must be a non-negative integer, got ${JSON.stringify(codex.unresolved_findings)}`,
      );
    }
  }

  // Counts of the final review's findings (M-0020 A1). Additive and optional:
  // flat siblings, because the block is already one level of nesting. They
  // sit beside unresolved_findings and never replace it.
  for (const key of CODEX_COUNT_FIELDS) {
    if (codex[key] === undefined) continue;
    if (!Number.isInteger(codex[key]) || codex[key] < 0) {
      errors.push(
        `codex.${key} must be a non-negative integer, got ${JSON.stringify(codex[key])}`,
      );
    }
  }

  if (codex.last_run_at !== undefined && codex.last_run_at !== null) {
    if (
      typeof codex.last_run_at !== "string" ||
      !ISO_DATETIME_REGEX.test(codex.last_run_at)
    ) {
      errors.push(
        `codex.last_run_at must be an ISO 8601 datetime string, got ${JSON.stringify(codex.last_run_at)}`,
      );
    }
  }
}

// Human adjudication of a non-`accepted` reviewer verdict (M-0007).
//
// TOP-LEVEL, deliberately — a sibling of `codex`, not a field inside it.
//
// Two reasons, and the second is the better one. Mechanically, the frontmatter
// serializer supports one level of nesting, so a block inside `codex` cannot be
// written at all. Semantically, this is not a reviewer field: `codex` holds what
// the machine reviewer reported, and human authority does not belong in the same
// object. Keeping them apart is the whole point of the fix, so the serializer
// constraint pushed the design somewhere better than it started.
//
// This block is ADDITIVE and never replaces a reviewer-reported field. It
// exists because `codex.required: true` previously had exactly three exits when
// the review budget was spent with only low/medium findings left — rewrite the
// verdict, re-roll the review, or bypass the transition — and all three falsify
// the record.
//
// The reviewer's conclusion and the human's disposition are different facts and
// are recorded separately. `last_verdict` stays whatever the reviewer said.
// The adjudication is validated AGAINST THE CURRENT CODEX STATE, not in
// isolation. That cross-check is the whole hardening: without it a record
// written when the verdict was `partial-success` stays schema-valid after the
// review is re-run and returns something worse, and would keep authorizing
// completion. Stale adjudication is the failure mode this guards.
//
// Because `validateFrontmatter` runs on every write AND is re-run by the
// `review → done` gate, these invariants cannot be bypassed by editing the file
// by hand — which is the point. The governed setter is a convenience, not the
// enforcement boundary.
function validateHumanAdjudication(adj, codex, errors) {
  if (typeof adj !== "object" || Array.isArray(adj)) {
    errors.push("human_adjudication must be an object");
    return;
  }

  for (const key of ["actor", "adjudicated_verdict", "rationale_ref"]) {
    if (typeof adj[key] !== "string" || adj[key] === "") {
      errors.push(`human_adjudication.${key} must be a non-empty string`);
    }
  }

  if (typeof adj.at !== "string" || !ISO_DATETIME_REGEX.test(adj.at)) {
    errors.push(
      `human_adjudication.at must be an ISO 8601 datetime string, got ${JSON.stringify(adj.at)}`,
    );
  }

  // ── Only `partial-success` is adjudicable ──────────────────────────────
  //
  // Adjudication accepts disclosed low/medium residual risk after a review that
  // RAN TO COMPLETION. It is not a way to close out `exhausted` (budget hit with
  // critical/high still open), `no-progress` (the fix loop stalled), `skipped`
  // (no review happened), or `findings-reported` (report-only, nothing resolved).
  // Each of those means the review is unfinished, and unfinished is not the same
  // as finished-with-acceptable-residue.
  if (
    adj.adjudicated_verdict !== undefined &&
    adj.adjudicated_verdict !== ADJUDICABLE_VERDICT
  ) {
    errors.push(
      `human_adjudication.adjudicated_verdict must be "${ADJUDICABLE_VERDICT}", got ` +
        `${JSON.stringify(adj.adjudicated_verdict)} — adjudication accepts disclosed low/medium ` +
        `residual risk after a completed review, and is not a way to close an unfinished one`,
    );
  }

  if (adj.no_critical_or_high_remaining !== true) {
    errors.push(
      "human_adjudication.no_critical_or_high_remaining must be exactly true — " +
        "adjudication accepts disclosed low/medium residual risk, never unresolved critical or high findings",
    );
  }

  if (
    !Array.isArray(adj.accepted_obligations) ||
    adj.accepted_obligations.length === 0
  ) {
    errors.push(
      "human_adjudication.accepted_obligations must be a non-empty array — " +
        "accepting residual risk requires naming what is being accepted",
    );
  } else if (
    !adj.accepted_obligations.every((o) => typeof o === "string" && o !== "")
  ) {
    errors.push(
      "human_adjudication.accepted_obligations entries must be non-empty strings",
    );
  }

  // ── Severity distribution ──────────────────────────────────────────────
  //
  // M-0007 requires the record to carry the severity distribution of the
  // remaining findings, not just a total. It is expressed as flat sibling counts
  // rather than a nested object because the frontmatter serializer supports one
  // level of nesting and `human_adjudication` already occupies it.
  //
  // Requiring low + medium to account for the WHOLE total is what makes
  // `no_critical_or_high_remaining` mechanical rather than a self-assertion: the
  // total is cross-checked against the reviewer's own count below, so any
  // critical or high finding would leave the distribution unable to balance.
  const counts = {};
  for (const key of [
    "remaining_findings",
    "remaining_low",
    "remaining_medium",
  ]) {
    const v = adj[key];
    if (!Number.isInteger(v) || v < 0) {
      errors.push(
        `human_adjudication.${key} must be a non-negative integer, got ${JSON.stringify(v)}`,
      );
    } else {
      counts[key] = v;
    }
  }

  if (
    counts.remaining_findings !== undefined &&
    counts.remaining_low !== undefined &&
    counts.remaining_medium !== undefined &&
    counts.remaining_low + counts.remaining_medium !== counts.remaining_findings
  ) {
    errors.push(
      `human_adjudication severity distribution does not account for every remaining finding: ` +
        `remaining_low (${counts.remaining_low}) + remaining_medium (${counts.remaining_medium}) ` +
        `!== remaining_findings (${counts.remaining_findings}). Findings that are neither low nor ` +
        `medium cannot be adjudicated.`,
    );
  }

  // ── Cross-checks against the live codex block ──────────────────────────

  if (!codex || typeof codex !== "object" || Array.isArray(codex)) {
    errors.push(
      "human_adjudication requires a codex block — there is no reviewer verdict to adjudicate",
    );
    return;
  }

  // A completed review must actually have happened. Both fields are written by
  // the review loop on terminal, so their absence means no review reached a
  // terminal state for this mission.
  if (typeof codex.last_run_at !== "string" || codex.last_run_at === "") {
    errors.push(
      "human_adjudication requires codex.last_run_at — adjudication presupposes a review that ran",
    );
  }
  if (
    typeof codex.last_review_path !== "string" ||
    codex.last_review_path === ""
  ) {
    errors.push(
      "human_adjudication requires codex.last_review_path — the findings being accepted must be locatable",
    );
  }

  // THE staleness check. If the review is re-run and returns a different
  // verdict, the existing adjudication stops validating and stops unblocking
  // completion, rather than silently outliving the state it was written for.
  if (codex.last_verdict !== adj.adjudicated_verdict) {
    errors.push(
      `human_adjudication is stale: it adjudicates "${adj.adjudicated_verdict}" but the current ` +
        `codex.last_verdict is "${codex.last_verdict}". Re-adjudicate against the current review, ` +
        `or remove the adjudication — never edit the verdict to match it.`,
    );
  }

  // Same staleness argument applied to the count: a re-run that resolves or adds
  // findings must invalidate an adjudication written against the old number.
  if (
    counts.remaining_findings !== undefined &&
    Number.isInteger(codex.unresolved_findings) &&
    codex.unresolved_findings !== counts.remaining_findings
  ) {
    errors.push(
      `human_adjudication is stale: it accepts ${counts.remaining_findings} remaining finding(s) but ` +
        `codex.unresolved_findings is ${codex.unresolved_findings}`,
    );
  }
}

// ─── Delegated adjudication (M-0020 B4) ─────────────────────────────────────
//
// A delegate's acceptance of the low and medium findings a partial-success
// review left open, written only by scripts/adjudicate-delegate.js under a
// policy the owner authorized. It is a separate record from
// human_adjudication and never stands in for one: it names the model that
// ruled, the person whose standing authority it ruled under, the policy file
// that was in force (by sha256) and the ruling file.
//
// The shape is closed. A key this list does not name is an error, so the
// record cannot grow a field that reads like a person's statement.
//
// Like human_adjudication it is checked against the live codex block: it
// accepts a partial-success verdict and nothing else (an exhausted review is
// never accepted), and it stops validating when the review is re-run and the
// verdict or the count moves. Whether it opens the done gate is decided by
// MissionTracker, which also needs the policy mode, the ruling file and the
// escalation check.
const DELEGATED_KEYS = Object.freeze([
  "actor", "authorized_by", "authorized_on", "policy_sha256", "ruling_path",
  "ruling_number", "at", "remaining_low", "remaining_medium", "accepted_obligations",
]);
const SHA256_REGEX = /^[0-9a-f]{64}$/;

function validateDelegatedAdjudication(adj, codex, errors) {
  if (typeof adj !== "object" || Array.isArray(adj)) {
    errors.push("delegated_adjudication must be an object");
    return;
  }
  for (const key of Object.keys(adj)) {
    if (!DELEGATED_KEYS.includes(key)) {
      errors.push(
        `delegated_adjudication.${key} is not a field of the record (allowed: ${DELEGATED_KEYS.join(", ")})`,
      );
    }
  }
  for (const key of ["actor", "authorized_by"]) {
    if (typeof adj[key] !== "string" || adj[key].trim() === "") {
      errors.push(`delegated_adjudication.${key} must be a non-empty string`);
    }
  }
  if (typeof adj.authorized_on !== "string" || !ISO_DATE_REGEX.test(adj.authorized_on)) {
    errors.push(
      `delegated_adjudication.authorized_on must be a date (YYYY-MM-DD), got ${JSON.stringify(adj.authorized_on)}`,
    );
  }
  if (typeof adj.policy_sha256 !== "string" || !SHA256_REGEX.test(adj.policy_sha256)) {
    errors.push("delegated_adjudication.policy_sha256 must be the 64-hex sha256 of the base policy file");
  }
  if (
    typeof adj.ruling_path !== "string" || adj.ruling_path === "" ||
    /^([A-Za-z]:|[\\/])/.test(adj.ruling_path) || adj.ruling_path.split(/[\\/]/).includes("..")
  ) {
    errors.push(
      `delegated_adjudication.ruling_path must be a path inside the project, got ${JSON.stringify(adj.ruling_path)}`,
    );
  }
  if (!Number.isInteger(adj.ruling_number) || adj.ruling_number < 1) {
    errors.push(
      `delegated_adjudication.ruling_number must be a positive integer, got ${JSON.stringify(adj.ruling_number)}`,
    );
  }
  if (typeof adj.at !== "string" || !ISO_DATETIME_REGEX.test(adj.at)) {
    errors.push(
      `delegated_adjudication.at must be an ISO 8601 datetime string, got ${JSON.stringify(adj.at)}`,
    );
  }
  const counts = {};
  for (const key of ["remaining_low", "remaining_medium"]) {
    const v = adj[key];
    if (!Number.isInteger(v) || v < 0) {
      errors.push(`delegated_adjudication.${key} must be a non-negative integer, got ${JSON.stringify(v)}`);
    } else {
      counts[key] = v;
    }
  }
  if (
    !Array.isArray(adj.accepted_obligations) || adj.accepted_obligations.length === 0 ||
    !adj.accepted_obligations.every((o) => typeof o === "string" && o.trim() !== "")
  ) {
    errors.push(
      "delegated_adjudication.accepted_obligations must be a non-empty array of non-empty strings — " +
        "an acceptance with no follow-up named is not a ruling",
    );
  }

  if (!codex || typeof codex !== "object" || Array.isArray(codex)) {
    errors.push("delegated_adjudication requires a codex block — there is no reviewer verdict to adjudicate");
    return;
  }
  if (typeof codex.last_review_path !== "string" || codex.last_review_path === "") {
    errors.push("delegated_adjudication requires codex.last_review_path — the findings being accepted must be locatable");
  }
  if (codex.last_verdict !== ADJUDICABLE_VERDICT) {
    errors.push(
      `delegated_adjudication is stale: a delegate accepts a "${ADJUDICABLE_VERDICT}" review only, but the ` +
        `current codex.last_verdict is "${codex.last_verdict}"`,
    );
  }
  if (
    counts.remaining_low !== undefined && counts.remaining_medium !== undefined &&
    Number.isInteger(codex.unresolved_findings) &&
    counts.remaining_low + counts.remaining_medium !== codex.unresolved_findings
  ) {
    errors.push(
      `delegated_adjudication is stale: it accepts ${counts.remaining_low} low and ${counts.remaining_medium} ` +
        `medium finding(s) but codex.unresolved_findings is ${codex.unresolved_findings}`,
    );
  }
}

// ─── Migration ──────────────────────────────────────────────────────────────
//
// Today this is effectively a no-op: we're at v1 and there are no prior
// versions to migrate from. The shape exists so M-0005 and M-0006 can add
// migration steps without rewriting the call sites.
//
// Contract:
//   - Missing schema_version  → assume v1, set the field, return.
//   - schema_version === CURRENT_SCHEMA_VERSION → return as-is.
//   - schema_version > CURRENT_SCHEMA_VERSION  → throw (caller's tooling
//     is older than the mission file).
//   - schema_version < CURRENT_SCHEMA_VERSION  → step through the
//     migrations array (none today) until the version matches.
//
// Migrations is an ordered list of `{ from, to, migrate(fm) }` records.
// When a v2 ships, append `{ from: 1, to: 2, migrate: ... }`. The loop
// here picks them up automatically.

const MIGRATIONS = Object.freeze([
  // v1 → v2: introduce the Codex (L8) state block. We do NOT add the block
  // itself — missions without Codex stay clean. The block appears only when
  // L8 first runs, or when the mission explicitly opts in. Bumping `updated`
  // marks the file shape as having changed; the deferred-write principle in
  // mission-tracker means the disk file only catches up on the next mutation.
  {
    from: 1,
    to: 2,
    migrate(fm) {
      const today = new Date().toISOString().slice(0, 10);
      return { ...fm, schema_version: 2, updated: today };
    },
  },
]);

function migrateFrontmatter(fm) {
  if (!fm || typeof fm !== "object" || Array.isArray(fm)) {
    throw new Error("migrateFrontmatter: frontmatter must be a plain object");
  }
  let working = { ...fm };

  if (working.schema_version === undefined || working.schema_version === null) {
    working.schema_version = 1;
  } else if (!Number.isInteger(working.schema_version)) {
    throw new Error(
      `migrateFrontmatter: schema_version must be an integer, got ${JSON.stringify(working.schema_version)}`,
    );
  }

  if (working.schema_version > CURRENT_SCHEMA_VERSION) {
    throw new Error(
      `migrateFrontmatter: schema_version ${working.schema_version} is newer than this parser supports ` +
        `(CURRENT_SCHEMA_VERSION=${CURRENT_SCHEMA_VERSION}); upgrade your tooling`,
    );
  }

  while (working.schema_version < CURRENT_SCHEMA_VERSION) {
    const step = MIGRATIONS.find((m) => m.from === working.schema_version);
    if (!step) {
      throw new Error(
        `migrateFrontmatter: no migration registered for schema_version ${working.schema_version} → next`,
      );
    }
    working = step.migrate(working);
    if (working.schema_version !== step.to) {
      throw new Error(
        `migrateFrontmatter: migration ${step.from} → ${step.to} did not set schema_version correctly`,
      );
    }
  }

  return working;
}

module.exports = {
  CURRENT_SCHEMA_VERSION,
  STATES,
  LEVEL_IDS,
  CODEX_VERDICTS,
  CODEX_COUNT_FIELDS,
  ADJUDICABLE_VERDICT,
  VERDICT_TO_LAST_VERDICT,
  validateFrontmatter,
  validateMergeBlock,
  validateDelegatedAdjudication,
  DELEGATED_KEYS,
  migrateFrontmatter,
};
