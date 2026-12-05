# M-0014 gate report

Integration branch, review target resolver, merge provenance. Builder:
Claude Code, unattended run, 2026-12-05. Branch
`feat/m-0014-integration-branch-review-target-resolver-merge-provenance`,
cut from `origin/main` at `d59092b`.

## 1. Summary

| Item | Result |
|------|--------|
| Parts landed | K, A, B, C — all four, separate commits, in that order |
| Parts reverted | None |
| Version | 4.0.0 (Part C landed; `review → done` is a breaking change) |
| `npm test` | 757 passed / 0 failed, exit 0, local, Windows 11 |
| Baseline before the mission | 591 passed / 0 failed |
| New test files | `integration-branch.test.js` (32), `review-target.test.js` (52), `merge-provenance.test.js` (71) |
| Extended test files | `cli.test.js` 27 → 33, `mission-closeout.test.js` 4 → 9 |
| `npm pack --dry-run` | 95 files (was 92): + `lib/project-config.js`, `lib/review-target.js`, `templates/project-config.json`; no test file or fixture in the tarball; 267.0 kB packed, 887.5 kB unpacked |
| Smoke | Ran once, real codex: verdict `revise`; 0 critical, 2 high, 1 medium, 0 low; 247 s. Findings listed in section 5, not acted on |
| Mission state | M-0014 in `review/`; M-0013 in `done/` |

## 2. P0 and P1

- P0: `git fetch origin` ran first. Local `main` == `origin/main` ==
  `d59092b`, tree clean.
- P1: worktree `.worktrees/M-0014` cut from `origin/main`, upstream unset.
  Mission filed with `MissionTracker.createMission` on root
  `_planning/missions`; it returned `M-0014`. `required_levels`
  `[L0, L1, L2]`. New files were `git add`-ed when created.

## 3. Commits

| Commit | Part | What |
|--------|------|------|
| `3269975` | P1 | Mission filed |
| `0c64609` | K | M-0013 closeout |
| `2d93b85` | A | Integration branch from project config |
| `62b0570` | A (fix) | Reviews read the integration branch from the main checkout only |
| `69f2881` | B | One review-target resolver |
| `d07b76f` | B (fix) | A mission worktree may tighten its own review, not relax it |
| `6f643db` | B (fix) | The loop's `codex.required` check fails closed |
| `9d3255e` | C | Merge provenance |
| `53734dc` | P2 | Release prep, M-0014 to review |

The three fix commits answer findings from the automated commit security
review that ran during the session (section 8). They are kept as separate
commits after the part they amend, so "one commit per part" holds for K and
C and reads as "one commit plus its fixes" for A and B.

## 4. Per-AC evidence

Every AC has regression tests that were run red before the change. "Red"
counts are from the run made before the implementation existed.

### Part K

| AC | Evidence |
|----|----------|
| K1 | `mission-closeout.test.js`, 5 new tests (5/5 red before): M-0013 is in `done/`; C2, C3, C4 and G1 ticked; C1 and G3 carry "not built, by ruling: agy canary failed"; the workpad holds the reviewer confirmation verbatim. |

### Part A — `integration-branch.test.js` (29/31 red before), `cli.test.js`

| AC | Evidence |
|----|----------|
| A1 | `lib/project-config.js`. Tests: configured value returned; default `main` for absent file, absent key, unparseable file; values failing `^[A-Za-z0-9._/-]+$` throw `INVALID_INTEGRATION_BRANCH` and every caller refuses. |
| A2 | `mission-worktree.js create` bases the worktree on the integration branch and `sync` rebases on it; `evidence-packet.js` diffs against it. Real worktrees on a `develop` fixture. Local branch preferred, then `origin/<branch>`. |
| A3 | `codex-review.js`: `--base` wins, then `integration_branch`, then `diff_base`; `base_source` on the record, the envelope and the L8 log entry. An unsafe value is refused even with `--base`. |
| A4 | `cli.test.js` group "installer — project config (M-0014 A4)", 6 tests (4/6 red before): the template is copied when absent, an existing file is left alone, no new prompt. |

### Part B — `review-target.test.js` (28/46 red with the lib alone)

| AC | Evidence |
|----|----------|
| B1 | Mission only on its branch is found from the worktree (`mission_source: invoking-worktree`); with copies in both checkouts the worktree's is used from the worktree and the root's from the root; root-only mission found from the worktree (`project-root`). |
| B2 | `workspace.branch` resolves → `workspace-branch` from either checkout; branch missing and declared worktree is a worktree root → `declared-worktree`; neither → `project-root`; recorded merge → `integration-branch`. |
| B3 | Absolute path, `..` segment, path outside the root, unsafe characters, a plain directory at the path, and the root of a different repository all degrade to the project root with a warning on stderr. |
| B4 | Loop with a fake fixer that commits on the mission branch while the main checkout's HEAD does not move: counted as progress (was `no-progress`). `reviewHeadSha` exported and tested. |
| B5 | Codex block, workpad entry and L8 log line land on the mission copy that was found, in that mission's own companion directory; with another mission active in the main checkout nothing is written to it. |
| B6 | Config, prompt template and schema are read from the invoking worktree when it has them, else from the main checkout. |
| B7 | `mission_source` and `head_source` on the record file, the stdout envelope and the L8 log `details`. |

### Part C — `merge-provenance.test.js` (64/71 red before)

| AC | Evidence |
|----|----------|
| C1 | 13 tests: both shapes valid; every field checked; the shapes do not mix; unknown keys refused; an invalid block makes any tracker write on that mission throw; round-trip through the serializer. |
| C2 | 30 tests on real repositories. Recorded: squash at the tip, squash onto a moved `main`, older squash named with `--commit`, abbreviated sha, `--no-ff` merge commit, fast-forward, `develop` from project config. Refused: branch does not resolve, no `workspace.branch`, candidate not contained, no tree change from the fork point, unrelated tip, altered squash, partial merge, root commit, unknown sha, a commit another mission records, replay not runnable, no git repository, unsafe `integration_branch`, merged into `main` while the project says `develop`. The library rejects any option but `commit`; the CLI rejects `--branch`, `--integration-branch`, `--base`, `--into`, `--target`, `--onto`. A source scan asserts no `--merged`, `cherry` or `patch-id`. One test shows the branch tip is not an ancestor after a squash and the merge is still recorded; one shows that the tip being an ancestor does not get an unrelated candidate accepted. |
| C3 | 7 tests: `{ merged: false, reason }` only; blank or missing reason refused in the library (throw) and the CLI (exit 1); no git state needed. |
| C4 | 9 tests: refused with no block and with five invalid hand-written blocks; the message carries both commands; `moveMissionState` moves nothing; the gate applies only to `done`; the codex gate still refuses with a valid block, and an accepted required review does not excuse a missing block; CLI `can-transition` and `move` exit 3, then succeed after `record-merge`. |
| C5 | 6 tests: `updateFrontmatter({ merge })` throws for any value; `writeMission` cannot add, change or drop the block but still works with it unchanged; other writers keep it; `update --field merge=…` exits 3. |
| C6 | 5 tests: `missions.md`, `apes-mission.md` and `worktrees.md` each carry a "Closeout order" passage with merge, `record-merge`, move done, delete the branch in that order; `missions.md` documents the block; `mission-cli --help` lists both forms. |

## 5. Smoke

One real review, run once.

- **Setup.** Scratch clone under the system temp directory (outside
  `~/.claude`), branch checked out at `53734dc`, local `main` at `d59092b`.
  The branch's own framework was installed into the clone with
  `node bin/cli.js --local --yes --brownfield --no-ci`, then `enabled` was
  set to `true` in `.dos-apes/codex-review-config.json`.
- **Command.** `node scripts/codex-review.js`, no flags, from the clone's
  root. codex-cli 0.170.0, signed in with ChatGPT.
- **Settings.** Shipped defaults: provider `codex`, model `gpt-6.1-sol`,
  effort `high` (`effort_used: high`), sandbox `read-only`.
- **Record.** `base_source: integration_branch`, `base_sha: d59092b…`,
  `mission_source: none`, `head_source: project-root`,
  `settings_source: working-tree`, `contract_source: working-tree`,
  `prompt_chars: 291340`. The diff was 36 files, +4310 / −300.
- **Result.** Exit 0. Verdict **`revise`**, confidence 0.94. Elapsed
  **247 s** wall clock.
- **Findings by severity.** critical 0, high 2, medium 1, low 0.

Reviewer summary: "The change permits branch-controlled required-review
contracts and fails to resolve remote-only integration branches."

| # | Severity | Category | Where | Finding (reviewer's words, shortened) | Suggested fix |
|---|----------|----------|-------|----------------------------------------|---------------|
| 1 | high | security | `framework/scripts/codex-review.js` 134–138 | When the base revision lacks the prompt or schema, default contract resolution now uses the invoking worktree's files, including for `codex.required` missions. The branch can supply a prompt that omits the diff or a schema permitting only an accept verdict, and the resulting acceptance satisfies the completion gate. Refusing `--contract working-tree` does not protect this fallback. | For required reviews, use a trusted main-checkout fallback when contract files are absent at the base, or refuse the review if no trusted contract exists. |
| 2 | high | correctness | `framework/lib/project-config.js` 118–119 | A configured integration branch is returned as the review base without resolving its ref. If only `origin/develop` exists, `integration_branch: develop` selects the nonexistent `develop` ref, overriding even a working `diff_base: origin/develop`; the review then fails at merge-base. Worktree creation, evidence generation and merge recording do use the origin fallback. | Resolve configured integration branches through `resolveIntegrationRef` before returning the review base, preserving `base_source`. |
| 3 | medium | correctness | `framework/lib/mission-tracker.js` 1236–1243 | An unrelated empty commit after a squash merge passes the tree comparison and is recorded as the mission's merge commit: replaying the branch onto the already-squashed parent changes nothing, and that unchanged tree matches the empty candidate. | Require the replay to change the candidate's parent tree, and add a regression covering an empty commit following a squash merge. |

**Not acted on**, as instructed. Builder's reading, for the reviewer, not
verified by a test: all three look real. Finding 1 is the B6 fallback
(deviation 7 closed the config and `codex.required` side of it, not the
prompt and schema). Finding 2 means A3 does not apply A2's "local, then
origin" rule to the review base. Finding 3 is a hole in C2: the check
"tree change from the fork point" is taken against the branch, not
against the candidate's parent, so a candidate that brings in nothing
can match after the real merge has landed. The duplicate-commit check
does not catch it because the two commits differ.

## 6. Pre-approved items used

| Pre-approval | Used | Detail |
|--------------|------|--------|
| `_planning` filing workaround | Yes | `MissionTracker` on root `_planning/missions` for filing, ticking, workpad entries and both state moves |
| Exporting functions for tests | Yes | `reviewHeadSha` from `codex-review-loop.js`; `validateMergeBlock` from `mission-schema.js`; `loadCodexConfigFor` from `codex-config.js` |
| Fixtures | Yes | `harness.js` (`base`, `cwd` options), `fake-reviewer.js` mode `revise-once`, new `fake-claude.js` |
| Fixing header comments the change made false | Yes | `codex-review.js`, `codex-review-loop.js`, `log-verification.js`, `mission-tracker.js`, `mission-schema.js`, `mission-cli.js` |
| Reversing a test that encodes behaviour an AC changes | Yes | Seven `mission-tracker.test.js` tests moved `review → done` with no merge record; `seedMission` now gives review-state fixtures one (opt out with `merge: null`) |

## 7. Deviations and interpretations

1. **K1.** G1 and G3 existed only in M-0013's workpad, not as acceptance
   lines. They were added to its Acceptance section so they could be ticked
   and marked. C1 and G3 stay unticked, with the marker.
2. **A1.** A value starting with `-` is refused in addition to the regex
   (it would be read as an option by git).
3. **A3.** `integration_branch` outranks `diff_base` only when the key is
   present in the file. With no key, `diff_base` decides, and the default
   `main` is reported as `base_source: default`. A project that never set
   the key sees no change in behaviour.
4. **A3.** The loop forwards only an explicit `--base` to the runner; the
   runner resolves the rest itself.
5. **A2.** `sync` skips the fetch when there is no `origin` remote and
   rebases on the local branch first.
6. **A, after security review (`62b0570`).** Reviews read
   `project-config.json` from the main checkout only, so a branch cannot
   choose its own diff base. `mission-worktree.js` and `evidence-packet.js`
   read it from the checkout they run in.
7. **B6, after security review (`d07b76f`).** The AC says working-tree
   fallbacks read the invoking worktree. Implemented per file: the
   worktree's copy when it exists, else the main checkout's (ignored files
   exist only where they were written). On top of that, because the
   worktree's files sit on the branch under review: a worktree config that
   leaves L8 disabled does not turn it off when the main checkout enables
   it; `codex.required` holds when either copy of the mission declares it;
   when the two copies declare different `workspace` blocks the main
   checkout's decides the head. This narrows a literal reading of B1/B6 in
   the relaxing direction only. A test I had written for the literal
   reading was reversed.
8. **B, after security review (`6f643db`).** The loop's required-skip check
   now treats any value but absent, `null` or `false` as required, as the
   runner does. Before, only a literal `true` counted.
9. **B2.** A review without `--mission` keeps the project root's HEAD, as
   the AC's last fallback says, even when started in a worktree.
10. **C2, fork point.** The fork point is the merge-base of the branch tip
    and the candidate's first parent. A fast-forwarded or merge-committed
    branch has no fork point relative to the integration branch's tip, so
    the tip cannot be used. Consequence: for a candidate whose parent
    already contains the branch, the refusal reads "no tree change" rather
    than "does not reproduce".
11. **C2, containment.** "Contained in the integration branch" is checked
    with `git merge-base --is-ancestor <candidate> <integration tip>`. That
    is ancestry of the candidate, not of the mission branch; the ban on
    ancestry is read as a ban on using it to decide whether the branch was
    merged, which it is never used for.
12. **C2, which integration ref.** Local branch first, then
    `origin/<branch>`, as in A2. After a merge on the host the local branch
    must be pulled before `record-merge`.
13. **C2, project config location.** Read from the main checkout (the
    parent of the git common dir), as reviews do.
14. **C5.** `writeMission` also refuses to add, change or drop the block. It
    is not the "generic field-update path" by name, but it would have been
    the way around it.
15. **C4, order of gates.** The codex gate is checked first, then the merge
    gate, so existing codex-gate refusal messages are unchanged.
16. **Packaging.** New lib files went into `package.json` `files` in the
    commit of the part that added them, not in P2: an existing test fails
    when a module the runner requires does not ship.
17. **Smoke timeout.** The smoke ran with `timeout_seconds` raised from the shipped 300 to 1800 in the scratch clone, so the single permitted run could not be lost to a timeout. Provider, model and effort were the shipped defaults. The run took 247 s, so the shipped timeout would have been enough.

## 8. Automated security review during the run

The session's commit security review raised findings three times. Each was
addressed with a red-first regression test and its own commit:

| After | Finding | Commit |
|-------|---------|--------|
| `2d93b85` | The invoking worktree's `project-config.json` let a branch choose its own diff base | `62b0570` |
| `69f2881` | The worktree's mission copy could drop `codex.required` or repoint the review; the worktree's config could turn L8 off | `d07b76f` |
| `d07b76f` | The loop's `required` check was looser than the runner's | `6f643db` |

## 9. Open questions

0. **The three smoke findings** (section 5): fix before merge, or file as a
   follow-up mission?

1. **Stale local integration branch.** A2 and C2 prefer the local branch. A
   local `main` that is behind `origin/main` gives an old worktree base, and
   makes `record-merge` refuse a merge that exists on origin until the
   branch is pulled. Should either prefer `origin/<branch>` when it is
   ahead, or fetch first?
2. **`/apes-codex-review` still passes `--base main`.** With a non-`main`
   integration branch the flag overrides the config. Should the command
   stop passing it?
3. **No-mission review from a worktree** reviews the project root's HEAD
   (deviation 9). Is the invoking worktree's HEAD wanted there?
4. **A merged mission in review has an empty diff.** Once `merge.merged` is
   true the head is the integration branch, so the diff against it is
   empty and the runner exits 2, as it does for any empty diff. Is a
   distinct outcome wanted?
5. **The fixer still runs in the main checkout** (`claude -p` with
   `cwd: PROJECT_ROOT`), and the loop still runs the main checkout's
   `scripts/codex-review.js`. B4 makes progress visible wherever the fix is
   committed; should the fixer run in the mission worktree?
6. **Which copy of `merge` decides the head.** The head follows the
   `merge` block of the mission copy that was found. A worktree copy that
   claims a merge gets an empty diff (exit 2), never an accept, so this was
   left as is.
7. **Missions that share one branch.** C2 refuses a commit another mission
   already records. Two missions delivered in one PR need `--none --reason`
   on one of them. Is that the intended handling?
8. **Installer copies test files from `framework/lib/`** when run from a
   repository checkout (seen in the smoke clone: `lib/*.test.js`). The npm
   tarball does not contain them, so an `npx` install is not affected.
   Pre-existing; not changed.
9. **This repository's own closeout.** M-0014 itself is now subject to C4:
   after the PR merges, `record-merge` has to run against
   `_planning/missions` before the move to done. `mission-cli.js` is rooted
   at `.planning/missions`, so here it is
   `new MissionTracker({ root: "_planning/missions" }).recordMerge("M-0014")`.

## 10. Not done

- No merge, no push to `main`, no tag, no publish.
- Smoke findings are listed in section 5 and were not acted on. The branch
  ships with a `revise` verdict and three open findings.
