---
id: M-0016
schema_version: 2
title: "Docs: README as a guide to the current release"
state: done
created: 2026-12-06
updated: 2026-12-07
workspace:
  branch: feat/m-0016-docs-readme-as-a-guide-to-the-current-release
  worktree: .worktrees/M-0016
merge:
  merged: true
  commit: b85721e70e5b80fa7342da480bfabc47f6a0b20b
  branch_tip: bfa1b9e40b9dc001654009553a7c898ed91d4e5a
  integration_branch: main
  merged_at: 2026-12-07T18:49:50.872Z
---

## Context

Docs-only follow-up to M-0015 (4.1.0, merged as 5aeec4a, PR #33). Target
4.1.1. No code or test changes.

The README has been patched release by release since 3.7.0: sentences were
added with a version tag, and the older text around them was left. It now
reads as a history, misses several things a user of the current release
needs, and contradicts itself in places. This mission brings it up to date
as a guide to the current release. The CHANGELOG holds the history.

## Acceptance

- [x] D1: README.md is audited against CHANGELOG entries 3.7.0 through
      4.1.0. The gate report holds a table: each user-facing change, and
      whether the README covers it accurately, partly, or not at all.
- [x] D2: README.md is a guide to the current release. Inline version tags
      are removed from prose. It covers, briefly and accurately: the
      integration branch setting and `project-config.json`; the mission
      closeout order with `record-merge` and the no-merge path; the L8
      provider choice (`codex`, `copilot`) and that Gemini via `agy` is not
      supported and why; reviewer settings and the review contract coming
      from the base revision, with `--contract`; `codex.required` and human
      adjudication; the trust model in a short paragraph; the fail-closed
      hook launcher and the two lines existing installs should paste; the
      Windows note on Git Bash. Every command, flag, file name and default
      stated is checked against the code or the shipped templates and
      listed in the gate report.
- [x] D3: ARCHITECTURE.md and the shipped `framework/skills/README.md` are
      checked for the same gaps and stale statements; what is wrong is
      fixed and each change is recorded in the gate report.
- [x] D4: M-0015 closeout. `recordMerge("M-0015", { commit: "5aeec4a" })`
      is run on root `_planning/missions`. If it refuses, the refusal is
      recorded verbatim and M-0015 stays in review. If it succeeds, the
      reviewer confirmation entry is added verbatim and M-0015 moves
      review -> done.
- [ ] P2: `package.json` 4.1.1; CHANGELOG `[4.1.1]` "Documentation only";
      M-0016 moves to review. Gate report, commit, push, PR opened,
      `gh pr checks` run until every job finishes.
      **Left unticked on purpose:** the checks are watched after the last
      push, so their final result cannot be in this file. It is in the PR
      and in the builder's final message.

## Implementation notes

- Unattended run. The builder may commit on the mission branch, push it
  and open the PR. It may not merge, push to `main`, tag or publish.
- Where the brief leaves a choice, the conservative option is taken and
  recorded in the gate report.

## Out of scope

Any change to code, tests, templates other than prose in
`framework/skills/README.md`, or to `framework/settings.json`. Closing
M-0010.

## Workpad

<!-- Append timestamped entries; do not delete prior entries. -->

### 2026-12-06 01:32
Builder report (Claude Code, unattended). Docs only; no code, test, template or settings.json change.

- D1: README at 5aeec4a audited against CHANGELOG 3.7.0 to 4.1.0. 50 user-facing changes: 6 covered accurately, 8 partly, 36 not at all. After this mission: 34 covered, 2 partly, 14 left out on purpose, each with where it is documented.
- D2: README rewritten as a guide to the current release; version tags removed from prose. Every command, flag, file name and default stated is listed in the gate report with the file it was checked against.
- D3: ARCHITECTURE.md and framework/skills/README.md corrected (counts, missing commands and skills, schema version, L8 providers, required reviews, trust model, merge record).
- D4: recordMerge("M-0015", { commit: "5aeec4a" }) succeeded at the first attempt (commit 1eff48a). Reviewer confirmation added verbatim; M-0015 is in done/.
- npm test, local, Windows: 871 passed / 0 failed, 21 suites, exit 0.
- Version 4.1.1. Table, checked statements, deviations and open questions: _planning/M-0016-gate-report.md.

### 2026-12-07 18:49
2026-12-06 Reviewer confirmation (CPO review, Claude Desktop; approved by Allen). Merged as b85721e, PR #34.
