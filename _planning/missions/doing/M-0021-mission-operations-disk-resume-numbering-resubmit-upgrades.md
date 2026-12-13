---
id: M-0021
schema_version: 2
title: "Mission operations: disk, resume, numbering, resubmit, upgrades"
state: doing
created: 2026-12-13
updated: 2026-12-13
workspace:
  branch: feat/m-0021-mission-operations
  worktree: .worktrees/M-0021
---

## Context

Target 4.5.0. Follow-up to M-0020 (4.4.0, merged as 3071960, PR #38).
Source: field notes from four more missions of a product built on
--runtime agy (macOS, Expo, iOS simulator), covering 4.3.0 and the first day
of 4.4.0.

Facts verified by the CPO on main (3071960, v4.4.0):

- Nothing in the framework checks free disk space. In the field each mission
  worktree is about 12 GB; the disk filled and a mission crashed mid-build.
- apes-build has a resume check only for PRD mode (Phase 0). Mission mode has
  none. After the crash the uncommitted work was recovered with a
  hand-written prompt.
- createMission takes its number from generateNextId, which looks only at the
  current checkout. Two different missions carried the same number in the
  field.
- Known from M-0020 (gate report item 13): a mission sent back from review to
  doing cannot be resubmitted, because the packet destination already exists.
- The installer never changes an existing .agents/hooks.json. 4.3.0 (evidence
  guard) and 4.4.0 (Stop handler timeout) both left users a hand edit.
- verify-run.js has no retry. An iOS simulator startup timeout needed a
  manual rerun.
- The README tells agy users to add two commands to the agy "Command
  Allowlist" by hand.

## Acceptance

- [ ] K: M-0020 closeout. recordMerge("M-0020", { commit: "3071960" }) on
      root _planning/missions; on success the reviewer confirmation is
      appended verbatim and M-0020 moves review -> done; a refusal is recorded
      verbatim and M-0020 stays in review/.
- [ ] A1: scripts/check-disk.js (shipped), fs.statfsSync, min_free_gb default
      5, exit 0/3/1, "cannot check" exits 0.
- [ ] A2: apes-build runs check-disk.js before creating a worktree;
      mission-worktree.js create refuses below the threshold; --force
      overrides and says so.
- [ ] A3: closeout removes the worktree only when the merge record exists,
      the worktree is clean and its HEAD is the recorded branch_tip;
      mission-worktree.js list --sizes.
- [ ] A4: project-config.json cleanup_commands run at closeout, not fatal.
- [ ] A5: tests for A1 to A4.
- [ ] B1: mission-cli.js resume-brief <id>, read-only, exit 2 and 3.
- [ ] B2: /apes-build --mission <id> --resume, both runtimes.
- [ ] B3: tests for resume-brief; documented in the missions skill and README.
- [ ] C1: every way two mission files can share a number, established and
      reported.
- [ ] C2: tracker operations fail on a shared number; mission-cli.js validate
      (exit 3); generateNextId reads every branch and worktree through git;
      authoring skills; the post-merge CI template runs validate.
- [ ] C3: tests for each C1 path.
- [ ] D: resubmit after rejection works; the earlier packet is kept and
      linked from the new summary.
- [ ] E1: re-install upgrades framework-owned hook groups in an existing
      .agents/hooks.json; --dry-run; edited groups reported and left alone.
- [ ] E2: the same for .claude/settings.json hook entries, or the reason not.
- [ ] E3: tests for E1 and E2.
- [ ] F: verification.json "retries" 0, 1 or 2; one runner entry per attempt;
      the packet summary says "passed on attempt k of n".
- [ ] G: agy Command Allowlist written by the installer only if its storage
      is documented; otherwise documentation only. README runbook note.
- [ ] P: docs, CHANGELOG [4.5.0], version bump, tests wired, tarball
      inspected, gate report, branch pushed, pull request opened, CI watched.

## Implementation notes

Order: Step 0, Step 1, K, A, B, C, D, E, F, G, P. One commit per part where
practical. Red-first TDD. Zero npm dependencies. Every new shipped script is
in package.json files; nothing under tools/ ships.

## Out of scope

- Recurring-class detection in the review loop; the escalation check in CI;
  wider escalation paths; whether the agy fixer needs
  --dangerously-skip-permissions.
- The spec challenger, criteria that name their proof, a decision-basis field.
- Stack presets, a mobile verification level, a merge queue, run records,
  benchmarks.

## Workpad

<!-- Append timestamped entries; do not delete prior entries. -->
