---
id: M-0010
schema_version: 2
title: PR-triggered npm test CI for the Framework repository
state: review
created: 2026-10-05
updated: 2026-12-05
priority: 2
labels:
  - ci
  - verification
workspace:
  branch: feat/m-0010-pr-triggered-npm-test-ci-for-the-framework-repository
  worktree: .worktrees/M-0010
verification:
  required_levels:
    - L2
---

## Problem

No CI runs the Framework's own test suite. The repository has no
`.github/workflows/`. The only PR checks are GitHub's CodeQL default setup
("CodeQL", "Analyze (javascript-typescript)"). PR #25 and PR #26 (M-0008)
merged with `npm test` evidence that existed only as local runs reported in
the PR body. A regression would reach `main` unless the author ran the suite
locally and reported it truthfully.

## Scope

**In:**

- A repository workflow under `.github/workflows/` that runs `npm test` on
  every pull request targeting `main`. A `push` trigger on `main` for
  post-merge confirmation is optional.
- An OS matrix covering at least `ubuntu-latest` and `windows-latest`. The
  Framework's scripts must work in Git Bash on Windows, and several tests
  exercise Windows-specific paths (shell quoting, `codex.cmd` resolution, CRLF
  handling).
- Least-privilege workflow token (`permissions: contents: read`), no secrets,
  no network beyond checkout and Node setup.

**Out:**

- `framework/ci/`: the workflows *shipped to user projects*. This mission
  adds CI for the Framework repository itself, and the two must not be
  conflated. `.github/` is not in `package.json` `files` and must stay out of
  the tarball.
- Running L8 / Codex in CI. The suite already stubs or poisons `codex`, and no
  test may need a real Codex CLI or credentials.
- Making the check *required* in the `Main` ruleset. That is a repository
  setting the maintainer changes, recorded under AC-5.

## Open questions for the maintainer

- **Node versions.** `package.json` declares `engines.node >=18.0.0`. Should
  the matrix test the floor (18), current LTS, or both? Node 18 is past
  end-of-life, so testing it may need a separate decision about the engines
  floor.
- **Action pinning.** Pin third-party actions (`actions/checkout`,
  `actions/setup-node`) by full commit SHA, or by major tag?

## Acceptance

- [x] AC-1: A PR to `main` triggers the workflow, which runs `npm test` and
      reports pass/fail as a PR check, on Linux and Windows.
- [x] AC-2: The workflow token is `contents: read` and no secrets are
      referenced.
- [x] AC-3: The suite passes on both runners without a Codex CLI installed.
      Any test that silently depends on host state (installed tools, the git
      identity, `os.tmpdir()` location) is fixed or explicitly guarded.
- [ ] AC-4: Negative control: a deliberately failing commit on a throwaway
      branch makes the check fail. The run URL is recorded.
      **Not done, maintainer only:** the M-0015 run was authorised to push
      the mission branch and open one PR, not to push a throwaway branch or
      open a second PR. No job failed on PR #33, so there is no red run to
      cite either.
- [ ] AC-5: `npm pack --dry-run` still excludes `.github/`. The maintainer's
      decision on making the check required in the `Main` ruleset is
      recorded (made, deferred, or declined).
      **First half met** (96 files, none under `.github/`; asserted by
      `cli.test.js` and `repo-ci.test.js`). **Second half is maintainer
      only:** the ruleset decision is not recorded yet.
- [x] AC-6: README / CLAUDE.md "Commands" sections mention the CI check, if
      they describe verification.

## Workpad

_Filed 2026-10-05 from the M-0008 follow-up list. Not started._

### 2026-12-05 22:18
Delivered inside M-0015 (Part B), on that mission's branch and PR #33, not on this mission's declared branch. Builder: Claude Code, unattended.

- Workflow: `.github/workflows/test.yml`. Triggers: `pull_request` to `main`, `push` to `main`. Matrix: `ubuntu-latest`, `windows-latest` x Node 22, 24. `permissions: contents: read`. No secrets. `persist-credentials: false`. No install step (zero dependencies).
- Open questions, as ruled in the M-0015 brief. Node versions: 22 and 24; the `engines` floor (`>=18.0.0`) is not tested and not changed. Pinning: full commit SHAs with a version comment, resolved with `gh api`: `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1` (v7.0.1), `actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` (v7.2.0).
- AC-1: first run on PR #33, commit bd8d4aa: https://github.com/dos-apes/dos-apes-super-agent-framework/actions/runs/47575287479 . All four jobs passed. Counted from the job logs: 861 passed / 0 failed on each Linux job, 865 passed / 0 failed on each Windows job. The difference is four Windows-only tests and one POSIX-only test; no test was skipped.
- AC-3: no Codex CLI on either runner. First time the suite ran on Linux: it exposed no defect, and no code or harness change was needed.
- AC-6: CLAUDE.md Commands now names `npm test` and the workflow. README does not describe verification of the Framework itself (its CI section is about the shipped `framework/ci/` workflows), so it was left alone.
- Open for the maintainer: AC-4 (negative control on a throwaway branch) and the second half of AC-5 (whether the check becomes required in the `Main` ruleset).

### 2026-12-05 22:29
Correction to the entry above: the Windows jobs run five Windows-only tests, not four (865 - 5 + 1 = 861). The totals are as stated.
