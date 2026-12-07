---
id: M-0017
schema_version: 2
title: Antigravity runtime, hook adapter, adjudicate CLI
state: doing
created: 2026-12-07
updated: 2026-12-07
workspace:
  branch: feat/m-0017-antigravity-runtime-hook-adapter-adjudicate-cli
  worktree: .worktrees/M-0017
---

## Context

Follow-up to M-0016 (4.1.1, merged as b85721e, PR #34). Target 4.2.0.

The framework becomes runtime-agnostic at the builder seat. It gains one new
runtime, Google Antigravity (agy CLI, Gemini models). Claude Code stays the
default. agy is supported as builder/executor and as the L8 loop fixer. It is
not an L8 reviewer: the M-0013 canary ruling stands and L8 reviewers remain
codex and copilot.

## Acceptance

- [ ] G0: tools/agy-contract-probe.js (zero-dep, outside framework/, not in the
      tarball) measures the agy hook contract on this machine. Its JSON output
      and every deviation from the brief are in the gate report.
- [ ] K: M-0016 closeout. recordMerge("M-0016", { commit: "b85721e" }) on root
      _planning/missions; on success the reviewer confirmation is appended
      verbatim and M-0016 moves review -> done; a refusal is recorded verbatim.
- [ ] A: framework/scripts/runtimes.js (frozen registry: claude, agy) and
      framework/scripts/runtime-hook-adapter.js (pre-guard fail closed,
      post-advisory, session-start, stop-review; always exit 0, one JSON
      object on stdout), with tests.
- [ ] B: codex-review-loop.js reads fixer / fixer_model from the working-tree
      config; fixer "agy" spawns agy only after the live-fire guard preflight
      passes in the fix target; default behavior unchanged; with tests.
- [ ] C: mission-cli.js adjudicate verb over setHumanAdjudication; update
      refuses --field human_adjudication= and --field codex=; documented in
      missions.md; with tests.
- [ ] D: bin/cli.js --runtime (claude, agy, comma list, "both"); agy install
      emits 33 skills under .agents/skills with overflow split, GEMINI.md and
      .agents/hooks.json; --runtime claude adds only scripts/runtimes.js and
      scripts/runtime-hook-adapter.js versus 4.1.1; evidence-packet.js reads
      auto-reviews from .dos-apes/ and .claude/; with tests.
- [ ] P: README, ARCHITECTURE and codex-review-config.README updated;
      package.json 4.2.0; CHANGELOG [4.2.0]; M-0017 in review; gate report;
      branch pushed, PR opened, gh pr checks watched on all 4 matrix jobs.

## Implementation notes

- Unattended run from a single consolidated brief. The builder may commit on
  the mission branch, push it and open the PR. It may not merge, push to
  main, tag or publish.
- Red-first TDD per part. Zero npm dependencies. One commit per part.
- All agy contract evidence is for the OS the probe ran on. macOS is
  unverified until the maintainer reruns the probe there. Hook enforcement in
  the Antigravity IDE and desktop app is unverified.
- framework/commands/*.md and framework/skills/*.md are the canonical source
  and are not edited to suit agy; adaptation happens at install time.

## Out of scope

A third runtime. agy as an L8 reviewer. Any change to the content of a
--runtime claude install under .claude/, CLAUDE.md or settings. Merging,
tagging, publishing.

## Workpad

<!-- Append timestamped entries; do not delete prior entries. -->
