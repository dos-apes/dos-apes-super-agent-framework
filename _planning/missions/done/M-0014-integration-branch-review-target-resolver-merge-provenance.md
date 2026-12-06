---
id: M-0014
schema_version: 2
title: Integration branch, review target resolver, merge provenance
state: done
created: 2026-12-05
updated: 2026-12-05
workspace:
  branch: feat/m-0014-integration-branch-review-target-resolver-merge-provenance
  worktree: .worktrees/M-0014
verification:
  required_levels:
    - L0
    - L1
    - L2
merge:
  merged: true
  commit: ac3f73d1db79402390a9d9aa3a7d3e37b75e2e1f
  branch_tip: 0c70cb2ac46cf5b4edf1ae8b72e9984ed134138e
  integration_branch: main
  merged_at: 2026-12-05T21:52:07.280Z
---

## Context

Follow-up to M-0013 (3.9.0). Four parts, each its own commit, in this order:

- Part K closes out M-0013 (merged as d59092b, PR #31).
- Part A makes the integration branch a project setting instead of a
  hard-coded `main`.
- Part B gives the L8 review one resolver for "which mission file, which
  head": today the runner, the loop and the verification log each work it out
  separately, from the main checkout, and disagree when the review runs from
  a mission worktree.
- Part C records merge provenance on the mission and makes `review -> done`
  depend on it.

Every AC carries a regression test shown red on the unchanged code, then
green, in fixture repositories with real git worktrees where relevant.

## Acceptance

Part K: M-0013 closeout

- [x] K1: In M-0013, C2, C3, C4 and G1 are ticked; C1 and G3 are marked
      "not built, by ruling: agy canary failed"; the reviewer confirmation
      workpad entry is added verbatim; the mission moves review -> done.

Part A: integration branch

- [x] A1: New shipped `lib/project-config.js`. `getIntegrationBranch(root)`
      reads `.dos-apes/project-config.json` `{"integration_branch": "<name>"}`;
      default "main" when the file or key is absent or unreadable. The value
      must match `^[A-Za-z0-9._/-]+$` or the caller refuses.
- [x] A2: `mission-worktree.js` (worktree base and sync rebase target) and
      `evidence-packet.js` (diff base) use it. Resolution prefers the local
      branch, then `origin/<branch>`.
- [x] A3: `codex-review.js` base order: `--base`, then `integration_branch`,
      then the config's `diff_base`. The record says which supplied it as
      `base_source`.
- [x] A4: The installer copies a `project-config.json` template with "main"
      only when the file is absent. No new prompt question.

Part B: one workspace resolver, new shipped `lib/review-target.js`, used by
`codex-review.js`, `codex-review-loop.js` and the verification logging

- [x] B1: Mission lookup: the invoking worktree's planning directory first,
      then the project root. A mission that exists only on its branch is
      found when the review runs from that worktree.
- [x] B2: Review head, in order: the mission's declared `workspace.branch`
      if that ref resolves; else HEAD of the declared worktree if that path
      is a worktree ROOT (`git rev-parse --show-toplevel` equals it); else
      the project root's HEAD. If the mission records a merge (Part C), the
      head is the integration branch instead.
- [x] B3: The declared worktree path must be relative, inside the project
      root, with no ".." segment, matching `^[A-Za-z0-9._/-]+$`. Anything
      else degrades to the project root with a warning. A plain directory at
      that path is not a worktree.
- [x] B4: The loop's fixer-progress check reads the same head B2 returns. A
      fix committed on the mission branch counts as progress.
- [x] B5: The codex state write and the verification log go to the mission
      file copy B1 found, and to that mission's own companion directory.
      Never to whichever mission is active in the main checkout.
- [x] B6: Working-tree fallbacks for settings and contract read the invoking
      worktree, not the main checkout.
- [x] B7: Every review record carries `mission_source` and `head_source`.

Part C: merge provenance. Logic in `lib/mission-tracker.js` and
`mission-schema.js`; `mission-cli.js` gets a thin verb

- [x] C1: Frontmatter block `merge`: `{ merged, commit, branch_tip,
      integration_branch, merged_at }` or `{ merged: false, reason }`.
      Validated on every write.
- [x] C2: `record-merge <id> [--commit <sha>]`: the mission branch comes
      ONLY from the mission's `workspace.branch` and the integration branch
      ONLY from project config; any flag that supplies either is rejected.
      The candidate defaults to the integration branch tip. Refused unless
      ALL hold: the declared branch resolves; the candidate is contained in
      the integration branch; the branch carries a tree change from its fork
      point; replaying the branch tip onto the candidate's first parent with
      `git merge-tree --write-tree` reproduces the candidate's tree exactly;
      no other mission already records that commit. If the replay cannot be
      run, refuse. Never `git branch --merged`, ancestry, or patch-ids.
- [x] C3: `record-merge <id> --none --reason "<text>"` records
      `merged: false`. A non-empty reason is required.
- [x] C4: `review -> done` refuses without a valid merge block, in
      `canTransition`, with a message giving both commands. The codex gate
      still applies.
- [x] C5: The merge block cannot be written through the generic
      field-update path; only through C2 and C3.
- [x] C6: `missions.md` and the command docs that describe closeout state
      the order: merge, record-merge, then move done, then delete the branch.

## Implementation notes

- Zero npm dependencies; Node built-ins only.
- New lib files ship: `package.json` `files`.
- Release prep (own commit): 4.0.0 if Part C lands (breaking: a mission in
  review needs `record-merge` or `--none` before it can close), else 3.10.0.
- If a part cannot be met as written, its commits are reverted, the reason
  recorded, and the rest continues.

## Out of scope

Renaming codex, findings caps, slicing, dependency enforcement, an agy
provider, acting on the P3 smoke findings.

## Workpad

<!-- Append timestamped entries; do not delete prior entries. -->

### 2026-12-05 18:17
Builder report (Claude Code, unattended). Parts K, A, B and C landed, each in its own commit, in that order: 0c64609 (K), 2d93b85 + 62b0570 (A), 69f2881 + d07b76f + 6f643db (B), 9d3255e (C). The three fix commits answer automated security-review findings raised during the run: the integration branch is read from the main checkout only (62b0570); a mission worktree may tighten its own review but not relax it (d07b76f); the loop's codex.required check fails closed (6f643db). Red first: K 5/5, A 29/31 (+4/6 installer), B 28/46 with the lib alone (+6, +1 for the fixes), C 64/71. npm test 757 passed / 0 failed, local, Windows. Version 4.0.0 (Part C landed; review -> done is breaking). Per-AC evidence, deviations and open questions: _planning/M-0014-gate-report.md.

### 2026-12-05 20:54
Final pass (T1-T6) landed: npm test 807 passed / 0 failed, local, Windows. The last reviewer verdict on this branch was revise (run 3: 0 critical, 2 high). Both high findings were addressed in the final pass and were not re-reviewed, by maintainer ruling. Details: _planning/M-0014-gate-report.md sections 11-13.

### 2026-12-05 21:52
2026-12-05 Reviewer confirmation (CPO review, Claude Desktop; approved
by Allen). First gate report read in full. Read in the worktree: the
merge-record verification, the contract loader and the base
resolution; the resolver by outline only. The three fix passes were
approved on the builder's reports, test counts and passing CodeQL.
Three real Codex reviews ran; each returned revise. The last reviewer
verdict was revise (0 critical, 2 high); both findings were addressed
and not re-reviewed, by maintainer ruling. The merged tree equals the
tested branch tree (c5e3f50). npm test 807 passed / 0 failed in the
builder session, Windows only. The maintainer's own run stopped in the
guard suite because bash resolved to the WSL launcher. Merged as
ac3f73d, PR #32.
