---
id: M-0015
schema_version: 2
title: Hook runner for a broken bash, repository CI, M-0014 closeout
state: doing
created: 2026-12-05
updated: 2026-12-05
workspace:
  branch: feat/m-0015-hook-runner-for-a-broken-bash-repository-ci-m-0014-closeout
  worktree: .worktrees/M-0015
verification:
  required_levels:
    - L0
    - L1
    - L2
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

- [ ] K1: With `MissionTracker` on root `_planning/missions`,
      `recordMerge("M-0014", { commit: "ac3f73d" })` is run. If it refuses,
      the refusal is recorded verbatim in the gate report, the no-merge path
      is not used, and M-0014 stays in review.
- [ ] K2: If K1 succeeded: M-0014's acceptance lines are ticked, the
      reviewer confirmation workpad entry is added verbatim, and the mission
      moves review -> done.

Part A: a broken bash must not make a guard fail open

- [ ] A1: Reproduced first: with a fake `bash` that exits 1 ahead of
      everything on PATH, each guard is invoked exactly as
      `framework/settings.json` does and the exit code recorded. Exit 1
      instead of 2 is the defect.
- [ ] A2: New shipped `scripts/run-hook.js`, zero dependencies. It finds a
      working POSIX bash: on Windows, Git for Windows' bash first (derived
      from where git is installed), then PATH candidates. Each candidate must
      actually run `bash -c "echo ok"`, so a WSL launcher with no usable
      distribution is skipped. It runs the given script with stdin passed
      through and returns its exit code. With `--blocking` and no working
      bash it exits 2 with a one-line reason on stderr.
- [ ] A3: `settings.json` launches the two guard hooks through
      `node scripts/run-hook.js --blocking scripts/<guard>.sh`. Other hooks
      are unchanged. The allowed-tools guard and packaging tests stay green.
- [ ] A4: The guard test suites use the same resolver. With no working bash
      they fail once, with one clear line, never once per test, and never
      skip.
- [ ] A5: CHANGELOG states that existing installs keep the old hook lines
      and gives the two replacement lines to paste.

Part B: CI for this repository (M-0010)

- [ ] B1: `.github/workflows/test.yml` runs `npm test` on pull requests to
      `main` and on pushes to `main`. Matrix: `ubuntu-latest` and
      `windows-latest`, Node 22 and 24. `permissions: contents: read`. No
      secrets. Actions pinned to full commit SHAs with a version comment,
      resolved with `gh api`; if that cannot be done, the major tag is used
      and recorded.
- [ ] B2: `.github/` does not ship: confirmed with `npm pack --dry-run`.
- [ ] B3: Every matrix job is green. Each defect Linux exposes is fixed in
      the code or the harness, never by skipping or weakening a test, and
      recorded. The `engines` field is unchanged.
- [ ] B4: M-0010 moves todo -> doing -> review, with what is met ticked and
      anything only the maintainer can do marked.

Release

- [ ] P2: Own commit: `package.json` 4.1.0; CHANGELOG `[4.1.0]` in the
      4.0.0 format; ARCHITECTURE row; `run-hook.js` in `package.json`
      `files`. M-0015 moves to review.
- [ ] P3: `_planning/M-0015-gate-report.md` (per-AC evidence, the A1
      reproduction output, the K1 result, every Linux fix, deviations);
      branch pushed; PR opened; `gh pr checks` run until every check
      finishes.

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
