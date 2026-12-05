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

## 11. Fix pass

Second pass on the same branch and PR #32, 2026-12-05, on the maintainer's
rulings F1–F11. Sections 1–10 above describe the first pass and are left as
written; where this section differs, this section is current.

### 11.1 Summary

| Item | Result |
|------|--------|
| Items landed | F1–F9, all. F10 run. None reverted |
| `npm test` | 785 passed / 0 failed, exit 0, local, Windows 11 (first pass: 757) |
| New tests | 28: `review-target.test.js` 52 → 69, `integration-branch.test.js` 32 → 39, `merge-provenance.test.js` 71 → 75 |
| Red before the change | 27 (19 + 5 + 3); the 28th, "all three tracked at the base: the review runs on them", was already true |
| `npm pack --dry-run` | 95 files, unchanged; 270.7 kB packed, 901.4 kB unpacked; no test file or fixture |
| Smoke (second) | Real codex, once: verdict `revise`; 0 critical, 3 high, 0 medium, 0 low; 266 s. Listed in 11.5, not acted on |
| First-pass smoke findings | All three addressed by F1, F2, F3; none of them is reported again |

### 11.2 Commits

| Commit | Items | What |
|--------|-------|------|
| `51e7644` | F3, F8 (Part C) | `recordMerge` refuses a candidate that brings nothing in; pull hint |
| `6c10171` | F2, F7 (Part A) | Review base resolves local-then-origin; commands stop pinning `--base main` |
| `f3c9e6d` | F1, F4, F5, F6 (Part B) | Required reviews from the base only; no-mission head; merged range; fixer cwd |
| `362adf1` | F9 | CHANGELOG `[4.0.0]` and docs |

Grouped by part. Each commit's own tests pass at that commit.

### 11.3 Per-item evidence

| Item | Evidence |
|------|----------|
| F1 | `codex-review.js`: for a mission whose `codex.required` is anything but absent, `null` or `false` in any copy, the run is refused (exit 1, `refused: "required_base"`) unless the config, the prompt and the schema are all tracked at the base revision. The message names each missing file and says to commit it to the integration branch first. 8 tests (group "F1"): nothing tracked; from the worktree; only the config tracked; only prompt and schema tracked; all three tracked (runs, `settings_source` and `contract_source` both `base`); non-boolean flag; required only in the main checkout's copy; non-required and no-mission reviews keep the fallback. |
| F2 | `resolveReviewBase` resolves a configured branch through `resolveIntegrationRef`: local, then `origin/<branch>`; `base_source` stays `integration_branch`. Neither existing throws `INTEGRATION_BRANCH_UNRESOLVED`, which the runner turns into a refusal naming `refs/heads/<b>` and `origin/<b>`. 5 tests (group "F2"), two through the real runner with an origin-only `develop`. `--base` is still passed through unresolved. |
| F3 | `recordMerge` refuses when the candidate's tree equals its first parent's, and when the replayed tree equals that parent's tree. Tests: an empty commit after a real squash is refused both as the default tip and with `--commit`; the real squash named with `--commit` is then accepted; a later non-empty commit whose parent already holds the branch is refused ("changes nothing"). |
| F4 | `resolveReviewHead` with no mission returns the invoking checkout's `HEAD`, `head_source: "invoking-checkout"`. Tests from the main checkout, from a worktree (the main checkout sits on `main`, where the old behaviour was an empty diff) and from a worktree subdirectory. |
| F5 | A mission with `merge.merged: true` is reviewed as `merge.commit` against its first parent: `head_source: "merge-commit"`, `base_source: "merge-parent"`, `base_sha` = the parent. Tests: no `--base` (where `main...main` would be empty); later work on the integration branch is not in the range; `--base` does not change the range. |
| F6 | `resolveFixCwd` (new, in `lib/review-target.js`); the loop passes it to the fix step and puts `fix_cwd_source` on every terminal payload (stdout and `result.json`). Test: a fake fixer that commits in its own cwd, started by a loop run from the main checkout, commits on the mission branch; the main checkout's `HEAD` does not move; the loop ends `accepted`, `fix_cwd_source: "mission-worktree"`. Also: no worktree → project root; a plain directory at the declared path is not used. |
| F7 | `apes-codex-review.md`, `apes-build.md` and `apes-verify.md` no longer pass `--base main`. A test scans every `framework/commands/*.md` and `framework/skills/*.md` for a pinned `--base main`. `allowed-tools-guard.test.js`: 108 passed, unchanged. |
| F8 | `recordMerge` appends "origin/<branch> is ahead of the local <branch>: pull it first …" to any refusal raised while the local integration branch is strictly behind origin's. Tests: the hint appears (library and CLI), the same command succeeds after the pull, and there is no hint when origin is level or absent. |
| F9 | CHANGELOG `[4.0.0]`: F1 added to Breaking with its migration note; F2, F4, F5, F6, F7 in the behaviour list; counts updated. `codex-review-config.README.md` ("Where a review looks", record fields, Known limits), `cross-model-review.md`, `missions.md`, ARCHITECTURE rows, and the headers of `codex-review.js`, `codex-review-loop.js` and `lib/review-target.js`. |

### 11.4 Deviations and interpretations in this pass

1. **F5, which merge block counts.** Beyond the ruling: the block is acted
   on only when its commit is a full object id that resolves and is
   contained in the integration branch; otherwise it is ignored with a
   warning. And when the main checkout has a copy of the mission, that
   copy's `merge` block decides, as its `workspace` block already did. A
   mission that exists only in a worktree is still read from that copy (see
   smoke finding 1).
2. **F5, `base_source`.** A new value, `merge-parent`, since none of the
   existing ones describes it.
3. **F1, when it is checked.** After the merge-base is known and before the
   readiness check, so a required mission with missing base files is a
   refusal even when the reviewer is unavailable. With no merge-base at all
   the run fails as before.
4. **F6, which declaration.** The worktree is taken from the same
   `workspace` block that decides the head (the main checkout's when it has
   a copy). `fix_cwd_source` is set on every terminal payload once the loop
   is past its config gate, including `--no-fix` runs.
5. **F6, no mission.** With no `--mission` the fixer stays in the project
   root, as the ruling's "else" says (see smoke finding 3).
6. **F7, known limit rewritten.** The README's "Pass `--base` explicitly"
   limit became "Set `integration_branch`": without the pin, an install with
   no `project-config.json` falls through to the working-tree `diff_base`
   (see smoke finding 2).
7. **F8, scope.** The hint is added to every refusal from `recordMerge`
   except none; it is computed only when a refusal happens.
8. **Tests reversed.** Three of my own first-pass tests encoded behaviour
   the rulings change (no-mission head twice, merged head once) and one unit
   test used a non-repository root for a configured branch. Three
   required-mission fixtures in the contract and hardening tests now track
   their files at the base.
9. **Commit split.** `codex-review.js` and the loop carry both F2 and Part B
   hunks. Part A's commit was built from the previous commit plus the F2
   hunks only, so each commit is green on its own tests.
10. **Smoke timeout.** Again 1800 s in the scratch clone; the run took
    266 s.
11. **Pre-existing, not touched.** `codex-review-config.README.md` line 274
    reads ``C:UsersName (Work)${T}`` — a mangled example path that is
    already on `main` (line 230 there).

### 11.5 Second smoke

Same setup as section 5: scratch clone under the system temp directory,
branch at `362adf1`, local `main` at `d59092b`, the branch's framework
installed with `node bin/cli.js --local --yes --brownfield --no-ci`,
`enabled: true`, then `node scripts/codex-review.js` with no flags.
codex-cli 0.170.0; provider `codex`, model `gpt-6.1-sol`, effort `high`
(`effort_used: high`).

- **Record.** `base_source: integration_branch`, `base_sha: d59092b…`,
  `mission_source: none`, `head_source: invoking-checkout`,
  `prompt_chars: 357784`. Diff: 41 files, +5255 / −320.
- **Result.** Exit 0. Verdict **`revise`**, confidence 0.94. **266 s**.
- **Findings by severity.** critical 0, **high 3**, medium 0, low 0.

Reviewer summary: "Required reviews can still be redirected to unrelated or
branch-controlled content, and standalone worktree loops run fixes in the
wrong checkout."

| # | Severity | Category | Where | Finding (reviewer's words, shortened) | Suggested fix |
|---|----------|----------|-------|----------------------------------------|---------------|
| 1 | high | security | `framework/lib/review-target.js` 341–345 | When a mission exists only in the invoking worktree, its branch-controlled merge block is trusted without verifying that the named commit delivered that mission. Naming any unrelated non-root commit on the integration branch redirects the review to that commit's diff. A required mission can therefore receive an accepted review without its implementation being reviewed. | Honor merge claims only from a trusted mission copy, or verify their relationship to the mission branch before overriding the review range. |
| 2 | high | security | `framework/commands/apes-build.md` 230–232 | Removing the explicit base exposes existing installations without `project-config.json` to the working-tree config's `diff_base`. A branch can set that value to its own penultimate commit, where it has already changed the reviewer config, prompt and schema. Those files then count as coming from the base and pass the `required_base` checks. The same regression affects the other unpinned commands. | Preserve a trusted default base for installations without project config, or refuse required reviews until a trusted integration branch or explicit base is supplied. |
| 3 | high | correctness | `framework/lib/review-target.js` 464–466 | Without `--mission`, the reviewer now reviews the invoking worktree's HEAD, but the fixer is sent to the project root. A standalone loop started in a feature worktree applies fixes to the main checkout's branch; the reviewed worktree is unchanged, so the loop reports no progress while leaving changes in the wrong checkout. | Use the invoking checkout as the fixer cwd for standalone reviews, matching the standalone review-head resolution. |

**Not acted on**, as instructed. Builder's reading, not verified by tests:
all three look real, and each sits where two rulings meet. Finding 1 is the
gap deviation 1 names (F5 with a worktree-only mission). Finding 2 is F7
meeting F1: F1 trusts "the base", and without the pin the base itself can
come from a file the branch controls; it is the limit deviation 6 documents,
and the reviewer shows it defeats F1 for required missions. Finding 3 is F4
meeting F6.

### 11.6 Open questions after this pass

1. The three findings in 11.5: fix before merge, or a follow-up mission?
   For finding 2 a ruling is needed on what the trusted base is when there
   is no `project-config.json` (refuse a required review, or fall back to a
   fixed `main`).
2. First-pass questions 2, 3, 4 and 5 are settled by F7, F4, F5 and F6.
   Questions 1 (stale local integration branch — F8 now explains it, but
   nothing fetches), 7, 8 and 9 stand.
3. A required mission cannot be reviewed in a project that keeps
   `.dos-apes/` out of git (F1). That is the ruling; it is in the CHANGELOG
   under Breaking.

## 12. Second fix pass

Third pass on the same branch and PR #32, 2026-12-05, on the maintainer's
rulings S1–S7. Where this section differs from sections 1–11, this section
is current. In particular F5 (section 11) is withdrawn.

### 12.1 Summary

| Item | Result |
|------|--------|
| Items landed | S1–S5, all. S6 run. None reverted |
| `npm test` | 796 passed / 0 failed, exit 0, local, Windows 11 (fix pass: 785) |
| Tests | `review-target.test.js` 69 → 80: 5 F5 tests removed, 16 added, 3 changed |
| Red before the change | 14 |
| `npm pack --dry-run` | 95 files, unchanged; 271.8 kB packed; no test file or fixture |
| Smoke (third) | Real codex, once: verdict `revise`; 0 critical, 2 high, 0 medium, 0 low; 219 s. Listed in 12.5, not acted on |
| Second-smoke findings | All three addressed by S1, S2, S3; none is reported again |

### 12.2 Commits

| Commit | Items | What |
|--------|-------|------|
| `0633efa` | S1, S2, S3 | Merged missions not reviewable; required base is the integration branch; fixer cwd |
| `64d5783` | S4, S5 | Trust model sections; CHANGELOG `[4.0.0]` |

### 12.3 Per-item evidence

| Item | Evidence |
|------|----------|
| S1 | Removed from `lib/review-target.js`: `recordedMergeRange`, the integration-ref helper it used, the merge branch of `resolveReviewHead`, `base_override`, and the merge half of `missionForHead`. Removed from the runner: the `merge-parent` override. Added: `mergedAs` (12 lines) and a 4-line exit in the runner. Tests: `merged: true` exits 2 with "already merged as <sha>; review precedes merge", no reviewer call, no record — with the block in the main checkout's copy, in the worktree's copy only, in the main checkout's copy only when started from the worktree, and with `--base`; `merged: false` does not block; the resolver returns the branch head and no `base_override`; the strings `merge-commit`, `merge-parent` and `base_override` are absent from the runner and the resolver. |
| S2 | `resolveRequiredReviewBase` (new, `lib/project-config.js`), called by the runner for a mission that requires L8. 9 tests (group "S2"): `diff_base` naming the branch tip is ignored, from the main checkout's config and from the worktree's; a configured `integration_branch` is used (`base_source: integration_branch`), else `main` (`default`); `--base main` and `--base <same sha>` accepted; `--base` on another commit refused (exit 1, `refused: "base"`, both names in the message); `--base` that does not resolve refused; integration branch resolving nowhere refused naming both refs, with and without `--base`; required only in the main checkout's copy still applies from the worktree; non-required and no-mission reviews keep `flag` and `diff_base`. |
| S3 | `resolveFixCwd` falls back to the invoking checkout; `fix_cwd_source` is `mission-worktree` or `invoking-checkout` (`project-root` is gone). Test: a loop with no `--mission` started in a worktree — the fake fixer runs there, its commit is on that worktree's branch, the main checkout's `HEAD` does not move, and the loop ends `accepted` on iteration 2. Also: an unknown or absent mission, or a mission without a worktree, started from a second worktree, never yields the main checkout. |
| S4 | "Trust model" section in `codex-review-config.README.md` (before Failures) and in `cross-model-review.md` (before "When this skill is loaded"): what a required review guarantees, what it does not, and the six record fields to check. |
| S5 | CHANGELOG `[4.0.0]`: two Breaking entries added (required base; merged mission not reviewable), the F5 entry replaced, fixer cwd and counts updated. Also `missions.md`, ARCHITECTURE rows, the README's `diff_base` field, record-field table, "Where a review looks" and Known limits, and three script headers. |

### 12.4 Deviations and interpretations in this pass

1. **S1, which copy.** `merged: true` in either copy — the one found or the
   main checkout's — makes the mission unreviewable. A branch can therefore
   block its own review by claiming a merge; it cannot get one accepted.
2. **S1, the loop.** The loop was not changed: it starts the runner, which
   exits 2, and the loop reports that as it reports any runner exit 2. Not
   tested separately.
3. **S1, no commit in the block.** A `merged: true` block without a commit
   prints "already merged as (no commit recorded)". The schema already
   rejects such a block on write.
4. **S2, `base_source`.** `integration_branch` when the key is set,
   `default` when the fallback `main` is used; never `flag` or `diff_base`
   for a required review, even when an accepted `--base` was given.
5. **S2, where the check runs.** After the mission is resolved, before the
   merge-base. The integration branch is read from the main checkout's
   project config only, as before.
6. **S2, the loop's packet.** The loop still computes its own base name for
   the feedback packet with the non-required order, so for a required
   mission whose `diff_base` differs the packet can name a different base
   than the one reviewed. The review itself is unaffected. Left as is.
7. **S3, the mission's worktree is not checked against the reviewed
   branch.** As ruled: "the mission's worktree when the resolver found
   one". See smoke finding 2.
8. **Net size.** The pass prefers deletion as asked, but S2 adds a function
   and the two doc sections add text: `lib/review-target.js` shrank, the
   branch diff grew from +5255 to +5589 lines, most of it tests and docs.
9. **Smoke timeout.** Again 1800 s in the scratch clone; the run took
   219 s.

### 12.5 Third smoke

Same setup as sections 5 and 11.5: scratch clone, branch at `64d5783`,
local `main` at `d59092b`, framework installed with
`node bin/cli.js --local --yes --brownfield --no-ci`, `enabled: true`, then
`node scripts/codex-review.js` with no flags. Provider `codex`, model
`gpt-6.1-sol`, effort `high` (`effort_used: high`).

- **Record.** `base_source: integration_branch`, `base_sha: d59092b…`,
  `mission_source: none`, `head_source: invoking-checkout`,
  `prompt_chars: 383022`. Diff: 41 files, +5589 / −320.
- **Result.** Exit 0. Verdict **`revise`**, confidence 0.94. **219 s**.
- **Findings by severity.** critical 0, **high 2**, medium 0, low 0.

Reviewer summary: "The resolver can redirect a required review to unrelated
content and run fixes on a different branch from the one reviewed."

| # | Severity | Category | Where | Finding (reviewer's words, shortened) | Suggested fix |
|---|----------|----------|-------|----------------------------------------|---------------|
| 1 | high | security | `framework/lib/review-target.js` 390–396 | When the root mission has no workspace block, the worktree copy's branch declaration is kept. Workspace is optional, so a valid required mission can acquire a branch-controlled `workspace.branch` pointing to an unrelated decoy branch. The root's `codex.required` still applies, but the runner reviews the decoy diff and can record its acceptance against the original mission. | When a root copy exists, make its workspace authoritative even when absent: drop the worktree-supplied workspace and use the trusted fallback, or refuse until a trusted workspace is declared. |
| 2 | high | correctness | `framework/lib/review-target.js` 430–432 | `checkDeclaredWorktree` verifies repository membership but not which branch that worktree has checked out. If the declared worktree has since switched branch or detached, the fixer is sent to that checkout; fixes modify unrelated work and the loop reports no progress. | Match the fix checkout's attached branch to the resolved review head before launching the fixer; use a matching checkout or refuse. |

**Not acted on**, as instructed. Builder's reading, not verified by tests:
finding 1 describes code from the first pass (`d07b76f`) that this pass did
not touch — the main checkout's `workspace` block wins only when it has
one. Finding 2 is deviation 7. Both are narrower than the previous run's:
each needs a mission file or a worktree in a particular state.

### 12.6 Open questions after this pass

1. The two findings in 12.5: fix before merge, or a follow-up mission?
   Finding 1 needs a ruling: when the main checkout's copy declares no
   workspace, ignore the worktree copy's (review the main checkout's
   `HEAD`, usually an empty diff from a worktree) or refuse.
2. The mission file itself is only trusted when the main checkout has a
   copy. A mission that exists only on its branch is read from the branch,
   including `codex.required`. The Trust model sections say inputs live in
   the repository; they do not spell this case out.
3. Section 11.6 question 2 and first-pass questions 1, 7, 8 and 9 stand.

## 13. Final pass

Fourth pass on the same branch and PR #32, 2026-12-05, on the maintainer's
rulings T1–T6. No smoke run, as ruled.

The last reviewer verdict on this branch was revise (run 3: 0 critical, 2 high). Both high findings were addressed in the final pass and were not re-reviewed, by maintainer ruling.

### 13.1 Summary

| Item | Result |
|------|--------|
| Items landed | T1–T6, all. None reverted |
| `npm test` | 807 passed / 0 failed, exit 0, local, Windows 11 (second fix pass: 796) |
| Tests | `review-target.test.js` 80 → 91: 11 added |
| Red before the change | 9 of the 11; "a worktree-only required mission is unchanged" and "a mission that does not require L8 is unchanged" were already true |
| `npm pack --dry-run` | 95 files, unchanged; no test file or fixture |
| Smoke | Not run |

### 13.2 Items

| Item | What changed | Evidence |
|------|--------------|----------|
| T1 | `resolveReviewTarget` reports `root_workspace_missing` (the main checkout has its own copy of the mission and that copy has no `workspace` block). For a mission that requires L8 the runner refuses on it: exit 1, `refused: "workspace"`, saying to declare `workspace.branch` in the main checkout's copy. | 6 tests (group "T1"): refused with no workspace in the main checkout's copy; refused when the worktree's copy names a decoy branch; refused when only the main checkout's copy is required; with a workspace in the main checkout's copy, its branch is reviewed even when the worktree's copy names a decoy; worktree-only required mission unchanged; non-required mission unchanged. No reviewer call and no record on a refusal. |
| T2 | `fixCheckoutMismatch` (new, `lib/review-target.js`); the loop calls it before each fix step. When the fixer would run in a mission worktree that is not on the reviewed branch, the fixer is not started and the loop ends `no-progress` with "Fix step not run: the mission worktree is on branch <found> (or detached), but the review is of branch <expected>". | 2 tests: worktree switched to `feat/elsewhere`, and worktree detached. In both the fake fixer's log is empty, the worktree's `HEAD` is unchanged, and the message names both. |
| T3 | Every review record, the stdout envelope and the L8 log entry carry `head_sha` (the commit) and `head_ref` (the branch reviewed; for a `HEAD`-based head the branch that checkout is on, or `HEAD` when detached). They did not before. | 3 tests (group "T3"): mission review (record, envelope, log entry); no mission from a worktree; detached checkout. |
| T4 | One sentence added to the Trust model section of `codex-review-config.README.md` and of `cross-model-review.md`. The README's record-field table, "Where a review looks" and fix-step text also updated. | — |
| T5 | This section; the statement above is also in M-0014's workpad. | — |
| T6 | CHANGELOG `[4.0.0]`: one Breaking entry (T1), the fix-step and record-field entries, counts. | — |

### 13.3 Deviations and interpretations in this pass

1. **T1, scope of "the main checkout has a copy".** The refusal applies
   when the review found the mission in another checkout (the worktree) and
   the main checkout has its own copy without a `workspace` block. It does
   **not** apply when the mission is read from the main checkout itself —
   started there, or started in a worktree that has no copy. In that case
   no branch-held declaration is in play: the head is the main checkout's
   `HEAD`, as before. Read literally, T1 would also refuse those, which
   would refuse every required review of a mission without a `workspace`
   block in a project that does not use worktrees. Conservative option
   taken; the maintainer may want the literal reading.
2. **T1, non-required missions.** Unchanged: when the main checkout's copy
   has no workspace, the worktree copy's is still used.
3. **T2, terminal state.** "No new modes": the loop ends in the existing
   `no-progress` state, exit code as for any `no-progress`, with the
   message above. The check runs before every fix step, not once.
4. **T2, when it applies.** Only when the fixer's cwd is the mission
   worktree and the head is a branch (`head_source: workspace-branch`).
   When the head is the worktree's own `HEAD` (`declared-worktree`) the
   worktree is what is reviewed, whatever it has checked out.
5. **T3, `head_sha` timing.** Read when the target is resolved, immediately
   before the diff; the diff itself still names the branch.
6. **T3, `head_ref` for a detached checkout** is the literal `HEAD`.

### 13.4 Open after this pass

1. Deviation 1 above.
2. The two run-3 findings were addressed by T1 and T2 and not re-reviewed.
3. Section 12.6 questions 2 and 3 stand.
