---
id: M-0015
schema_version: 2
title: Hook runner for a broken bash, repository CI, M-0014 closeout
state: done
created: 2026-12-05
updated: 2026-12-06
workspace:
  branch: feat/m-0015-hook-runner-for-a-broken-bash-repository-ci-m-0014-closeout
  worktree: .worktrees/M-0015
verification:
  required_levels:
    - L0
    - L1
    - L2
merge:
  merged: true
  commit: 5aeec4a97b03e94d8af66cc50f0e5cadca68bf39
  branch_tip: d1cf3be33ed5aaef40bc846100f5d2410af9afe4
  integration_branch: main
  merged_at: 2026-12-06T01:19:07.286Z
---

## Context

Follow-up to M-0014 (4.0.0, merged as ac3f73d, PR #32). Target 4.1.0. Three
parts, each its own commit:

- Part K closes out M-0014. It is the first real use of `record-merge`.
- Part A: a broken `bash` must not make a guard fail open. The two
  PreToolUse guards are launched as `bash scripts/<guard>.sh`. When `bash`
  on PATH is not a working POSIX bash (on Windows, the WSL launcher with no
  usable distribution), the hook command exits 1. Claude Code treats exit 1
  from a hook as a non-blocking error, so the guarded tool call goes ahead.
  Only exit 2 blocks. The maintainer's own `npm test` run of M-0014 stopped
  in the guard suite for the same reason.
- Part B: CI for this repository (M-0010 as filed). The suite has only ever
  run on Windows.

Tests are shown red on the unchanged code first.

## Acceptance

Part K: M-0014 closeout

- [x] K1: With `MissionTracker` on root `_planning/missions`,
      `recordMerge("M-0014", { commit: "ac3f73d" })` is run. If it refuses,
      the refusal is recorded verbatim in the gate report, the no-merge path
      is not used, and M-0014 stays in review.
- [x] K2: If K1 succeeded: M-0014's acceptance lines are ticked, the
      reviewer confirmation workpad entry is added verbatim, and the mission
      moves review -> done.

Part A: a broken bash must not make a guard fail open

- [x] A1: Reproduced first: with a fake `bash` that exits 1 ahead of
      everything on PATH, each guard is invoked exactly as
      `framework/settings.json` does and the exit code recorded. Exit 1
      instead of 2 is the defect.
- [x] A2: New shipped `scripts/run-hook.js`, zero dependencies. It finds a
      working POSIX bash: on Windows, Git for Windows' bash first (derived
      from where git is installed), then PATH candidates. Each candidate must
      actually run `bash -c "echo ok"`, so a WSL launcher with no usable
      distribution is skipped. It runs the given script with stdin passed
      through and returns its exit code. With `--blocking` and no working
      bash it exits 2 with a one-line reason on stderr.
- [x] A3: `settings.json` launches the two guard hooks through
      `node scripts/run-hook.js --blocking scripts/<guard>.sh`. Other hooks
      are unchanged. The allowed-tools guard and packaging tests stay green.
- [x] A4: The guard test suites use the same resolver. With no working bash
      they fail once, with one clear line, never once per test, and never
      skip.
- [x] A5: CHANGELOG states that existing installs keep the old hook lines
      and gives the two replacement lines to paste.

Part B: CI for this repository (M-0010)

- [x] B1: `.github/workflows/test.yml` runs `npm test` on pull requests to
      `main` and on pushes to `main`. Matrix: `ubuntu-latest` and
      `windows-latest`, Node 22 and 24. `permissions: contents: read`. No
      secrets. Actions pinned to full commit SHAs with a version comment,
      resolved with `gh api`; if that cannot be done, the major tag is used
      and recorded.
- [x] B2: `.github/` does not ship: confirmed with `npm pack --dry-run`.
- [x] B3: Every matrix job is green. Each defect Linux exposes is fixed in
      the code or the harness, never by skipping or weakening a test, and
      recorded. The `engines` field is unchanged.
- [x] B4: M-0010 moves todo -> doing -> review, with what is met ticked and
      anything only the maintainer can do marked.

Release

- [x] P2: Own commit: `package.json` 4.1.0; CHANGELOG `[4.1.0]` in the
      4.0.0 format; ARCHITECTURE row; `run-hook.js` in `package.json`
      `files`. M-0015 moves to review.
- [ ] P3: `_planning/M-0015-gate-report.md` (per-AC evidence, the A1
      reproduction output, the K1 result, every Linux fix, deviations);
      branch pushed; PR opened; `gh pr checks` run until every check
      finishes.
      **Left unticked on purpose:** the gate report is committed and the
      checks are watched after the last push, so their final result cannot
      be in this file. It is in PR #33 and in the builder's final message.

## Implementation notes

- Zero npm dependencies; Node built-ins only.
- Unattended run. The builder may commit on the mission branch, push it and
  open the PR. It may not merge, push to `main`, tag or publish.
- Where the brief leaves a choice, the conservative option is taken and
  recorded in the gate report.

## Out of scope

Changing the `engines` field. Making the CI check required in the `Main`
ruleset (a maintainer setting). Routing the non-guard hooks through the
runner. Migrating existing installs' hook lines automatically.

## Workpad

<!-- Append timestamped entries; do not delete prior entries. -->

### 2026-12-05 22:19
Builder report (Claude Code, unattended). Parts K, A and B landed, each in its own commit, in that order: abf50c8 (K), e3a4ec0 (A), bd8d4aa + 8515b78 (B: the workflow, then M-0010 to review once the run was green).

- K1: `recordMerge("M-0014", { commit: "ac3f73d" })` on root `_planning/missions` succeeded at the first attempt. Merge block: commit ac3f73d1db79402390a9d9aa3a7d3e37b75e2e1f, branch_tip 0c70cb2ac46cf5b4edf1ae8b72e9984ed134138e, integration_branch main. K2: reviewer confirmation entry added verbatim; M-0014 is in done/.
- A1: reproduced before any change. Fake bash (exit 1) first on PATH, each guard line run as settings.json had it, on input the guard must block: exit 1 from both, where a working bash gives exit 2. The real WSL launcher on this machine (no usable distribution) gives the same exit 1. After the change both give exit 2.
- Red first: K 5/5; A 39/43 (run-hook.test.js against the unchanged code); B 7/10 (repo-ci.test.js before the workflow existed).
- CI, first run (bd8d4aa, run 47575287479): all four jobs passed. 861 passed / 0 failed on ubuntu-latest (Node 22 and 24), 865 / 0 on windows-latest (Node 22 and 24). Linux exposed no defect; no fix was needed.
- npm test, local, Windows: 865 passed / 0 failed. Baseline before the mission: 807.
- Version 4.1.0. Per-AC evidence, the A1 output, deviations and open questions: _planning/M-0015-gate-report.md.

### 2026-12-06 01:19
2026-12-05 Reviewer confirmation (CPO review, Claude Desktop; approved
by Allen). Approved on the builder's final messages and the CI
results; the gate report and diff were not read by the reviewer. CI
ran npm test on ubuntu-latest and windows-latest, Node 22 and 24, all
passing, with CodeQL passing. Merged as 5aeec4a, PR #33.
