---
id: M-0020
schema_version: 2
title: Review policy, escalation, delivery gate
state: done
created: 2026-12-12
updated: 2026-12-13
workspace:
  branch: feat/m-0020-review-policy-escalation-delivery-gate
  worktree: .worktrees/M-0020
merge:
  merged: true
  commit: 307196086a62b1d51e7e47c6ee0044a81188e8b4
  branch_tip: 19d3a148a38e3459a123bf688fdf5155f6a6c6b5
  integration_branch: main
  merged_at: 2026-12-13T16:13:51.553Z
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

- [x] K: M-0019 closeout. recordMerge("M-0019", { commit: "a241335" }) on
      root _planning/missions; on success the reviewer confirmation is
      appended verbatim and M-0019 moves review -> done; a refusal is recorded
      verbatim and M-0019 stays in review/.
- [x] G0: agy probes for Stop "continue", PostToolUse and approval decisions;
      verdicts from sentinel files and hook logs; JSON summary under
      _planning/, labelled with the OS.
- [x] A1: codex.findings_by_severity and codex.advisory_findings on every
      review state; unresolved_findings unchanged; the loop summary lists
      every non-blocking finding; the packet summary has a follow-ups section.
- [x] A2: a product-neutral "Blocking bar" section in the default review
      prompt, before the severity definitions.
- [x] A3: tests for A1 and A2.
- [x] B1: .dos-apes/review-policy.json, written if absent, read from the
      merge-base; hard-coded escalation paths derived from the installer.
- [x] B2: scripts/escalation-check.js, deterministic, exit 0/3/1/2.
- [x] B3: scripts/adjudicate-delegate.js with its refusals, one ruling of
      four, model disputes referred to the owner.
- [x] B4: delegated_adjudication record, done gate, evidence packet line.
- [x] B5: tests as listed in the brief.
- [x] C1: scripts/check-delivery.js with six distinct results and --wait.
- [x] C2: apes-build Step 5 pushes, opens a pull request and checks delivery.
- [x] C3: the done gate runs the live check when the base policy asks.
- [x] C4: a Stop gate built to the G0 evidence, capped at 3 per mission.
- [x] C5: tests for each delivery result, the gate and the stop gate.
- [x] D: agy approval prompts for exactly two commands, by a measured or
      documented mechanism, or documentation only.
- [x] E: evidence dedupe by sha256 and the two size caps, with the cause of
      repeated commits established and reported.
- [x] F: project-config.json "language" and one brain-file line.
- [x] P: docs, CHANGELOG [4.4.0], version bump, tests wired, tarball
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

### 2026-12-12 20:20
builder (Claude Code session). All parts built on feat/m-0020-review-policy-escalation-delivery-gate, K through P, plus the maintainer addendum (runtime-neutral description).

- Acceptance: every box is ticked with these qualifications, all in _planning/M-0020-gate-report.md under "Flagged": A1 stores the severity counts as flat codex.findings_* fields, not a nested findings_by_severity; D is documentation only (no mechanism could be measured); B, C, F and P each have fix commits beyond one commit per part.
- Evidence: npm test exit 0 on 264920f, 32 suites (four earlier attempts failed and were fixed; see the report, item 17). Tarball built and inspected at 264920f, then deleted.
- P is complete only once the branch is pushed, the pull request is open and CI has been watched; that follows this commit and its result is reported in the pull request, not here.
- Not done, by the brief: merge, tag, publish.

### 2026-12-12 21:22
builder (Claude Code session). After the first push (PR #38): CodeQL raised one high alert and an automated security review found that a branch naming itself the integration branch got an empty diff and its own policy. Both reproduced and fixed in ebba5f3 and bbf2a81. npm test exit 0 on bbf2a81, 32 suites; tarball rebuilt and inspected there. Details: _planning/M-0020-gate-report.md, "After the first push".

### 2026-12-13 16:13
2026-12-13 Reviewer confirmation (CPO review, Claude Desktop; approved by Allen).
Merged as 3071960, PR #38. Published as 4.4.0; registry tarball checked: 108 files, no CR
bytes. Known limit carried forward: the integration branch name is read from the checkout.
