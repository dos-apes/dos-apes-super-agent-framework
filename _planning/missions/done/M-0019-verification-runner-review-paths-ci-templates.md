---
id: M-0019
schema_version: 2
title: Verification runner, review paths, CI templates
state: done
created: 2026-12-10
updated: 2026-12-12
workspace:
  branch: feat/m-0019-verification-runner-review-paths-ci-templates
  worktree: .worktrees/M-0019
merge:
  merged: true
  commit: a241335f727cd04d17dafe8714d69e26591cf150
  branch_tip: 0542776b82ef41823e59d1d58db8021d20aee994
  integration_branch: main
  merged_at: 2026-12-12T16:40:00.008Z
---

## Context

Target 4.3.0. Follow-up to M-0018 (4.2.1, merged as 04e2340, PR #36).
Source: field feedback from the first product built on --runtime agy
(framework 4.2.1, agy 1.5.26, Node 24, two completed missions).

Facts verified by the CPO on main (04e2340):

- framework/ci/dependency-audit.yml, post-merge-verify.yml and
  weekly-quality.yml all pin node-version '20'.
- weekly-quality.yml runs "npx @anthropic-ai/claude-code -p ..." with
  ANTHROPIC_API_KEY and tells it to read CLAUDE.md. The installer copies it on
  every runtime, including agy-only installs, which have no CLAUDE.md.
- scripts/log-verification.js takes the outcome as an argument: it records
  what the caller claims. Only check-coverage.sh, check-doc-drift.sh,
  check-secrets.sh and codex-review.js write their own entries.
- codex-review-loop.js writes every review to
  .dos-apes/codex-reviews/iteration-N/review.json whatever the mission, so a
  later mission overwrites an earlier mission's codex.last_review_path target.
- evidence-packet.js copies verification.jsonl and the auto-review, not the
  review JSON.
- The installer's --yes still asks "What type of project?" unless
  --greenfield or --brownfield is given; with no stdin it exits 0 having
  installed nothing.

## Acceptance

- [x] K: M-0018 closeout. recordMerge("M-0018", { commit: "04e2340" }) on
      root _planning/missions; on success the reviewer confirmation is
      appended verbatim and M-0018 moves review -> done; a refusal is recorded
      verbatim and M-0018 stays in review/.
- [x] A1: .dos-apes/verification.json maps check names to a level and a
      command; the installer writes it if absent and never overwrites it;
      scripts/verify-run.js <check> accepts only a defined check name and
      refuses a command on its own command line.
- [x] A2: the runner resolves the mission as log-verification.js does, runs
      the command, streams output to the console and to a never-overwritten
      <mission dir>/verification/<level>-<check>-<UTC stamp>.log, appends one
      JSONL entry (source, check, command, exit_code, started_at, ended_at,
      duration_ms, output_path, output_sha256), derives outcome from the exit
      code, exits with it; with no mission it runs, warns, writes no entry.
- [x] A3: every new entry carries source runner | script | manual; entries
      without one are legacy; a check script run through the runner yields
      exactly one entry; log-verification.js stays for skip with a reason.
- [x] A4: evidence-packet.js marks each entry verified or unverified;
      --strict exits non-zero naming each unverified pass; /apes-build runs
      it before review and a strict failure leaves the mission in doing/.
- [x] A5: apes-build, apes-verify and the testing skill run every level
      through verify-run.js; the runner is in allowed-tools and
      settings.json; write tools are denied on **/verification.jsonl and on
      a mission's verification/ directory under both runtimes; the limit is
      documented.
- [x] A6: runner, packet and guard tests as listed in the brief.
- [x] B: per-mission review paths
      (.dos-apes/codex-reviews/<mission-id or adhoc>/<run stamp>/iteration-N/review.json;
      codex-review.js default <mission-id or adhoc>/<stamp>.json);
      last_review_path contract kept, no migration; the packet copies the
      review as codex-review.json or says plainly that it is missing; tests.
- [x] C1: no hard-coded Node version in installed workflows (.nvmrc or
      .node-version, else package.json engines.node, else the installer's
      Node major); the installer prints the choice.
- [x] C2: weekly-quality.yml gated on repository variable
      DOS_APES_WEEKLY_SWEEP == "true", fails first with a clear message on an
      empty ANTHROPIC_API_KEY, carries a cost header, and is installed only
      when the runtime set includes claude.
- [x] C3: current overwrite behavior established and reported; the installer
      never overwrites an existing workflow file and prints the ones skipped.
- [x] C4: dependency-audit.yml and weekly-quality.yml assessed from reading,
      not fixed; parked.
- [x] C5: tests for C1 (three sources), C2 and C3.
- [x] D: --yes with neither --greenfield nor --brownfield chooses without
      asking (rule stated in --help) and prints the choice; a prompt that
      reaches end of input exits 1 with a message; tests for both.
- [x] P: README, testing skill, CHANGELOG [4.3.0] with "Upgrading from
      4.2.x"; 4.3.0; new tests in test:lib; npm test; the packed .tgz
      inspected; M-0019 in review; gate report; branch pushed, PR opened,
      gh pr checks watched on all 4 matrix jobs and CodeQL.

## Implementation notes

- Unattended run from a single brief. The builder may commit on the mission
  branch, push it and open the PR. It may not merge, push to main, tag,
  publish or run npm deprecate.
- Order: K, A, B, C, D, P. One commit per part. Imperative, ASCII-only
  messages.
- Red-first TDD. Zero npm dependencies. allowed-tools-guard.test.js stays
  green by correct frontmatter, never by weakening the test.
- Every ruling in the brief is a fixed fact. Repo evidence that contradicts
  one is flagged in the gate report, not silently reconciled.
- Step 0 ruling (2026-12-10): local main was one commit behind origin/main;
  the maintainer approved git merge --ff-only origin/main in the primary
  checkout. After it main == origin/main == 04e2340 and the tree was clean.

## Out of scope

A dedicated mobile verification level. A weekly sweep that runs on agy.
Repairing dependency-audit.yml or weekly-quality.yml beyond C1 and C2. The
six follow-ups parked in M-0017 and a .gitattributes for user projects.
Merging, tagging, publishing, npm deprecate.

## Workpad

<!-- Append timestamped entries; do not delete prior entries. -->

### 2026-12-10 20:11
Builder report. Parts K, A, B, C, D and P are done, one commit each on feat/m-0019-verification-runner-review-paths-ci-templates.

- npm test: exit 0, 28 suites, 1184 passed, 0 failed (Windows 11, Node 24).
- Tarball 4.3.0 read from the .tgz: 100 files, the two new scripts present, no test files, no _planning/ or tools/, no CR byte. Deleted afterwards.
- C3 finding: the installer overwrote an existing workflow file with a template name. It now keeps it and prints the name.
- C4: dependency-audit.yml cannot succeed as written; weekly-quality.yml can end green only by doing nothing. Not fixed, parked.
- Part D rule: brownfield when a project manifest or a non-empty src/ or app/ exists, else greenfield.
- Flagged items, red-first evidence and the 4.2.1 upgrade notes: _planning/M-0019-gate-report.md.
- Not done by the builder: merge, tag, publish. PR checks are watched after the push; their result is in the PR.

### 2026-12-10 21:34
CPO rulings on PR #37 applied (F1 to F4).

- F1: DOS_APES_VERIFICATION_SOURCE removed. Only a runner entry with a matching output file, and the L8 entry that agrees with the review file at codex.last_review_path, are verified. Level outcomes come from verified entries and skips with a reason. --strict also refuses a level whose latest verified result is fail. The CPO reproduction is now refused and the summary shows L0 fail.
- F2: dependency-audit.yml runs only when DOS_APES_DEPENDENCY_AUDIT is true; header states it is known not to succeed as written. Not repaired.
- F3: CLAUDE.md says a brief that runs end to end lifts the two stop-and-approve rules for its mission; merge, tag and publish stay with the maintainer.
- F4: gate report has "CPO rulings 2026-12-10" and the parked follow-ups.
- npm test: exit 0, 28 suites, 1204 passed. Tarball re-inspected (100 files, no CR) and deleted.

### 2026-12-12 16:40
2026-12-12 Reviewer confirmation (CPO review, Claude Desktop; approved by Allen).
Merged as a241335, PR #37. Published as 4.3.0; registry tarball checked: 100 files, no CR
bytes, forgery reproduction refused.
