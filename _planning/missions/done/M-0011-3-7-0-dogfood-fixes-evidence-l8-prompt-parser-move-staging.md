---
id: M-0011
schema_version: 2
title: "3.7.0 dogfood fixes: evidence, L8 prompt, parser, move staging"
state: done
created: 2026-12-04
updated: 2026-12-04
workspace:
  branch: feat/m-0011-3-7-0-dogfood-fixes-evidence-l8-prompt-parser-move-staging
  worktree: .worktrees/M-0011
verification:
  required_levels:
    - L0
    - L1
    - L2
---

## Context

Fixes for defects found while dogfooding 3.6.0 ahead of 3.7.0: evidence
packets that are not stable across regeneration, an L8 prompt that mangles
or duplicates inserted text, mission frontmatter that turns commented
booleans into strings (M-0009), and a mission move that leaves the index
holding the old state.

Each fix carries a regression test shown to fail against the unfixed code
before it passes.

## Acceptance

- [x] AC-1: evidence-packet.js computeDiff(): exclude the generator's own
      evidence output directory from both diff and --stat. Derive the
      pathspec from the planning dir the script already resolves, not a
      hardcoded ".planning". Test: generate twice with no change in between,
      assert byte-identical diff.patch.
- [x] AC-2: mission-tracker.js _checkCodexCompletionGate(): both refusal
      messages use mission.frontmatter.id. Test asserts the message starts
      with the id.
- [x] AC-3: codex-review.js buildPrompt(): every placeholder uses a function
      replacement so "$&", "$$", "$1" in a diff or mission text stay literal.
      Substitute only the real insertion site: escape the placeholders in
      the documentation table of templates/codex-review-prompt.md so they
      are not targets. Tests: a diff containing "$$" and "$&" round-trips
      exactly; the diff appears once in the built prompt.
- [x] AC-4: codex-review.js main(): with --mission, an unresolvable mission
      id exits 2, and an empty diff exits 2 for any mission state except
      done and canceled. Without --mission the silent skip is unchanged.
- [x] AC-5: Move VERDICT_TO_LAST_VERDICT into lib/mission-schema.js, export
      it, and import it in codex-review.js. No behaviour change; keep the
      existing export from codex-review.js as a re-export.
- [x] AC-6: M-0009 as filed in _planning/missions/todo: the parser strips
      inline comments from unquoted scalars (space, two spaces, or tab
      before "#"; a "#" inside quotes is preserved), and the completion gate
      treats any non-boolean codex.required as a validation error, never as
      false.
- [x] AC-7: mission-tracker.js moveMissionState(): after rewriting state: in
      the frontmatter, git add the mission file when inside a git repo, so
      index path and index content agree. Test: after move,
      `git show :<new path>` contains the new state.
- [x] R1: buildPrompt (codex-review.js): one pass over the template with a
      single regex matching all four placeholders. Fill only the FIRST
      occurrence of each; leave later occurrences as literal text. Values
      stay verbatim (function replacement). Tests: (a) using the pre-M-0011
      template text (unescaped doc table), the diff appears exactly once;
      (b) a mission context containing the literal {{DIFF}} is not
      substituted. Keep the escaped table.
- [x] R2: evidence-packet.js: exclude this mission's evidence directory in
      every lane, not only review/ - a top-anchored glob exclude of
      <planning-rel>/*/<id>/evidence/** . Test: generate, commit, move the
      companion dir to doing/, generate again; diff.patch must not contain
      the earlier packet.

## Out of scope

- The hardcoded `.planning/missions` root in mission-cli.js,
  mission-worktree.js, evidence-packet.js and codex-review.js (this repo's
  missions live in `_planning/`).
- M-0009's remaining scope: its AC-7 (record dispositions), AC-8 (L8 verdict),
  the AC-1 wording for flow-style lines, and non-object `codex` values.
- Rewriting existing mission records.

## Workpad

<!-- Append timestamped entries; do not delete prior entries. -->

2026-12-04 Reviewer confirmation (CPO review, Claude Desktop; approved
by Allen). Source and template diffs read against main at gate 1;
buildPrompt and the evidence exclude re-read at gate 2. Test files
were not read by the reviewer; red-then-green evidence is the
builder's report. npm test 430 passed / 0 failed, local run; no CI
runs the suite (M-0010). L8 not run. Merged as da84b63 via PR #28.
