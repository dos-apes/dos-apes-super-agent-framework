---
id: M-0019
schema_version: 2
title: Verification runner, review paths, CI templates
state: doing
created: 2026-12-10
updated: 2026-12-10
workspace:
  branch: feat/m-0019-verification-runner-review-paths-ci-templates
  worktree: .worktrees/M-0019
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

- [ ] K: M-0018 closeout. recordMerge("M-0018", { commit: "04e2340" }) on
      root _planning/missions; on success the reviewer confirmation is
      appended verbatim and M-0018 moves review -> done; a refusal is recorded
      verbatim and M-0018 stays in review/.
- [ ] A1: .dos-apes/verification.json maps check names to a level and a
      command; the installer writes it if absent and never overwrites it;
      scripts/verify-run.js <check> accepts only a defined check name and
      refuses a command on its own command line.
- [ ] A2: the runner resolves the mission as log-verification.js does, runs
      the command, streams output to the console and to a never-overwritten
      <mission dir>/verification/<level>-<check>-<UTC stamp>.log, appends one
      JSONL entry (source, check, command, exit_code, started_at, ended_at,
      duration_ms, output_path, output_sha256), derives outcome from the exit
      code, exits with it; with no mission it runs, warns, writes no entry.
- [ ] A3: every new entry carries source runner | script | manual; entries
      without one are legacy; a check script run through the runner yields
      exactly one entry; log-verification.js stays for skip with a reason.
- [ ] A4: evidence-packet.js marks each entry verified or unverified;
      --strict exits non-zero naming each unverified pass; /apes-build runs
      it before review and a strict failure leaves the mission in doing/.
- [ ] A5: apes-build, apes-verify and the testing skill run every level
      through verify-run.js; the runner is in allowed-tools and
      settings.json; write tools are denied on **/verification.jsonl and on
      a mission's verification/ directory under both runtimes; the limit is
      documented.
- [ ] A6: runner, packet and guard tests as listed in the brief.
- [ ] B: per-mission review paths
      (.dos-apes/codex-reviews/<mission-id or adhoc>/<run stamp>/iteration-N/review.json;
      codex-review.js default <mission-id or adhoc>/<stamp>.json);
      last_review_path contract kept, no migration; the packet copies the
      review as codex-review.json or says plainly that it is missing; tests.
- [ ] C1: no hard-coded Node version in installed workflows (.nvmrc or
      .node-version, else package.json engines.node, else the installer's
      Node major); the installer prints the choice.
- [ ] C2: weekly-quality.yml gated on repository variable
      DOS_APES_WEEKLY_SWEEP == "true", fails first with a clear message on an
      empty ANTHROPIC_API_KEY, carries a cost header, and is installed only
      when the runtime set includes claude.
- [ ] C3: current overwrite behavior established and reported; the installer
      never overwrites an existing workflow file and prints the ones skipped.
- [ ] C4: dependency-audit.yml and weekly-quality.yml assessed from reading,
      not fixed; parked.
- [ ] C5: tests for C1 (three sources), C2 and C3.
- [ ] D: --yes with neither --greenfield nor --brownfield chooses without
      asking (rule stated in --help) and prints the choice; a prompt that
      reaches end of input exits 1 with a message; tests for both.
- [ ] P: README, testing skill, CHANGELOG [4.3.0] with "Upgrading from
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
