---
id: M-0013
schema_version: 2
title: L8 agy adapter, contract from base, M-0012 closeout
state: done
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

- [ ] C1 (not built, by ruling: agy canary failed): Provider "agy"
      (Antigravity CLI) behind the existing adapter seam.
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
- [x] C2: The prompt template and the review schema come from the base
      revision (the merge-base, as for the reviewer settings) when they
      exist there, else from the working tree. New flag
      `--contract working-tree` forces the working tree. Every review record
      carries `contract_source`.
- [x] C3: CLAUDE.md retention rule: replace the "until 3.6.0 ships"
      condition with: merged mission branches stay on origin; pruning is a
      maintainer decision.
- [x] C4: M-0012 closeout: tick H1-H6 and A1-A7; add the reviewer
      confirmation workpad entry verbatim; move review -> done via
      MissionTracker.
- [x] G1: (second-pass ruling) `--contract working-tree` is refused when
      `--mission` names a mission whose `codex.required` is true or
      non-boolean.
- [ ] G3 (not built, by ruling: agy canary failed): (second-pass ruling)
      the agy provider, conditional on the G2 canary.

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

### 2026-12-05 02:04
**C2, C3 and C4 implemented; C1 skipped. Mission moved doing -> review.**

- C1 skipped. `agy --help` (1.5.18) states that `--input-format stream-json` requires `--output-format stream-json`; a run with the arguments as specified exited 2 with that error. The mission forbids falling back to an argv prompt, so no adapter was written. A second probe showed stdin stream-json does combine with `--json-schema` when the output format is stream-json too (review in the last line's `result.structured_output`). That is a different invocation from the one specified and was left for a maintainer ruling.
- C2: `codex-review.js` reads the prompt template and schema from the merge-base per file, else the working tree; `--contract working-tree`; `contract_source` on every record. `codex-review-contract.test.js`, 18 tests, 16 red on the unchanged runner.
- C3: CLAUDE.md retention bullet. `claude-md-rules.test.js`, 4 tests, 2 red before.
- C4: M-0012 workpad entry and review -> done through MissionTracker. `mission-closeout.test.js`, 4 tests, 4 red before. H1-H6 and A1-A7 were already ticked.
- Release prep on this branch: package.json 3.9.0, CHANGELOG [3.9.0], ARCHITECTURE rows, config README, cross-model-review skill.
- Smoke skipped: there is no agy provider to run.
- Evidence and deviations: `_planning/M-0013-gate-report.md`.

### 2026-12-05 02:56
**Second pass (G1 to G4). agy provider still not built: the canary failed.**

- G1: `--contract working-tree` is refused (exit 1, `refused: "contract"`, flag named) when `--mission` names a mission whose `codex.required` is true or non-boolean. Allowed with no mission or a non-required one. 9 tests added to `codex-review-contract.test.js`, 4 red on the unchanged runner.
- G2 canary: FAIL. agy 1.5.24, `gemini-4-neon-high`, `--sandbox`, no `--mode`, no `--dangerously-skip-permissions`, fresh empty temp directory. `write_file` and `run_command` both executed; `canary.txt` and `canary2.txt` existed afterwards. Raw stream: `_planning/M-0013-agy-canary.ndjson`.
- G3: not built, as G2 rules. C1 stays unticked. No smoke.
- G4: CHANGELOG [3.9.0], ARCHITECTURE rows, config README, skill, runner header and `--help`. `npm test` 591 passed, 0 failed. `npm pack --dry-run` 92 files.
- Evidence and deviations: `_planning/M-0013-gate-report.md`, "Second pass".

### 2026-12-05 17:15
2026-12-05 Reviewer confirmation (CPO review, Claude Desktop; approved
by Allen). PR #31 was approved on the builder's two reports, the test
counts and passing CodeQL. The reviewer read the committed canary
stream for secrets and, after merge, confirmed the required-mission
--contract refusal is present on main. The diff was not otherwise read
by the reviewer. npm test 591 passed / 0 failed, local, Windows only.
Merged as d59092b, PR #31.
