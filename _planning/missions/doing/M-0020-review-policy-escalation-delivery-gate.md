---
id: M-0020
schema_version: 2
title: Review policy, escalation, delivery gate
state: doing
created: 2026-12-12
updated: 2026-12-12
workspace:
  branch: feat/m-0020-review-policy-escalation-delivery-gate
  worktree: .worktrees/M-0020
---

## Context

Target 4.4.0. Follow-up to M-0019 (4.3.0, merged as a241335, PR #37).
Source: field notes from eight missions of a product built on 4.3.0 with
--runtime agy, plus that product's owner-approved review policy and
adjudicator script, which this mission generalizes.

Facts verified by the CPO on main (a241335, v4.3.0):

- codex-review.js countUnresolvedFindings counts only high and critical. The
  loop sets unresolved_findings to 0 whenever the state is "accepted". The
  default prompt allows "accept" with low/medium findings, so an accepted
  review can carry findings that neither the summary nor the mission
  frontmatter shows.
- framework/templates/codex-review-prompt.md defines severities but has no
  test for whether a finding matters to a user.
- The only adjudication the framework knows is human_adjudication, valid only
  for a partial-success verdict. Schema version is 2.
- apes-build Step 5 ends at "mission-cli.js move <id> review" plus a commit.
  Nothing tells any runtime to push the branch or open a pull request.
- The installer writes no permission or allow rules for agy.
- guard-evidence-files.sh protects verification.jsonl and verification/ only.
  The evidence packet has no size limit and no duplicate detection.
- No language rule exists in the brain-file template.
- Never observed live under real agy on any OS: a Stop hook "continue", and
  any PostToolUse hook firing (parked in M-0017).

## Acceptance

- [ ] K: M-0019 closeout. recordMerge("M-0019", { commit: "a241335" }) on
      root _planning/missions; on success the reviewer confirmation is
      appended verbatim and M-0019 moves review -> done; a refusal is recorded
      verbatim and M-0019 stays in review/.
- [ ] G0: agy probes for Stop "continue", PostToolUse and approval decisions;
      verdicts from sentinel files and hook logs; JSON summary under
      _planning/, labelled with the OS.
- [ ] A1: codex.findings_by_severity and codex.advisory_findings on every
      review state; unresolved_findings unchanged; the loop summary lists
      every non-blocking finding; the packet summary has a follow-ups section.
- [ ] A2: a product-neutral "Blocking bar" section in the default review
      prompt, before the severity definitions.
- [ ] A3: tests for A1 and A2.
- [ ] B1: .dos-apes/review-policy.json, written if absent, read from the
      merge-base; hard-coded escalation paths derived from the installer.
- [ ] B2: scripts/escalation-check.js, deterministic, exit 0/3/1/2.
- [ ] B3: scripts/adjudicate-delegate.js with its refusals, one ruling of
      four, model disputes referred to the owner.
- [ ] B4: delegated_adjudication record, done gate, evidence packet line.
- [ ] B5: tests as listed in the brief.
- [ ] C1: scripts/check-delivery.js with six distinct results and --wait.
- [ ] C2: apes-build Step 5 pushes, opens a pull request and checks delivery.
- [ ] C3: the done gate runs the live check when the base policy asks.
- [ ] C4: a Stop gate built to the G0 evidence, capped at 3 per mission.
- [ ] C5: tests for each delivery result, the gate and the stop gate.
- [ ] D: agy approval prompts for exactly two commands, by a measured or
      documented mechanism, or documentation only.
- [ ] E: evidence dedupe by sha256 and the two size caps, with the cause of
      repeated commits established and reported.
- [ ] F: project-config.json "language" and one brain-file line.
- [ ] P: docs, CHANGELOG [4.4.0], version bump, tests wired, tarball
      inspected, gate report, branch pushed, pull request opened, CI watched.

## Implementation notes

Order: Step 0, Step 1, K, G0, A, B, C, D, E, F, P. One commit per part.
Red-first TDD. Zero npm dependencies. Every new shipped script is in
package.json files; nothing under tools/ ships.

## Out of scope

- The spec challenger, acceptance criteria that name their proof, and a
  decision-basis field (next mission).
- A merge queue, run records and an improvement log, replay benchmarks,
  issue intake.
- Stack presets and a mobile verification level.
- A delegate that can accept an "exhausted" review.
- The follow-ups parked in M-0017 and M-0019, except the two G0 measures.
- Merging, pushing to main, tagging, publishing, npm deprecate.

## Workpad

<!-- Append timestamped entries; do not delete prior entries. -->
