---
id: M-0013
schema_version: 2
title: L8 agy adapter, contract from base, M-0012 closeout
state: doing
created: 2026-12-05
updated: 2026-12-05
workspace:
  branch: feat/m-0013-l8-agy-adapter-contract-from-base-m-0012-closeout
  worktree: .worktrees/M-0013
verification:
  required_levels:
    - L0
    - L1
    - L2
---

## Context

Follow-up to M-0012 (3.8.0). Four items, target release 3.9.0:

- C1 adds a third reviewer provider, `agy` (Antigravity CLI), behind the
  adapter seam M-0012 introduced.
- C2 closes a gap M-0012 left open: the reviewer settings come from the base
  revision, but the prompt template and the review schema were still read
  from the working tree, so a branch could rewrite what its own reviewer is
  asked and what counts as a valid answer.
- C3 replaces an expired condition in CLAUDE.md's branch-retention rule.
- C4 closes out M-0012 (merged as 5d76c4a, PR #30).

Every AC carries a regression test shown red on the unchanged code, then
green. Tests use fake reviewer binaries on PATH and never call a real CLI.
Each of C1 to C4 is its own commit.

## Acceptance

- [ ] C1: Provider "agy" (Antigravity CLI) behind the existing adapter seam.
      First run `agy --help` and `agy models` and record what they show.
      - Prompt on stdin only: `--input-format stream-json`, one JSON line
        `{"event":"user","message":{"content":<prompt>}}`. Never `-p` with
        text.
      - Args: `--output-format json --json-schema <schema path> --model
        <model> --effort <reasoning_effort> --sandbox --print-timeout
        <timeout>`. Never `--dangerously-skip-permissions`. Use `--mode plan`
        only if `--help` documents it.
      - Run with cwd set to a fresh empty temp directory, removed afterwards.
      - readReview: parse the stdout envelope. An error field or a
        non-success status is a classified failure carrying the message. The
        review is `structured_output`; absent means invalid_output. The
        shared validator then runs as for every provider.
      - Readiness: `agy --version`. Cache keyed by provider+model.
      - If stdin stream-json cannot be combined with `--json-schema` on the
        installed CLI, do not fall back to argv: skip C1, record why, and
        continue with C2 to C4.

      **SKIPPED, not implemented.** The installed CLI (agy 1.5.18) refuses
      the argument set above: `--input-format stream-json` with
      `--output-format json` exits 2 with "Error: --input-format stream-json
      requires --output-format stream-json". See the workpad and
      `_planning/M-0013-gate-report.md`.
- [ ] C2: The prompt template and the review schema come from the base
      revision (the merge-base, as for the reviewer settings) when they
      exist there, else from the working tree. New flag
      `--contract working-tree` forces the working tree. Every review record
      carries `contract_source`.
- [ ] C3: CLAUDE.md retention rule: replace the "until 3.6.0 ships"
      condition with: merged mission branches stay on origin; pruning is a
      maintainer decision.
- [ ] C4: M-0012 closeout: tick H1-H6 and A1-A7; add the reviewer
      confirmation workpad entry verbatim; move review -> done via
      MissionTracker.

## Implementation notes

- Zero npm dependencies; Node built-ins only.
- Fake reviewer binaries live under `framework/scripts/fixtures/codex-review/`.
- Release prep (own commit): package.json 3.9.0, CHANGELOG [3.9.0],
  ARCHITECTURE version row, config template README and cross-model-review
  skill.

## Out of scope

Renaming codex, findings caps, slicing, dependency enforcement, forwarding
`--contract` through `codex-review-loop.js`.

## Workpad

<!-- Append timestamped entries; do not delete prior entries. -->
