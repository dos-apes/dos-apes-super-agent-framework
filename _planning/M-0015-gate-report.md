# M-0015 gate report

Hook runner for a broken bash, repository CI, M-0014 closeout. Builder:
Claude Code, unattended run, 2026-12-05. Branch
`feat/m-0015-hook-runner-for-a-broken-bash-repository-ci-m-0014-closeout`,
cut from `origin/main` at `ac3f73d`. PR #33.

## 1. Summary

| Item | Result |
|------|--------|
| Parts landed | K, A, B: all three, in that order. K and A are one commit each; B is two (section 3) |
| Parts reverted | None |
| K1 | **Succeeded.** `recordMerge("M-0014", { commit: "ac3f73d" })` recorded the merge at the first attempt. No refusal; the no-merge path was not used |
| Version | 4.1.0 |
| `npm test`, local | 865 passed / 0 failed, exit 0, Windows 11 (ARM64), Node 24.19.0 |
| Baseline before the mission | 807 passed / 0 failed (same machine, at `ac3f73d`) |
| CI, first run (`bd8d4aa`) | All four jobs passed. ubuntu-latest: 861 / 0 on Node 22 and on Node 24. windows-latest: 865 / 0 on Node 22 and on Node 24 |
| Linux defects | **None found.** No code or harness change was needed for Linux |
| New test files | `run-hook.test.js` (42 on Windows, 41 on Linux), `repo-ci.test.js` (10) |
| Extended test files | `mission-closeout.test.js` 9 → 14, `cli.test.js` 33 → 34 |
| `npm pack --dry-run` | 96 files (was 95): + `framework/scripts/run-hook.js`. Nothing under `.github/`, no test file, no fixture. 276.5 kB packed, 922.6 kB unpacked (before the release-prep commit; the CHANGELOG is not shipped) |
| Mission state | M-0015 in `review/`; M-0014 in `done/`; M-0010 in `review/` |
| CI on the final commit | Not in this file: it is watched after the last push. See PR #33 and the builder's final message |

## 2. P0 and P1

- P0: `git fetch origin` ran first. Local `main` == `origin/main` ==
  `ac3f73d1db79402390a9d9aa3a7d3e37b75e2e1f`, tree clean.
- P1: worktree `.worktrees/M-0015` cut from `origin/main` with
  `--no-track`; no upstream is configured. Mission filed with
  `MissionTracker.createMission` on root `_planning/missions`; it returned
  `M-0015`, as expected. `required_levels` `[L0, L1, L2]`. New files were
  `git add`-ed when created.

## 3. Commits

| Commit | Part | What |
|--------|------|------|
| `60305fb` | P1 | Mission filed, todo → doing |
| `abf50c8` | K | M-0014 closeout |
| `e3a4ec0` | A | `scripts/run-hook.js`; guards launched through it; guard suites use its resolver |
| `bd8d4aa` | B | `.github/workflows/test.yml`, its tests, M-0010 todo → doing |
| `8515b78` | B | M-0010 doing → review, after the run was green |
| `e172f31` | P2 | Release prep, M-0015 to review |
| (next) | P3 | This report. Also corrects one count ("four" Windows-only tests is five) in the CHANGELOG and, by an appended entry, in M-0010's workpad |

Part B is two commits: the M-0010 workpad cites the run, so it could only
be written after the workflow commit had been pushed and had run.

## 4. K1 and K2

**K1 result: recorded.** Run in the worktree, with `MissionTracker` on root
`_planning/missions`:

```
RECORDED {
  "path": "_planning\\missions\\review\\M-0014-integration-branch-review-target-resolver-merge-provenance.md",
  "merge": {
    "merged": true,
    "commit": "ac3f73d1db79402390a9d9aa3a7d3e37b75e2e1f",
    "branch_tip": "0c70cb2ac46cf5b4edf1ae8b72e9984ed134138e",
    "integration_branch": "main",
    "merged_at": "2026-12-05T21:52:07.280Z"
  }
}
```

Checked independently before the call: `ac3f73d^{tree}` and the tree of the
local branch tip `0c70cb2` are both
`c5e3f50b2c71794b58134b0ab963a4fcfac0c07f`, which is the tree named in the
reviewer confirmation. The local branch and `origin`'s copy are at the same
commit.

**K2.** All 18 acceptance lines of M-0014 were already ticked on `main`, so
there was nothing left to tick. The reviewer confirmation entry was appended
with `appendWorkpadEntry`, line breaks as given. `canTransition("M-0014",
"done")` returned `{"allowed":true,"reason":"ok"}` and the mission moved
`review → done`. The committed file was read back after the commit
(`git show HEAD:…`): the merge block and the entry are in it.

| AC | Evidence |
|----|----------|
| K1, K2 | `mission-closeout.test.js`, 5 new tests (5/5 red before): M-0014 is in `done/` and nowhere else; `state: done`; the merge block names the full `ac3f73d…` id, branch tip `0c70cb2…` and `main`; every acceptance line is ticked; the workpad holds the reviewer confirmation verbatim, line for line. |

## 5. A1: the reproduction

Done before any change to the code, on the tree at `abf50c8`.

**Setup.** A scratch project outside the repository and outside
`~/.claude`: `git init -b main`, one commit, `scripts/` copied from
`framework/scripts`. A directory holding a fake `bash` that prints one line
and exits 1. For each guard, the `command` string was read out of
`framework/settings.json` and run through `sh -c`, from the project root,
with hook JSON on stdin that the guard must block: a `Write` to a file in
the checkout on `main`, and a `Bash` call of `npm publish`. Each line was
run twice: with the normal PATH, and with the fake directory first on PATH.

**Output, unchanged code** (the exit code is the last field):

```
{"block": true, "message": "Cannot edit files on main branch. Create a feature branch first, or write inside the mission worktree (.worktrees/<id>)."}
real bash   | bash scripts/guard-main-branch.sh | exit 2
fake bash: no usable distribution
broken bash | bash scripts/guard-main-branch.sh | exit 1
dos-apes guard: blocked forbidden command — npm publish/version/dist-tag/unpublish/deprecate mutates the npm registry. This operation is human-only under the shipped permission policy (see SECURITY.md); ask the maintainer to run it. If your command merely QUOTED a forbidden string (e.g. in a commit message or echo), rephrase the quoted text so it no longer spells the command and retry.
real bash   | bash scripts/guard-forbidden-commands.sh | exit 2
fake bash: no usable distribution
broken bash | bash scripts/guard-forbidden-commands.sh | exit 1
```

**Exit 1 where exit 2 is required, from both guards.** That is the defect:
Claude Code treats exit 1 from a hook as a non-blocking error and lets the
call through.

**The real case, same machine.** `C:\Windows\System32\bash.exe` is the WSL
launcher and this machine has no distribution it can start
(`execvpe(/bin/bash) failed: No such file or directory`); `bash -c "echo
ok"` through it exits 1. With `C:\Windows\System32` first on PATH:

```
old line (bash scripts/guard-forbidden-commands.sh)                          exit 1
new line (node scripts/run-hook.js --blocking scripts/guard-forbidden-commands.sh)  exit 2
```

**The same script, after the change** (the lines are now read from the new
`settings.json`):

```
real bash   | node scripts/run-hook.js --blocking scripts/guard-main-branch.sh | exit 2
broken bash | node scripts/run-hook.js --blocking scripts/guard-main-branch.sh | exit 2
real bash   | node scripts/run-hook.js --blocking scripts/guard-forbidden-commands.sh | exit 2
broken bash | node scripts/run-hook.js --blocking scripts/guard-forbidden-commands.sh | exit 2
```

In the "broken bash" rows the fake is skipped and the guard runs under Git
for Windows' bash, so the message on stderr is the guard's own. The case
where no bash works at all is covered by the tests below (exit 2, one line).

## 6. Per-AC evidence

"Red" counts are from runs made before the implementation existed.

### Part A: `run-hook.test.js` (39 of 43 red before; one of the 43 is POSIX-only)

The four that were green before: the fixture self-check, "no script named,
no `--blocking`: exit 1" (Node's own exit code for a missing module), and
two A3 checks that are true of the old lines too (no `|| true` on a guard;
the other hooks unchanged).

| AC | Evidence |
|----|----------|
| A1 | Section 5. Kept as regression tests, run through a shell exactly as `settings.json` has the lines, in a fixture project: with a broken bash first on PATH each guard exits 2 on a call it must block and 0 on a call it must allow (4 tests, plus one that the block message is the guard's own); with only a broken bash, and with no bash at all, each guard exits 2 with one line on stderr, also for a call the guard would have allowed (6 tests). |
| A2 | `framework/scripts/run-hook.js`, 221 lines, requires `fs`, `path`, `child_process` only (asserted by a source scan). Resolver, 8 tests: the bash found passes the probe; a broken bash is skipped and listed in `tried` with a reason; nothing on PATH gives `path: null`; a broken bash first does not win over a working one later; an empty or missing PATH does not throw; on Windows the chosen bash has `source: "git-for-windows"`, and the System32 launcher is never chosen ahead of it. Candidate order, 7 tests on a made-up directory layout, nothing executed: Git's `bin\bash.exe` then `usr\bin\bash.exe` come before an earlier PATH entry; git found at `clangarm64\bin\git.exe` still gives the Git root; no duplicates; `Path` is read; `CLAUDE_CODE_GIT_BASH_PATH` first; no Git candidate without git on PATH; POSIX order. Runner, 9 tests: stdin and arguments reach the script and its exit code (7) comes back; `--blocking` does not change it; `--blocking` with only a broken bash, and with none, exits 2 with one line on stderr and nothing on stdout; without `--blocking` exit 1; no script named. |
| A3 | `framework/settings.json`: both guard `command` values are `node scripts/run-hook.js --blocking scripts/<guard>.sh`. 3 tests: the two lines exactly; no `\|\| true` or stderr redirect on them; the eight other hook commands compared verbatim against the list from `main`. `allowed-tools-guard.test.js`: 108 passed, unchanged. Packaging tests in `cli.test.js`: green, and `run-hook.js` added to the files that must ship. |
| A4 | Both guard suites `require("./run-hook.js")` and drive the guard with `findBash().path`. 5 tests: each suite run with only a broken bash on PATH exits 1 with exactly one line of output, which says "no working POSIX bash", has no per-test marks and does not say "skipped"; each suite run with a broken bash first and a working one later runs fully and passes; neither source has a skip path left. Before: 10 and 54 per-test failures with a broken bash (seen in the red run; the maintainer's own run of M-0014 stopped in this suite), or "guard tests skipped" and exit 0 when `bash` was absent. |
| A5 | CHANGELOG `[4.1.0]`, section "Action needed on an existing install": says an existing install keeps its old hook lines, and gives the two old lines and the two replacement lines. The same two lines are in `settings.README.md` and referenced from the README's troubleshooting entry. |

### Part B: `repo-ci.test.js` (7 of 10 red before the workflow existed)

| AC | Evidence |
|----|----------|
| B1 | `.github/workflows/test.yml`. Tests: exists; triggers are exactly `pull_request` to `main` and `push` to `main`, never `pull_request_target`; top-level `permissions` is exactly `contents: read`, the only permissions block, no `write`; no `secrets` context and no token reference; every `uses:` is `owner/repo@<40 hex> # vX.Y.Z`; matrix `[ubuntu-latest, windows-latest]` × `[22, 24]`, `fail-fast: false`; `run: npm test`, no `continue-on-error`, no `\|\| true`; `persist-credentials: false`. Pins resolved with `gh api repos/<action>/releases/latest` and `…/git/ref/tags/<tag>` (both tags are lightweight, so the ref is the commit): `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1` (v7.0.1), `actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` (v7.2.0). |
| B2 | `npm pack --dry-run`: 96 files, none under `.github/`. Asserted twice: `cli.test.js` "nothing from .github/ ships" on the real pack output, and `repo-ci.test.js` on `package.json` `files`. |
| B3 | First run, PR #33 at `bd8d4aa`: https://github.com/dos-apes/dos-apes-super-agent-framework/actions/runs/47575287479 . All four jobs passed with no change. Section 7. `engines` is unchanged (`>=18.0.0`), asserted by a test. |
| B4 | M-0010 moved todo → doing (`bd8d4aa`) → review (`8515b78`). AC-1, AC-2, AC-3, AC-6 ticked. AC-4 and the second half of AC-5 are left unticked and marked maintainer only. Section 9, items 13 and 14. |

### Release

| AC | Evidence |
|----|----------|
| P2 | `e172f31`: `package.json` 4.1.0; CHANGELOG `[4.1.0]`; ARCHITECTURE: a row in the hook scripts table, a line in the tree and a Version History row; `run-hook.js` is in `package.json` `files` (since `e3a4ec0`, see 9.3). M-0015 in `review/`. |
| P3 | This file; the branch is pushed and PR #33 is open. The checks on the final commit are watched after the push that carries this file, so their result is in the PR and in the builder's final message, not here. The P3 line in the mission is left unticked for that reason. |

## 7. CI and Linux

First run: `bd8d4aa`, run 47575287479.

| Job | Result | Time | Tests (counted from the job log) |
|-----|--------|------|----------------------------------|
| npm test (ubuntu-latest, Node 22) | pass | 49 s | 861 passed, 0 failed, 21 suites |
| npm test (ubuntu-latest, Node 24) | pass | 47 s | 861 passed, 0 failed, 21 suites |
| npm test (windows-latest, Node 22) | pass | 7 m 44 s | 865 passed, 0 failed, 21 suites |
| npm test (windows-latest, Node 24) | pass | 7 m 21 s | 865 passed, 0 failed, 21 suites |
| Analyze (javascript-typescript) | pass | 51 s | |
| CodeQL | pass | 4 s | |

**Linux fixes: none.** The suite had never run on Linux. It passed on the
first attempt, so there is no fix to record and no test was changed,
skipped or weakened for Linux.

Because 49 seconds against more than 7 minutes looked like it could be a
suite that had quietly not run, the four job logs were downloaded and
compared test by test. Every suite reports on every job, and no suite took
a no-op or skip path. The lists of passing tests differ by exactly six
names, all platform-gated in the test files themselves:

- Windows only (5): the backslash target path test in
  `guard-main-branch.test.js`; two in `codex-review.test.js` (a reviewer
  shim in a directory with a space; an argument with a shell metacharacter
  through a `.cmd` shim); two in `run-hook.test.js` (Git for Windows' bash
  is chosen; the System32 launcher is never preferred). The two `run-hook`
  ones are new in this mission.
- POSIX only (1): `run-hook.test.js` "off Windows the candidates are PATH
  entries named bash", which needs a `:`-separated PATH.

865 − 5 + 1 = 861. Why Windows takes nine times as long was not
investigated; the suite spends most of its time starting `git` and `node`
processes, which is the likely cause.

On windows-latest the test "with git on PATH, the bash chosen is Git for
Windows' own" passed, on a runner that also has the WSL launcher in
System32.

## 8. Pre-approved items used

| Pre-approval | Used | Detail |
|--------------|------|--------|
| `_planning` filing workaround | Yes | `MissionTracker` on root `_planning/missions` for filing, `recordMerge`, ticking, workpad entries and all five state moves (M-0015 ×2, M-0014, M-0010 ×2) |
| Exporting functions for tests | Yes | `run-hook.js` exports `findBash`, `bashCandidates`, `probeBash`. `findBash` is also what the guard suites use |
| Fixtures | Yes | Built at run time in a temp directory by `run-hook.test.js`: a broken `bash`, a `node` shim, a git project with `scripts/`. Nothing added under `fixtures/` |
| Fixing header comments the change made false | Yes | The comment in `bin/cli.js` `customizeSettings` ("Hook commands ship in their original `bash scripts/*.sh` form"), and the headers of both guard test files |
| Reversing a test that encodes behaviour an AC changes | Yes | `cli.test.js` "customizeSettings output contains no run-hook.cmd on any platform" asserted the two guards ship as `bash scripts/guard-*.sh`. It now asserts the runner form, that no guard is launched through a bare `bash`, and that another hook still has the bash form |

## 9. Deviations and interpretations

1. **The PR was opened before P3, as a draft.** The workflow triggers on
   `pull_request` to `main` and on pushes to `main`. A push of the mission
   branch alone starts nothing, so B3 could not be met without a PR. PR #33
   was opened as a draft right after the Part B commit and is completed in
   P3.
2. **Part B is two commits** (section 3).
3. **`run-hook.js` went into `package.json` `files` in Part A, not P2.**
   A2 says "new shipped", `settings.json` refers to the file from that
   commit on, and the packaging test was extended to require it. A Part A
   commit without it would ship hook lines that point at a missing file.
   P2 confirms the entry.
4. **A5's CHANGELOG text landed in the P2 commit**, with the rest of
   `[4.1.0]`. The two lines are also in `settings.README.md`, which is
   Part A.
5. **A2, `CLAUDE_CODE_GIT_BASH_PATH` is tried first on Windows**, when it
   names an existing file. Not in the AC. It is the variable Claude Code
   and the shipped README already tell a user to set when Git Bash is
   somewhere unusual, and it is probed like every other candidate.
6. **A2, "derived from where git is installed".** For each `git.exe` on
   PATH, the nearest ancestor directory (up to three levels) that has
   `bin\bash.exe` or `usr\bin\bash.exe`. `git` is not started. No fixed
   location (`C:\Program Files\Git`, `/bin/bash`) is tried: with git off
   PATH and no bash on PATH the result is "no working bash". This keeps
   the no-bash tests independent of what the machine has installed.
7. **A2, `bin\bash.exe` before `usr\bin\bash.exe`.** `bin\bash.exe` is the
   entry point that sets up Git's own PATH, so `grep`, `tr` and `dirname`
   resolve when the hook is not started from Git Bash.
8. **A2, the probe has a 3 second limit per candidate.** A candidate that
   does not answer is skipped.
9. **A2, a script that is missing does not block.** The runner returns the
   script's exit code as the AC says; bash gives 127 for a missing file,
   and Claude Code does not block on 127. Blocking there would stop every
   call in an install whose `scripts/` is incomplete. Open question 2.
   **Superseded by the follow-up fix, section 12: it now blocks.**
10. **A2, beyond "no working bash".** With `--blocking` the runner also
    exits 2 when no script is named, when bash cannot start the script, and
    when the script is killed by a signal. In each case the guard did not
    run.
11. **A4, what "the same resolver" covers.** The guard suites take the
    bash from `findBash()` and start the guard script with it directly, as
    before. They do not go through `run-hook.js` itself; the runner end to
    end, including the real `settings.json` lines, is `run-hook.test.js`.
12. **Hook timeouts are unchanged** (5 s and 10 s). Measured locally: the
    runner adds about 0.3 s to a guard call (1.05 s against 0.79 s).
13. **M-0010 AC-4 (negative control) was not done.** It needs a throwaway
    branch with a failing commit and its own PR. The run was authorised to
    push the mission branch and open the PR, nothing else. No job failed
    on PR #33 either, so there is no red run to cite. The only evidence
    that the check can fail is that `npm test` exits non-zero on a failing
    suite locally.
14. **M-0010 AC-5, second half** (whether the check becomes required in
    the `Main` ruleset) is the maintainer's decision and is not recorded.
15. **M-0010 AC-6.** CLAUDE.md "Commands" now names `npm test` and the
    workflow. The README was left alone: it does not describe verification
    of the Framework itself.
16. **M-0010 was delivered on M-0015's branch**, not on the branch its own
    frontmatter declares (`feat/m-0010-…`, which does not exist). Open
    question 1.
17. **K2, nothing to tick.** M-0014's acceptance lines were all ticked
    already.
18. **K1, `merged_at`** is the time `recordMerge` ran, not the time of the
    merge on GitHub. That is how the library defines it.
19. **`repo-ci.test.js` is a no-op outside this repository** (no
    `_planning/` beside it), like `mission-closeout.test.js`.
20. **The workflow has no install step** and no dependency cache: the
    package has no dependencies and no lockfile.
21. **Docs.** Besides the ARCHITECTURE row asked for: `settings.README.md`
    (a subsection on the runner), README (hook table row, tree line,
    troubleshooting sentence), CLAUDE.md "Commands".
22. **Pre-existing, not touched.** ARCHITECTURE and README both say "19
    hook + helper scripts" above lists that are longer than that; the
    ARCHITECTURE heading says "Hook Scripts (12)". `guard-forbidden-commands.sh`
    was missing from ARCHITECTURE's hook table; a row for it was added
    because the new `run-hook.js` row refers to it. The counts were left.
23. **CLAUDE.md's "present diffs and stop / commit only on approval"** was
    not followed: the brief for this run authorises unattended commits on
    the mission branch, the push and the PR. Nothing was merged, pushed to
    `main`, tagged or published.

## 10. Open questions

1. **Closing M-0010.** It is in review and will need a merge record before
   it can move to done (4.0.0). Its declared branch does not exist, so
   `record-merge M-0010` will refuse ("declared branch does not resolve").
   The commit that will carry it is M-0015's squash, which M-0015 will
   record, and one commit cannot be recorded by two missions. That leaves
   `record-merge M-0010 --none --reason "delivered in M-0015, PR #33"`.
   This is the two-missions-in-one-PR question from the M-0014 report
   (section 9, item 7).
2. **Should a blocking guard whose script is missing block?** (9.9.)
   **Answered by the maintainer: yes. Section 12.**
3. **Should the other hooks go through the runner without `--blocking`?**
   With a broken bash they do nothing today, silently, behind
   `2>/dev/null || true`. Out of scope here ("other hooks are unchanged").
4. **Should the installer offer to rewrite the two guard lines** in an
   existing `.claude/settings.json`? Today A5's manual step is the only
   way; an install that never does it keeps the defect.
5. **A hook that times out.** If every candidate hung for the full 3
   seconds the runner could pass the guard's 5 second hook timeout. What
   Claude Code does with a timed-out PreToolUse hook was not tested here.
   No candidate seen in this run hangs: the WSL launcher fails at once.
6. **Node 18 and 20 are inside `engines` and are not tested** in CI, as
   ruled. `engines` was not changed.

## 11. Not done

- No merge, no push to `main`, no tag, no publish.
- M-0010 AC-4 and the second half of AC-5 (9.13, 9.14).
- No L8 review was run: the brief did not ask for one.

## 12. Follow-up fix (after review of this report)

Instruction: with `--blocking`, exit 0 only when the script exits 0; every
other outcome exits 2 with a one-line reason.

- **Guard exit codes, checked first.** `guard-main-branch.sh` has two exits:
  `exit 2` (target on main/master) and `exit 0`. `guard-forbidden-commands.sh`
  has `exit 0` (twice), `exit 2` in `block()`, and an `ERR` trap that exits 2.
  Neither uses any other code on purpose, so there is no behaviour to keep.
- **Change** (`run-hook.js`, `main`): with `--blocking`, a script status
  other than 0 or 2 becomes exit 2 with one `run-hook:` line naming the
  script and the code. Without `--blocking` nothing changes.
- **Interpretation.** A script's own exit 2 is passed on with nothing
  added: the guard has already printed its reason, and a second line would
  follow the guard's own block message on every ordinary block.
- **A kill, on Windows.** Git Bash reports `kill -9 $$` to Node as an exit
  code (2304 seen here), not as a signal. Both routes end in exit 2; the
  signal route is the one Linux CI exercises.
- **Red first:** 4 of 48 failed against the unchanged runner (missing
  script: 127; exit 1: 1; killed: 2304; exit 7: 7). After: 48 / 0.
- **Tests reversed** (pre-approved): "`--blocking` does not change a
  script's own exit code" is replaced by the tests above. "A broken bash
  first on PATH: the script still runs" now runs without `--blocking`,
  because its fixture script exits 7.
- **Docs made true:** the header of `run-hook.js`, the CHANGELOG entry
  (one new line, and the "Not changed" bullet, which said the opposite),
  the ARCHITECTURE row, `settings.README.md`.
- **`--no-hooks` installs** are not affected: they have no
  `scripts/run-hook.js`, so `node` exits 1 and the line does not block, as
  before.
- Counts elsewhere in this report (42 tests, 865, 221 lines) are as of
  `0260131` and were left.
