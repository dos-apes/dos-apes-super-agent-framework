# M-0021 gate report: mission operations (4.5.0)

Branch `feat/m-0021-mission-operations`, from `origin/main` at `3071960`.
Not merged, not tagged, not published.

## Commits

| Part | Commit | Subject |
|---|---|---|
| Step 1 | `edcd780` | File M-0021 |
| K | `a200307` | Close out M-0020 |
| A | `20e3400` | Add the disk space check and mission closeout steps |
| A (fix) | `f1c36fe` | Run only the cleanup commands committed on the integration branch |
| A (fix) | `dfdd4d5` | Read the committed cleanup commands from a fully qualified ref |
| B | `29d554d` | Add resume-brief and /apes-build --mission <id> --resume |
| C | `e7bf927` | Give each mission its own number across branches and worktrees |
| D | `9eb89b0` | Let a rejected mission be resubmitted and keep its earlier packets |
| E | `863a643` | Upgrade framework hooks in place on re-install |
| F | `8d0b2f5` | Let a verification check declare up to two retries |
| G + P | `82b31d5` | Document 4.5.0 and bump the version |
| P | `a672677` | Move M-0021 to review and file the gate report |
| C, D, E (fixes, after the first push) | (this commit) | Guard earlier packets; place the missions root by git; fix two test defects |

Part A has three commits: two fixes followed security reviews of the cleanup
commands (Flagged, items 1 and 2). Part G changed no code, so it has no
commit of its own; its README text is in `82b31d5`.

## Step 0 and Part K

- `git fetch origin` ran first. Local `main` was one commit behind
  (`a241335`); it was fast-forwarded to `3071960` = `origin/main`. Tree clean.
- `recordMerge("M-0020", { commit: "3071960" })` succeeded on the first call
  and wrote the merge block (branch tip `19d3a148`). The workpad entry from
  the brief was appended, M-0020 moved `review → done`, and the committed
  file was checked with `git show HEAD:`.

## Tests

`npm test` on `82b31d5`: **exit 0, 1528 passed, 0 failed** (Windows 11, Node
24.19). The fix commit after the first push changes code again; its result
is CI's, on the pull request (see the PR's checks), plus the local runs
named in Flagged, items 14 and 15.

New suites, all wired into `npm test`:

| Suite | Tests | Part |
|---|---|---|
| `framework/scripts/check-disk.test.js` | 36 | A |
| `framework/scripts/resume-brief.test.js` | 37 | B |
| `framework/lib/mission-numbers.test.js` | 25 | C |
| `framework/scripts/evidence-resubmit.test.js` | 9 | D |
| `bin/hook-upgrade.test.js` | 24 | E |
| `framework/scripts/verify-run.test.js` (new group) | +12 (35) | F |
| `framework/scripts/evidence-packet.test.js` (new group) | +6 (53) | F |

## Red-first evidence, per part

Each suite was written and run before the code it tests.

| Part | First run | After |
|---|---|---|
| A | `Cannot find module '../lib/disk.js'` (suite could not load) | 36 passed |
| B | 3 passed, 34 failed (`resume-brief` verb missing) | 37 passed |
| C | 2 passed, 23 failed | 25 passed |
| D | 1 passed, 8 failed. The first failure is the M-0020 item 13 message: `moveMissionState: companion entry collides with pre-existing destination: ...\review\M-0201\evidence — nothing moved` | 9 passed |
| E | 4 passed, 20 failed | 24 passed |
| F | runner: 23 passed, 12 failed; packet: 48 passed, 5 failed | 35 and 53 passed |

Not strictly test-first: the three security fixes in Part A's follow-up
commits added their tests in the same commit as the fix; the Part E "no framework group" test was rewritten after
the first green run, when the behaviour was reversed (Flagged, item 7); and
the Part E tests for a 4.4.0 file were adjusted once the code showed that
4.5.0 changes no hook.

## C1: how two mission files come to share a number

Six paths, each reproduced in `mission-numbers.test.js`:

1. `generateNextId` on two branches: each sees only its own checkout.
2. `generateNextId` in two worktrees: an uncommitted mission file in one is
   invisible to the other.
3. A number in use only on a remote-tracking branch (someone else's pushed
   mission, not merged yet).
4. A hand-written mission file that reuses a number in the same checkout.
5. A hand-written file whose frontmatter `id` is another file's number.
6. A merge of two branches that each added a mission with the number: git
   sees two different paths and merges without conflict.

**What the tracker did before this mission** (measured on the unchanged
4.4.0 code with two files `M-0001-a.md` and `M-0001-b.md`):

| Operation | Same state | Different states (todo and done) |
|---|---|---|
| `list` | exit 0, lists both | exit 0, lists both |
| `show M-0001`, `workpad M-0001` | exit 3: "multiple mission files for M-0001 in todo/" | exit 3: "mission M-0001 appears in both todo/ and done/ — fix by hand" |
| `next-id` | exit 0, `M-0002` | exit 0 |
| `create` | exit 0, creates `M-0002` | exit 0 |
| any operation on another mission | exit 0 | exit 0 |

So only an operation on the duplicated id failed. Listing, numbering,
creating and work on every other mission went on as if nothing were wrong,
and nothing stopped paths 1 to 3 and 6 from producing the pair in the first
place.

**Now:** numbers are taken across the checkout, all local and
remote-tracking branches and all linked worktrees; any tracker operation
fails naming both files; `mission-cli.js validate` exits 3; the post-merge
CI template runs it; the four authoring skills send the author to `create`
or `validate`.

## Part D: where earlier packets live

The current packet stays at `review/<id>/evidence/`. Each earlier packet is
moved, whole and unchanged, to `review/<id>/evidence/attempt-<n>/` by the
next `generate` (first submission = attempt 1). Attempts are siblings, never
nested. `summary.md` has an `**Attempt:**` line; from attempt 2 on it links
each earlier `attempt-<n>/summary.md`. A refused `generate` moves nothing.

## Part E2: decision for `.claude/settings.json`

**Yes, done, with a narrower unit than for agy.** `settings.json` has no
framework-owned group: framework hooks sit in the same lists as the
project's. So:

- The unit is one handler whose command runs a framework script. It is
  replaced only when it is byte-for-byte a handler some release shipped
  (`bin/hook-history.json`, generated from the tags `v3.1.0` to `v4.4.0`).
- A missing handler is added only when it first shipped after the version
  the file records (`env.DOS_APES_VERSION`). One the recorded version
  already had was removed by the project and is not put back. A file with no
  recorded version gets nothing added.
- Only the `hooks` value and the recorded version are rewritten, by text
  splice. `permissions`, `mcpServers` and all other keys keep their bytes
  (tested byte for byte). User hooks inside `hooks` survive in content; that
  block is re-serialised in the file's own indentation, so hand formatting
  *inside* `hooks` is not preserved.
- Not upgraded: handlers that run no framework script (the SessionStart
  banner, the Stop review prompt), and `permissions`. The one new permission
  rule (`check-disk.js`) is in the upgrade notes.

For agy the unit is the whole `"dos-apes"` group, and only its bytes change;
other groups are byte for byte the same whatever their formatting.

## Part G: finding

Read: the documentation shipped with this machine's agy 1.5.30, which is its
built-in `antigravity_guide` skill
(`~/.gemini/antigravity-cli/builtin/skills/antigravity_guide/`). It names
"Command Allowlist / Denylist" once, as an entry in the app's Settings
sidebar (`references/app.md`), and names no file or key that stores it. The
only file it names is `~/.gemini/antigravity-cli/settings.json` for the CLI,
with the keys deferred to the online reference.

**So no code was changed**, as the brief rules, and the README instructions
stand, with the finding added.

Beyond the brief, for the maintainer's information: the online pages
(`antigravity.google/docs/permissions.md`, `docs/cli/reference.md`) describe
`permissions.allow` entries of the form `command(...)` in that same
user-level file, word-prefix matching on POSIX and full-line exact matching
on Windows, and no project-level file. I did not act on it: it is not the
shipped documentation, it is a per-user file outside the project, on Windows
an exact rule would not match `node scripts/verify-run.js <check>`, and none
of it was tested.

The README runbook note about remote control dropping a slash command given
as the start prompt is in, marked as reported from the field and not
reproduced.

## Not tested live

- Nothing in this mission was run under a live `agy` or Claude Code session.
  `/apes-build --resume` (Step R) is command text; only `resume-brief`
  underneath it is tested.
- Disk: real low-disk conditions were not produced. Tests use the
  `DOS_APES_DISK_FREE_BYTES` seam; the real `fs.statfsSync` path ran only on
  this Windows machine.
- Hook upgrade: tested against files generated from the release tags
  (`tools/build-hook-history.js --emit`), not against installs made by the
  published npm packages. The published 4.2.0 and earlier packages had CRLF
  files; a CRLF `hooks.json` is covered by one test, a CRLF `settings.json`
  is not. A global agy install (`~/.gemini/config`) is covered only by the
  existing install test, not by an upgrade test.
- Retries: not run against a real simulator or emulator.
- `cleanup_commands`: tested with small node commands, not with a real
  platform cache.
- macOS and Linux: nothing was run locally there; CI covers ubuntu.
- The post-merge workflow's new `validate` step was not run on GitHub.

## Upgrade notes

In `CHANGELOG.md` under `[4.5.0]`, "Upgrading from 4.4.0". In short: a
re-install upgrades recognised framework hooks in `.agents/hooks.json` and
`.claude/settings.json` (`--dry-run` previews) and leaves everything else
alone; new optional keys `min_free_gb` and `cleanup_commands`
(`project-config.json`) and `retries` (`verification.json`); one permission
rule to add by hand under Claude Code; `move <id> done` now removes a merged,
clean worktree; duplicate numbers now stop the tracker.

## Flagged, not reconciled

1. **Cleanup commands run only from the committed integration-branch
   copy.** The brief says the key lives in `project-config.json` and is run
   at closeout. A security review found that a mission could add a command
   and have it run at its own closeout, so only the list committed on the
   integration branch runs; a working-copy or branch-only list is reported
   and skipped. The brief did not rule this. The reviewer also proposed an
   opt-in outside the repository; not adopted, because the brief places the
   key in `project-config.json`.
2. **The integration branch's name is still read from the checkout.** A
   second review rated this high for the same closeout path. Not changed: it
   is the limit carried over from M-0020. The ref itself is now resolved
   fully qualified.
3. **Closeout runs from `mission-cli.js move <id> done` only**, not from
   `MissionTracker.moveMissionState` called from code.
4. **`DOS_APES_DISK_FREE_BYTES`** is a test seam in shipped code
   (`lib/disk.js`). It can only make the check report a number; `--force`
   exists anyway.
5. **`resume-brief`** prints JSON on stdout and the summary on stderr, and
   runs the live delivery check (`git ls-remote`, `gh`), so it is read-only
   but not offline.
6. **`--dry-run` previews the hook upgrade only.** The brief says it "prints
   without writing"; a dry run of the whole installer was not built. With
   `--dry-run` the installer writes nothing at all and stops after the hook
   report.
7. **A `hooks.json` with no `"dos-apes"` group is left alone**, not given
   one. I first built it to add the group; an existing pinned test
   (`a reinstall keeps an existing ... .agents/hooks.json byte for byte`)
   said otherwise, and adding is beyond "upgrades framework-owned hook
   groups". The installer warns that the guards are missing.
8. **`bin/hook-history.json` must be regenerated after each release** that
   changes a hook (`node tools/build-hook-history.js`, tags fetched).
   `hook-upgrade.test.js` fails when a released version from the CHANGELOG
   is missing from it, so the next mission that bumps the version will be
   told. Until v4.5.0 is tagged and the file regenerated, a 4.5.0 hook file
   is recognised only because it equals the current build.
9. **`validate`** checks this checkout only (cross-branch collisions are
   prevented at `create`, and caught after a merge). It also reports a
   frontmatter `id` that differs from the filename, which the brief did not
   ask for.
10. **Output changes:** `mission-cli.js next-id` gained `complete` and
    `note`; the duplicate-number error text changed, and one pinned message
    in `review-target.test.js` was updated to it.
11. **"Recording attempt k of n"**: the attempt is recorded on the runner
    entry (`attempt`, `attempts_allowed`) and in its summary. The output
    file holds only what the command printed, so its hash stays the hash of
    the command's output.
12. **`framework/settings.json` gained two `permissions.allow` rules** for
    `node scripts/check-disk.js`. The brief did not list it; without it
    Claude Code would prompt at every worktree creation.
13. **ARCHITECTURE.md's inventory heading said 93 shipped files**; the
    package has 114 (108 before this mission). The heading was corrected;
    the tree under it was extended only for the new `lib/` files and was
    not otherwise audited.
14. **Earlier packets are guarded, by the hook only.** A security review
    after the first push noted that `evidence/attempt-<n>/` was kept but
    not protected. `guard-evidence-files.sh` now denies the file tools
    there on both runtimes (9 tests, red first: 57 passed, 6 failed; then
    63 passed). A second review noted the same gap for the packet while it
    waits in `doing/<id>/evidence/` between the rejection and the next
    `generate`; the guard covers that directory too (3 more tests, written
    before the change; the failing run's count was not captured; 66 passed
    after). Not done: `deny` rules in `framework/settings.json` for the
    same paths, and a check of each attempt against the committed packet
    before it is moved. The guard does not stop a shell; the committed
    packet in git is the record.
15. **The first CI run on the pull request failed; three fixes followed.**
    (a) Windows, both Node versions: `mission-numbers.test.js` 17 passed, 8
    failed. The runner's temp directory is reached through an 8.3 short
    name (`RUNNER~1`); the tracker compared that path with git's long one
    and concluded "the missions root is not inside the repository". The
    location is now taken from `git rev-parse --show-prefix`. Checked
    locally by running the new suites with `TEMP` set to a short-name path:
    all pass. The failing state was not reproduced locally before the fix.
    Because `npm test` stops at the first failing suite, the suites after
    it had not run on Windows CI in that first run.
    (b) ubuntu, Node 22: one `hook-upgrade.test.js` assertion compared a
    file time to the millisecond and met a rounding difference of 0.001 ms.
    The two such assertions now allow for rounding. A test defect, not a
    code defect.
    (c) CodeQL: one alert, `js/incomplete-sanitization`, in a test file
    (`bin/hook-upgrade.test.js`), where a version string was escaped for a
    regular expression. The test now compares strings.
16. **The github MCP server failed to connect** in this session; `gh` was
    used instead.
