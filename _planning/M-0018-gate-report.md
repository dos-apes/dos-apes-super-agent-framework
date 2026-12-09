# M-0018 gate report

Hotfix: the published package ships Windows line endings. Builder: Claude
Code, one unattended session, 2026-12-08, Windows 11, Node 24.19.0. Branch
`fix/m-0018-lf-line-endings-in-package`, cut from `origin/main` at `b20318f`
with `--no-track`, in the worktree `.worktrees/M-0018`. Target 4.2.1.

Not merged, not pushed to `main`, not tagged, not published. `npm deprecate`
was not run.

## 1. Summary

| Item | Result |
|------|--------|
| Step 0 | `git fetch origin`; `main` == `origin/main` == `b20318f`; clean tree |
| K | **Succeeded.** `recordMerge("M-0017", { commit: "b20318f" })` at the first attempt. Section 2 |
| A | `.gitattributes`, pack EOL test, worktree refreshed to LF, publish gate, installer writes `*.sh` with LF. Sections 3 and 4 |
| B | "Next steps" follows the runtime set; claude output byte-identical to 4.2.0. Section 5 |
| P | Docs, 4.2.1, this report |
| **Affected range** | **Wider than the brief names.** 3.0.0, 3.3.0, 3.4.0 and 3.6.0 through 4.2.0 ship CRLF shell scripts. Section 6 |
| `npm test`, local | Exit 0. The 25 suite summary lines add up to 1036 passed, 0 failed (4.2.0: 24 lines, 1020) |
| Real tarball | 98 files, 0 bytes of CR in the decompressed archive. Section 7 |
| Mission state | M-0018 in `review/`; M-0017 in `done/` |
| CI on the final commit | Not in this file: it is watched after the push. See the PR |
| Not verified | Any run on macOS or Linux of the 4.2.1 tarball. The Linux CI jobs run the suite from a checkout, which was already LF there |

Commits, oldest first:

| Commit | Part |
|--------|------|
| `4452e7b` | Step 1: mission filed |
| `9ea4869` | K: M-0017 closeout |
| `f0729eb` | A: LF everywhere |
| `a370674` | B: "Next steps" text |
| (this commit) | P: docs, release prep, gate report |

## 2. K: M-0017 closeout

`recordMerge("M-0017", { commit: "b20318f" })` on root `_planning/missions`
succeeded at the first attempt:

- `merge.commit`: `b20318fdca934c6e432ce35dfbc7d0c6885626e1`
- `merge.branch_tip`: `a3c8f65dd67ea2e6e6410abfe3e5f6b03992fe1e`
- `merge.integration_branch`: `main`
- `merge.merged_at`: `2026-12-08T22:27:20.939Z`

The reviewer confirmation was appended verbatim: "2026-12-08 Reviewer
confirmation (CPO review, Claude Desktop; approved by Allen). Merged as
b20318f, PR #35. macOS probe passed on agy 1.5.26. Published as 4.2.0."
M-0017 moved `review -> done`. Commit `9ea4869`; the committed file was read
back with `git show HEAD:_planning/missions/done/M-0017-...md` and holds the
`merge` block, `state: done` and the entry.

## 3. Part A: red-first evidence

### A1: no packed file contains a CR byte

The test is in `bin/cli.test.js`, in the existing packaging group. It uses
the group's own `shipped` list (`npm pack --dry-run --json`), the list the
reverse whitelist check uses.

Red, in this worktree at `b20318f` plus the test, before any fix
(`node bin/cli.test.js`, exit 1):

```
  ✗ no file npm would pack contains a CR byte (M-0018 A1)

78 passed, 1 failed

FAIL: no file npm would pack contains a CR byte (M-0018 A1)
AssertionError [ERR_ASSERTION]: 98 of 98 packed files contain a CR byte:
  LICENSE
  README.md
  assets/banner.txt
  bin/cli.js
  framework/ci/dependency-audit.yml
  ... (98 files named, through package.json)
```

Green after A2 and A3: `✓ no file npm would pack contains a CR byte
(M-0018 A1)`, `79 passed, 0 failed`.

### A4: publish gate

`tools/check-pack-eol.js`, zero dependencies (`child_process`, `fs`,
`path`), outside `framework/`, not in `files`. `package.json`:
`"prepublishOnly": "node tools/check-pack-eol.js"`. Tests:
`tools/check-pack-eol.test.js`, the last entry in `test:lib`.

Red, test written before the script (`node tools/check-pack-eol.test.js`,
exit 1):

```
  ✗ package.json runs the gate as prepublishOnly
  ✗ the gate is not in the tarball and has no dependencies
  ✗ this repository's tree passes: exit 0, file count reported
  ✗ a package with one CRLF .sh fails: exit 1, the file is named, clean files are not
  ✗ the same package with LF passes
  ✗ a lone CR (no LF after it) also fails
  ✗ when npm cannot list the files the gate fails closed (exit 1)

0 passed, 7 failed
```

Green: `7 passed, 0 failed`. Both directions, run by hand as well:

```
$ node tools/check-pack-eol.js                 (this worktree, LF)
check-pack-eol: 98 files, none contains a CR byte
exit=0

$ node .worktrees/M-0018/tools/check-pack-eol.js   (cwd: the primary checkout, CRLF, b20318f; read-only)
check-pack-eol: 98 of 98 packed files contain a CR byte:
  LICENSE
  README.md
  assets/banner.txt
  ...
exit=1
```

The second run is the publish that produced 4.2.0, replayed against the
gate: it stops.

The gate fails closed: when npm cannot list the files it exits 1. It can be
skipped only by `npm publish --ignore-scripts`; CLAUDE.md hazard 14 says
never to pass that.

### A5: the installer writes `*.sh` with LF

`copyDir` in `bin/cli.js` now writes a `*.sh` file through
`stripCarriageReturns` (CRLF to LF on raw bytes) and copies every other
file byte for byte. `copyDir` is exported for the test.

Red, with `copyDir` exported and no fix (`node bin/cli.test.js`, exit 1):

```
  ✗ a CRLF .sh source is installed with LF and no CR byte
82 passed, 1 failed
FAIL: a CRLF .sh source is installed with LF and no CR byte
AssertionError [ERR_ASSERTION]: guard.sh still contains a CR byte
```

(An earlier red, before the export: all four A5 tests failed with
`TypeError: copyDir is not a function`.)

Green: `83 passed, 0 failed`.

**The fixture.** No hash in `bin/fixtures/install-4.1.1-manifest.json`
changed and the fixture was not edited. The existing test compares with
`sha(text)`, which is `sha256` of the text after `\r\n` is replaced by
`\n`, so the comparison is independent of line endings on both sides.
Whether the hashes were taken from CRLF or LF files cannot be read from
the fixture for that reason: both give the same hash.

### A6: CI

`.github/workflows/test.yml` runs `npm test` in all four matrix jobs
(ubuntu-latest and windows-latest, Node 22 and 24). `npm test` is
`test:lib && test:cli`; the A1 test is in `bin/cli.test.js` (`test:cli`)
and the gate's tests are in `test:lib`. Both run in all four jobs.

Would A1 have failed on windows-latest before A2? **Expected yes, not
observed.** Git for Windows sets `core.autocrlf=true` in its system
config, which is what converted this machine's checkout (here:
`file:C:/Program Files/Git/etc/gitconfig  true`), and the GitHub Windows
runner uses Git for Windows. On this machine, with that setting and no
`.gitattributes`, the test failed 98 of 98. No commit without
`.gitattributes` was pushed to see it fail on the runner. On
ubuntu-latest it would have passed before A2.

## 4. Part A: `.gitattributes` and the worktree refresh

### A2

`.gitattributes` at the repository root, one line: `* text=auto eol=lf`.

Checked before committing it, at `b20318f`:

- Tracked files with a `.cmd`, `.bat` or `.ps1` extension: **none**.
- Binary files: **none**. `git ls-files --eol` reports no `i/-text`
  entry, and `git diff --numstat` against the empty tree reports no binary
  file. Five files are `i/none` (they hold no line ending at all; they are
  text): `_planning/missions/review/M-0003/evidence/diff.patch` and four
  JSON fixtures under `framework/scripts/fixtures/codex-config/`.
- No file is `i/crlf` or `i/mixed` in the index.

No exemption was needed. This agrees with the brief.

### A3

`git ls-files --eol`, counted by index and working-tree state:

| | Before (worktree, after Step 1) | After A3 | Primary checkout, after A3 |
|---|---|---|---|
| `i/lf w/crlf` | 199 | **0** | 198 |
| `i/lf w/lf` | 1 | 201 | 1 |
| `i/none w/none` | 5 | 5 | 5 |

(The "before" count was taken after the mission file was created, hence
199 + 1; at the time of the refresh 198 files were `w/crlf`.) After A3
every entry carries `attr/text=auto eol=lf`. The primary checkout was not
touched: it is still on `main` at `b20318f`, clean, with its CRLF files.

How the refresh was done, inside the worktree only:

1. `git add -A`, so that nothing was unstaged (`git diff --quiet` passed).
2. `git checkout-index -f -a` did not rewrite anything.
3. The 198 tracked files that were `w/crlf` were removed from the working
   tree (by name, from `git ls-files --eol`) and written again from the
   index with `git checkout-index -a`.

**`git status` after the refresh, flagged.** `git status --short` then
listed the 198 files as ` M` (modified, unstaged). They were not:
`git diff --stat` and `git diff --name-only` were empty, and
`git hash-object LICENSE` equalled the index entry. The index held the
file sizes of the CRLF copies. `git update-index --refresh` did not clear
it; `git add -u` did, and staged nothing. After it:

```
A  .gitattributes
M  bin/cli.test.js
--- staged:
 .gitattributes  |  1 +
 bin/cli.test.js | 10 ++++++++++
 2 files changed, 11 insertions(+)
--- unstaged:
w/crlf: 0
```

The brief says to STOP if committing `.gitattributes` makes git report a
tracked file as modified. I read that as a content change and went on,
because no file's content differed. The Part A commit (`f0729eb`) touches
six files and no others.

## 5. Part B: "Next steps"

`nextStepsLines(projectType, runtimeIds)` in `bin/cli.js` returns the
block; `main()` prints it. Brain file names come from the runtime
registry.

Red (`node bin/cli.test.js`, exit 1):

```
  ✗ next steps, claude: byte-identical to 4.2.0 (default and --runtime claude, greenfield and brownfield)
  ✗ next steps, agy only: GEMINI.md, 'Start agy in the project', the same commands, one README pointer
  ✗ next steps, both: names both brain files and both runtimes, and keeps the README pointer
  ✗ next steps: the brain file names come from the runtime registry
83 passed, 4 failed
```

Green: `87 passed, 0 failed`.

**claude: byte-identical to 4.2.0.** Two checks. The test compares the
installer's raw stdout, ANSI codes included, with literals of 4.2.0's
output. Separately, the 4.2.0 installer (the primary checkout's
`bin/cli.js` at `b20318f`) and the new one were both run into scratch
projects and the output from "Next steps:" to the end compared with `cmp`:
greenfield identical (654 bytes), brownfield identical (704 bytes).

**agy only**, greenfield, as printed (colors removed):

```
  Next steps:

    1. Review GEMINI.md and customize for your project
    2. Create your PRD (see docs/templates/PRD-TEMPLATE.md)
    3. Start agy in the project and run:

       /apes-build --prd your-prd.md

    4. (Optional) Enable the Claude Desktop authoring workflow:
       Copy ./claude-desktop-skills/*.md into your Claude Desktop project.
       Lets Claude Desktop guide you through PRDs, feature missions, and bug reports.

    Before the first mission, follow "Before your first mission" in the README (agy).

    The framework will plan, build, test, and ship autonomously. 🚀
```

**both**: "Review CLAUDE.md and GEMINI.md and customize for your project",
"Start Claude Code or agy in the project and run:", and the same README
line. Brownfield follows the same rule ("Start agy in the project",
"Start Claude Code or agy in the project"). The Claude Desktop lines are
on every install.

## 6. P2: affected versions

Each version was fetched with `npm pack dos-apes-super-agent@<version>`
into a temp directory outside the repository, and the `.tgz` itself was
read (gunzip, tar headers; nothing extracted). The brief asks for 4.0.0
up; all 15 published versions were checked.

| Version | Files | Files with CR | `.sh` files | `.sh` with CR | Affected |
|---------|-------|---------------|-------------|---------------|----------|
| 3.0.0 | 56 | 40 | 12 | 10 | **yes** |
| 3.1.0 | 66 | 0 | 12 | 0 | no |
| 3.2.0 | 75 | 0 | 12 | 0 | no |
| 3.3.0 | 79 | 78 | 12 | 12 | **yes** |
| 3.4.0 | 79 | 78 | 12 | 12 | **yes** |
| 3.5.0 | 83 | 0 | 12 | 0 | no |
| 3.5.1 | 84 | 0 | 12 | 0 | no |
| 3.6.0 | 91 | 90 | 13 | 13 | **yes** |
| 3.7.0 | 91 | 90 | 13 | 13 | **yes** |
| 3.8.0 | 92 | 91 | 13 | 13 | **yes** |
| 3.9.0 | 92 | 91 | 13 | 13 | **yes** |
| 4.0.0 | 95 | 95 | 13 | 13 | **yes** |
| 4.1.0 | 96 | 96 | 13 | 13 | **yes** |
| 4.1.1 | 96 | 96 | 13 | 13 | **yes** |
| 4.2.0 | 98 | 98 | 13 | 13 | **yes** |

The brief's figures hold: 4.2.0 has 13 `.sh` and 85 other files with CR;
4.1.1 has 13 and 83.

**Exact ranges for the maintainer** (`npm deprecate` was not run):

- From 4.0.0 up, as the brief scopes it: `>=4.0.0 <4.2.1`. Every version
  in it is affected.
- Everything affected: `3.0.0`, `>=3.3.0 <3.5.0`, and `>=3.6.0 <4.2.1`.
  The single range `>=3.6.0 <4.2.1` covers the last eight releases with
  no clean version inside it.

The CHANGELOG, the README entry and CLAUDE.md hazard 14 name the full
list, since the brief says to state the affected range plainly.

## 7. P3: the real tarball

`package.json` is 4.2.1. `npm test`: exit 0; 25 suite summary lines,
1036 passed, 0 failed.

`npm pack` in the worktree built `dos-apes-super-agent-4.2.1.tgz`
(306,822 bytes). The archive was checked three ways, then deleted:

```
$ node tgz-eol.js dos-apes-super-agent-4.2.1.tgz        (reads the .tgz: gunzip, tar headers)
{"tgz":"dos-apes-super-agent-4.2.1.tgz","files":98,"withCr":0,"sh":13,"shWithCr":0,"otherWithCr":0}

$ node -e '...gunzipSync(tgz).filter(b => b === 13).length'
CR bytes in the whole decompressed archive: 0

$ tar -xzf ... into a scratch directory, every file read
extracted files: 98 with CR: 0
```

The same reader on the registry's 4.2.0 tarball reports
`"files":98,"withCr":98`. `tgz-eol.js` is a scratch script, not committed.

A fourth check, `tar -xzOf <tgz> | grep -c $'\r'`, printed about 24,700
for 4.2.1 and for 4.2.0 alike. It is discarded: the count is the number
of lines, the pattern did not reach `grep` as a CR, and the byte count
above is 0.

`git status` shows no `.tgz`.

## 8. Publish from a fresh clone

For the maintainer, after the PR is merged. The primary checkout on this
machine still has CRLF files; do not publish from it until it is
refreshed (the last step).

1. Clone into a new folder:
   `git clone https://github.com/dos-apes/dos-apes-super-agent-framework.git dos-apes-publish`
   and `cd dos-apes-publish`.
2. Confirm it is the merged commit: `git log --oneline -1`, and
   `node -p "require('./package.json').version"` prints `4.2.1`.
3. Confirm no file is CRLF on disk: `git ls-files --eol | grep -c "w/crlf"`
   prints `0`.
4. `npm test`. Exit 0.
5. Optional, and what hazard 14 asks for: `npm pack`, check the `.tgz`
   (for example `tar -xzf` into an empty folder and search it for CR
   bytes), then delete it.
6. `npm publish`. `prepublishOnly` runs first and must print
   `check-pack-eol: 98 files, none contains a CR byte`. If it prints a
   list of files and exits 1, nothing was uploaded: stop.
7. After publishing, check the registry copy the way section 6 did:
   `npm pack dos-apes-super-agent@4.2.1` in an empty folder and look for
   CR bytes in the archive.
8. Deprecation, if wanted, with the ranges in section 6.

Refreshing the primary checkout afterwards
(`C:\Projects\dos-apes-super-agent-framework`):

1. `git status`: it must be clean. Commit or set aside anything that is
   not.
2. `git checkout main` and `git pull`. This brings in `.gitattributes`
   but git does not rewrite files whose content did not change, so they
   stay CRLF.
3. Rewrite the working tree from the index:
   `git rm --cached -r -q .` and then `git reset --hard`. With a clean
   tree this loses nothing; untracked files are not touched.
4. `git ls-files --eol | grep -c "w/crlf"` prints `0`, and `git status`
   is clean. If `git status` lists files as modified while `git diff` is
   empty (section 4), run `git add -u` and look again.

Existing mission worktrees (`.worktrees/M-0017`) are separate working
trees and keep their CRLF files; they are on branches that have no
`.gitattributes`.

## 9. Flagged, not reconciled

1. **The affected range is wider than the brief.** The brief names 4.2.0
   and 4.1.1 and asks for a check from 4.0.0 up. 3.0.0, 3.3.0, 3.4.0 and
   3.6.0 through 3.9.0 are affected too (section 6). The docs name the
   full list. If the CPO wants the public text limited to 4.x, that is an
   edit to CHANGELOG, README and hazard 14.
2. **A3, the STOP condition.** `git status` listed 198 files as modified
   after the refresh, with an empty diff. Treated as stale index data,
   not a content change (section 4). Not stopped.
3. **Maintainer-gated workflow.** CLAUDE.md says to present diffs and
   commit only on approval. The brief says to run end to end with one
   commit per part. The brief was followed.
4. **Branch name.** `createMission` writes `workspace.branch` as
   `feat/m-0018-...`. The brief fixes the branch as
   `fix/m-0018-lf-line-endings-in-package`; `workspace` was set to that
   with `updateFrontmatter` right after creation. Without it
   `recordMerge("M-0018")` would later look for a branch that does not
   exist.
5. **Mission states.** The brief does not mention `doing`. M-0018 went
   `todo -> doing` in the Step 1 commit and `doing -> review` in P.
6. **Where A1 lives.** In `bin/cli.test.js` (`test:cli`), next to the
   packaging checks whose file list it shares, not in `test:lib`. The
   gate's own tests are in `test:lib`. Both are in `npm test`.
7. **The gate and the installer treat a lone CR differently.** The A1
   test and the gate fail on any CR byte. The installer converts CRLF to
   LF and leaves a CR that is not followed by LF alone.
8. **Only `*.sh` is rewritten by the installer**, as the brief says. A
   `.js` file with a shebang and CRLF would be copied as it is; the
   package no longer contains one, and the gate prevents it.
9. **One A5 test is weak on Windows.** "bash runs the installed copy of a
   CRLF source" passed here before the fix as well. It is a real check
   only where bash refuses CRLF (the Linux jobs). The byte assertions are
   the evidence on Windows.
10. **CHANGELOG statements that were not measured here.** "The same
    scripts are installed for Claude Code, where bash cannot run them
    either" follows from the files being the same; it was not reproduced,
    and the CHANGELOG says so. "Windows installs keep working" rests on
    this repository's own Windows test runs, which ran the CRLF scripts
    under Git Bash through 4.2.0. The macOS symptom text is the report
    quoted in the brief.
11. **"Published from a Windows checkout"** is the brief's ruling for
    4.1.1 and 4.2.0. For the 3.x versions it is an inference from the
    same symptom; the clean versions in between (3.1.0, 3.2.0, 3.5.0,
    3.5.1) would then have been published from a different checkout.
12. **Nothing was run on macOS or Linux by the builder.** The fix for the
    reported crash is the absence of CR bytes in the tarball (section 7).
    A real install of the 4.2.1 tarball on macOS is the maintainer's
    check.
13. **Next steps wording** beyond the brief's phrases is the builder's:
    "CLAUDE.md and GEMINI.md", "Start Claude Code or agy in the project",
    and the README line ending "(agy)".
14. **ARCHITECTURE.md** got a 4.2.1 row in its version table. The brief
    lists CHANGELOG, README and CLAUDE.md only.
15. **`copyDir` and `nextStepsLines` are new exports** of `bin/cli.js`,
    for tests.
16. **Registry tarballs** for all 15 versions are in the session's
    scratch directory, not in the repository.

## 10. Out of scope, not started

A `.gitattributes` for user projects. The six follow-ups parked in M-0017.
GEMINI.md placeholder content in user projects.
