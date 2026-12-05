---
id: M-0012
schema_version: 2
title: L8 runner hardening, provider seam, Copilot CLI adapter
state: done
created: 2026-12-05
updated: 2026-12-05
workspace:
  branch: feat/m-0012-l8-runner-hardening-provider-seam-copilot-cli-adapter
  worktree: .worktrees/M-0012
verification:
  required_levels:
    - L0
    - L1
    - L2
---

## Context

The L8 runner (`codex-review.js`) passes the prompt positionally below a size
threshold, routes config values through `cmd.exe` unvalidated, reports a
`maxBuffer` kill as a timeout, retries without the reasoning effort whenever
the reviewer's output merely echoes its own argv, and reads its reviewer
settings from the branch under review. This mission hardens that invocation
layer (Phase 1), then puts the reviewer CLI behind a provider seam and adds a
GitHub Copilot CLI adapter beside Codex (Phase 2). Target release: 3.8.0.

Names stay "codex" everywhere; nothing is renamed.

Every AC carries a regression test shown red on the unfixed code, then green.
Tests use fake reviewer binaries on PATH and never call a real CLI.

## Acceptance

### Phase 1 - hardening (codex-review.js invocation layer)

- [x] H1: The prompt goes on stdin for every invocation. Remove the size
      threshold and the positional-prompt path.
- [x] H2: provider, model, reasoning_effort and sandbox must match
      `^[A-Za-z0-9._:-]+$` or the run refuses (exit 1) naming the field. When
      spawning through a shell, refuse if any argument contains one of
      `& | < > ^ % ! ( )`. Test with a hostile model value and a diff
      containing those characters.
- [x] H3: Classify failures before anything else, and return a
      machine-readable kind: launch_failed, timeout (error.code ETIMEDOUT
      only), terminated (signal without ETIMEDOUT; message names maxBuffer as
      likely cause), input_too_large, nonzero_exit, invalid_output. Messages
      state the OBSERVED duration. Set maxBuffer 64 MiB on the reviewer spawn.
- [x] H4: The effort-rejection retry fires only when a rejection word and
      model_reasoning_effort appear on the same output line, and never when
      the result carries error or signal. Include a non-vacuity test showing
      the old predicate returned true on an argv echo.
- [x] H5: Record the effort actually used. If a genuine rejection forces the
      downgrade and the mission has codex.required true, fail (exit 1)
      instead of retrying.
- [x] H6: Reviewer settings come from the base revision: read
      .dos-apes/codex-review-config.json with `git show <merge-base>:<path>`.
      If the file does not exist at the base, use the working tree and record
      settings_source "working-tree"; otherwise "base". Sandbox is forced
      read-only; a config naming anything else is refused, not ignored.

### Phase 2 - provider seam and Copilot

- [x] A1: Config key provider: "codex" (default) | "copilot". Explicit only;
      never inferred from the model name. Unknown value refuses.
- [x] A2: Adapter interface per provider: binary names (with Windows
      .exe/.cmd resolution), buildArgs(settings), preparePrompt(prompt,
      schemaText), readReview(spawnResult). Move the existing Codex path
      behind it with no behaviour change beyond Phase 1.
- [x] A3: Copilot adapter. Args, exactly:
      `--model <model> --reasoning-effort <effort> -s
      --no-custom-instructions --disable-builtin-mcps --no-auto-update
      --no-ask-user --available-tools=`
      preparePrompt appends the review schema in a fenced json block plus
      "Return ONLY a single valid JSON object conforming to this schema."
      readReview takes stdout and tries, in order: whole text as JSON; first
      fenced block; first "{" to last "}". Nothing parseable = invalid_output.
- [x] A4: One shared validator after readReview, for every provider: required
      top-level keys, verdict in accept|revise|reject, findings is an array,
      each finding has the schema's required keys. No retry on failure.
- [x] A5: Readiness check per provider: codex keeps codex-check.js; copilot
      checks the binary responds to --version. Cache keyed by provider+model.
- [x] A6: Every review record carries provider, model, effort_used,
      settings_source, base_sha, prompt_chars.
- [x] A7: Docs: config template + its README, cross-model-review skill,
      /apes-codex-review, CHANGELOG [Unreleased]. State that verdicts from
      different providers or models are not comparable within one mission.

## Implementation notes

- Zero npm dependencies; Node built-ins only.
- Fake reviewer binaries live under `framework/scripts/fixtures/codex-review/`
  and are put on PATH by the tests (a `.cmd` shim on Windows, a `sh` shim
  elsewhere).

## Out of scope

Do not start: agy adapter, renaming codex, findings caps, slicing, the
prompt/schema source, dependency enforcement.

## Workpad

<!-- Append timestamped entries; do not delete prior entries. -->

### 2026-12-05 00:50
**Implemented H1-H6 and A1-A7; mission moved todo -> doing -> review in one working session.**

- Runner: `framework/scripts/codex-review.js`; adapters: new `framework/scripts/codex-providers.js`; `codex-check.js` gained `--model` and the model-token check (exit 5).
- Tests: `codex-review-hardening.test.js` (43) and `codex-review-providers.test.js` (49), both wired into `npm test`. Run red against the 3.7.0 runner first: 40 of 43 and 47 of 49 failed (the 5 that passed are compatibility checks of behaviour that did not change).
- `npm test`: 522 passed / 0 failed, local run on Windows.
- Release prep is on this branch: package.json 3.8.0, CHANGELOG [3.8.0], ARCHITECTURE version row.
- Full per-AC evidence, deviations and the Copilot smoke result: `_planning/M-0012-gate-report.md`.

### 2026-12-05 01:22
**Fix pass F1-F4.**

- F1: `validateReview` enforces the schema's type, enum, minimum, maximum and required for declared properties (top level, per finding, `line_range`), plus `line_range.start <= line_range.end`. 27 new tests, 23 red before the change.
- F2: the cwd-equivalence "Loop forwarding" test stages every module `codex-review.js` requires and asserts the guard's own outcome; shown red with the guard disabled.
- F3: "Known limits" section in `codex-review-config.README.md`; CHANGELOG fix-pass block.
- `npm test`: 549 passed / 0 failed. Evidence: addendum in `_planning/M-0012-gate-report.md`.

### 2026-12-05 02:02
2026-12-04 Reviewer confirmation (CPO review, Claude Desktop; approved
by Allen). Gate report read in full. Read in the worktree: the
shell-argument refusal, settings validation, base-revision resolver
and validateReview. Test files not read by the reviewer. Real smoke:
copilot / mai-code-2 / medium, verdict accept, one medium finding,
fixed in the fix pass. CodeQL alert on quoteForCmd fixed before
merge. npm test 556 passed / 0 failed, local, Windows only. The Codex
path was exercised with a fake binary only. Merged as 5d76c4a, PR #30.
