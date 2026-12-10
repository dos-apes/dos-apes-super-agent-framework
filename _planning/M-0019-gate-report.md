# M-0019 gate report: evidence integrity and CI templates (4.3.0)

Branch `feat/m-0019-verification-runner-review-paths-ci-templates`, from
`origin/main` at `04e2340`. Not merged, not tagged, not published.

## Commits

| Part | Commit subject |
|---|---|
| K + Step 1 | Close out M-0018 and file M-0019 |
| A | Add verification runner, entry sources and strict packet check |
| B | Keep L8 reviews per mission and copy the review into the packet |
| C | Choose the workflow Node version at install and gate the weekly sweep |
| D | Make --yes ask nothing and exit 1 when a prompt runs out of input |
| P | Document 4.3.0, bump the version and move M-0019 to review |

SHAs are in `git log origin/main..HEAD`. The A and B commits were amended
once each before the branch was pushed (see "Flagged", item 3).

## Step 0 and Step 1

- `git fetch origin` showed local `main` at `b20318f`, one commit behind
  `origin/main` (`04e2340`). I stopped and reported. The maintainer ruled:
  fast-forward. `git merge --ff-only origin/main` succeeded; then
  `main == origin/main == 04e2340` and `git status` was clean. The
  line-ending allowance in the ruling was not needed: no file was listed as
  modified.
- Worktree `.worktrees/M-0019` created from `origin/main` with `--no-track`.
  M-0019 filed with `MissionTracker.createMission` on `_planning/missions`.
- The primary checkout was not touched after the fast-forward.

## Part K: M-0018 closeout

`recordMerge("M-0018", { commit: "04e2340" })` succeeded on the first
attempt: commit `04e234081c68…`, branch tip `3e35a37a…`, integration branch
`main`. The workpad entry was appended verbatim, the mission moved
review → done, and the committed file was checked with `git show HEAD:<path>`.
No test applies to this part.

## Red-first evidence

| Part | Test file | Before the change | After |
|---|---|---|---|
| A2, A3 | `verify-run.test.js` (new) | 20 of 20 failed | 20 passed |
| A4 | `evidence-packet.test.js` | 16 failed, 10 passed | 32 passed (after the supersession fix below) |
| A5 | `guard-evidence-files.test.js` (new) | 3 wiring tests failed until `settings.json` named the guard | 47 passed |
| A1 | `bin/cli.test.js`, verification.json group | 9 failed against the previous `cli.js` | passed |
| B | `codex-review-paths.test.js` (new) | 13 failed, including "the first mission's review changed", which reproduces the field report | 21 passed |
| C | `bin/cli.test.js`, CI group | 12 failed. The C3 test failure is the finding below | passed |
| D | `bin/cli.test.js`, `--yes` group | 10 failed against the previous `cli.js` | passed |

Two of these were not strictly test-first, and I am saying so rather than
presenting them as such:

- **A1**: the verification.json tests in `cli.test.js` were written together
  with the implementation. The red result was obtained afterwards by running
  them against the previous commit's `cli.js`.
- **D**: the tests were written before the implementation, but I ran them
  only after it. The red result (10 failures) was again taken against the
  previous commit's `cli.js`.

Final `npm test` and the tarball check are under "Part P" below.
Two pinned lists failed the first full run and were extended with a citation:
the hook-command list in `run-hook.test.js` (the new guard) and the
changed-content list in `cli.test.js` (`settings.README.md`).

## Part A

### The default `.dos-apes/verification.json`

Written by the installer only when the file is absent. For npm:

| Check | Level | Command | Where the default came from |
|---|---|---|---|
| `build` | L0 | `npm run build` | The command `/apes-build` and `/apes-verify` ran for L0 before this mission |
| `typecheck` | L1 | `npm run typecheck` | Same, L1 |
| `lint` | L1 | `npm run lint` | Same, L1 |
| `doc-drift` | L1.5 | `bash scripts/check-doc-drift.sh` | The shipped check script |
| `test` | L2 | `npm test` | The command the commands ran for L2 |
| `coverage` | L2.5 | `bash scripts/check-coverage.sh` | The shipped check script |
| `integration` | L3 | `npm run test:integration` | The command `/apes-verify` named for L3 |
| `audit` | L5 | `npm audit --audit-level=high` | The command `/apes-verify` named for L5 |
| `secrets` | L5 | `bash scripts/check-secrets.sh` | The shipped check script |
| `e2e` | L6 | `npx playwright test` | The command the testing skill names |
| `visual` | L7 | `npx playwright test --project=visual-regression` | The command the testing skill names |

The package manager (npm, pnpm, yarn, bun) is detected from the lockfile and
changes the `run`, `test` and `audit` commands. With `--no-hooks` the three
script checks are left out, because the scripts are not installed. There is
no default for L4 (it has no command), L0.5 or L8 (see "Flagged", item 8).

### How a check script through the runner yields one entry

1. `verify-run.js coverage` starts `bash scripts/check-coverage.sh` with the
   environment variable `DOS_APES_VERIFY_HANDOFF` set to a temporary file.
2. The script calls `log-verification.js` as it always did.
   `log-verification.js` sees the variable and writes its record to that
   temporary file instead of appending to `verification.jsonl`.
3. When the command ends, the runner reads the handed-over record, takes its
   `summary` and `details` (keeping the script's own verdict as
   `details.reported_outcome` and `details.reported_level`), and appends the
   one entry, with `source: "runner"` and the outcome set from the exit code.

Run directly, without the runner, the same script writes one entry with
`source: "script"`. The test "a check script through the runner yields
exactly one entry" covers this with the real scripts.

### Decisions I made inside Part A

These are readings of the brief, not rulings. Each can be changed.

- **Supersession.** The brief says `--strict` names "each unverified pass".
  Read literally, a mission with pre-4.3.0 entries could never pass, yet the
  brief also says in-flight missions re-run their checks. So an unverified
  `pass` stops counting once something later covers the same ground: for an
  entry that names a check, a later verified run of that check; for an entry
  that names none, later verified runs of every check defined at its level,
  or a later script entry or skip-with-reason at that level. The first
  version of this rule was too loose (one re-run check cleared a whole
  level); an automated security review caught it and it was tightened.
- A runner `pass` whose script reported `fail` is marked unverified (see
  "Flagged", item 5).
- A strict failure still writes the packet, then exits 1, so the reader can
  see which entries failed.
- A `skip` with no reason is refused by `--strict`.
- `output_path` is relative to the mission directory.

### The limit

Stated in the testing skill, the evidence-packets skill, the README,
`settings.README.md` and the CHANGELOG: the file tools are denied on the log
and the output directory, a shell is not, and L8 plus a clean-clone re-run
are the independent controls.

## Part B

Tests use a stub `codex` and two missions. They show that the second
mission's loop leaves the first mission's file unchanged, that the first
mission's `codex.last_review_path` still resolves, that
`mission-cli.js adjudicate` still works, and that the packet contains
`codex-review.json`.

The packet copies the file only when it is a relative path inside the
project, a regular file (not a symlink) and a JSON object. Otherwise it
says why in `summary.md` and on stderr. That restriction was added after an
automated security review pointed out that the path comes from mission
frontmatter and the packet is committed.

`result.json` stays where it was (`.dos-apes/codex-reviews/result.json`).
The brief did not mention it.

## Part C

### C3 finding: what the installer did before

The CI step called `copyDir(ciSrc, ".github/workflows")`, and `copyDir`
copies with `fs.copyFileSync` unconditionally. **An existing workflow file
with a template's name was overwritten, silently.** The red C3 test shows
it: a project's own `post-merge-verify.yml` came back as the template. Files
with other names were not touched. Now an existing file is kept and its name
is printed.

### C4 assessment (not fixed; parked)

**`dependency-audit.yml` cannot succeed as written.**

- No `permissions:` block. On a repository whose default `GITHUB_TOKEN` is
  read-only (the default for new repositories), `git push` and
  `gh pr create` are refused.
- No git identity is configured, so `git commit` fails on the runner.
- `gh pr create` has no `GH_TOKEN` in its environment, so `gh` is not
  authenticated.
- Even with all three fixed, GitHub must also allow Actions to create pull
  requests (a repository setting, off by default).
- `npm audit --json > audit-report.json || true` leaves a file in the tree
  on every run, so the "are there changes" test is always true, and the
  report would be committed.
- `npx npm-check-updates` is not pinned.

**`weekly-quality.yml` can end green only by doing nothing.**

- The same four gaps: permissions, git identity, `GH_TOKEN`, and the
  pull-request setting. They are reached only when Claude changed a file.
- `claude-code -p` runs with no permission flags. Headless, it cannot be
  granted edits or shell commands, so the likely result is no change and a
  green run that did nothing, at API cost.
- It installs `@anthropic-ai/claude-code` unpinned at every run.

C2's changes (the variable, the key check, the header) do not repair any of
this. They make the cost opt-in and stated.

## Part D: the rule

With `--yes` and neither `--greenfield` nor `--brownfield`:

> **Brownfield** when the directory already holds a project manifest
> (`package.json`, `pyproject.toml`, `requirements.txt`, `go.mod`,
> `Cargo.toml`, `pom.xml`, `build.gradle`, `build.gradle.kts`, `Gemfile`,
> `composer.json`) or a non-empty `src/` or `app/` directory. Otherwise
> **greenfield**.

`lib/` and `scripts/` do not count, because the framework installs both;
neither do `README.md`, `.gitignore`, `CLAUDE.md` or `.planning/`. The rule
is in `--help` and the installer prints the choice and the reason.

End of input: all prompts now share one readline interface. A prompt that
gets no answer prints which prompt it was and how to run unattended, and
exits 1. Every prompt comes before the first file is written, so nothing is
installed in that case.

## Part P

- Version 4.3.0 in `package.json`. `verify-run.test.js`,
  `guard-evidence-files.test.js` and `codex-review-paths.test.js` are in
  `test:lib`.
- `npm test`: exit 0. 28 suites, 1184 tests passed, none failed (Windows 11,
  Node 24, in the worktree).
- `npm pack`, then the `.tgz` itself was read (not the directory): 100
  files; `framework/scripts/verify-run.js` and
  `framework/scripts/guard-evidence-files.sh` present; no `*.test.js`; no
  `_planning/`; no `tools/`; no file contains a CR byte;
  `package/package.json` says 4.3.0. `tools/check-pack-eol.js` agrees
  (100 files, none with a CR byte). The `.tgz` was deleted.
- M-0019 moved to `review/`.
- The CI result (4 matrix jobs and CodeQL) is in the PR, because this file
  is committed before the push.

## Upgrade notes for a project on 4.2.1

### Steps

1. In the project, run the installer again with the same `--runtime` as
   before: `npx dos-apes-super-agent@4.3.0 --local --yes --brownfield`
   (add `--runtime agy` or `--runtime both` as before).
2. Open `.dos-apes/verification.json` and make each command the one the
   project uses. Remove checks the project does not have. For a mobile
   project, add the simulator run as an L4 check.
3. Add the evidence guard, because the installer does not touch existing
   settings:
   - Claude Code, `.claude/settings.json`: allow
     `Bash(node scripts/verify-run.js *)`; deny `Edit(**/verification.jsonl)`,
     `Write(**/verification.jsonl)`,
     `Edit(.planning/missions/*/*/verification/**)`,
     `Write(.planning/missions/*/*/verification/**)`; and add
     `node scripts/run-hook.js --blocking scripts/guard-evidence-files.sh`
     (timeout 5) to the `Edit|Write` PreToolUse hooks.
   - agy: move `.agents/hooks.json` aside, run the installer again so it is
     rebuilt from the current template, and re-apply local edits.
4. For each mission in `doing/`: run every check defined for the levels it
   has already passed, through `node scripts/verify-run.js <check>`, before
   it goes to review.
5. Update workflow files by hand if wanted (see below).
6. Commit `scripts/`, `lib/`, `.dos-apes/verification.json`, the settings
   change and, for agy, `.agents/`.

### What a re-run of the installer changes

- `scripts/` and `lib/`: rewritten. New: `verify-run.js`,
  `guard-evidence-files.sh`. Changed: `log-verification.js`,
  `evidence-packet.js`, `codex-review.js`, `codex-review-loop.js`, the three
  check scripts, `lib/review-target.js`.
- `.claude/commands/` and `.claude/skills/`: rewritten (`apes-build`,
  `apes-verify`, `apes-evidence`, `apes-codex-review`, `testing`,
  `evidence-packets`, `cross-model-review` changed).
- `.agents/skills/`: regenerated.
- `.dos-apes/verification.json`: created, because it is absent.
- `.dos-apes/codex-review-config.README.md` and the other L8 templates that
  are always refreshed.

### What it leaves alone

- `.claude/settings.json` and `.agents/hooks.json`. **This is the step
  people will miss**: without step 3 the runner works but the file-tool
  guard is not in place.
- `CLAUDE.md`, `GEMINI.md`, `.planning/`, `.dos-apes/project-config.json`,
  `.dos-apes/codex-review-config.json`.
- Every existing file in `.github/workflows/`, including templates that
  4.2.1 installed. Those still say Node 20, and an existing
  `weekly-quality.yml` still runs on schedule whenever `ANTHROPIC_API_KEY`
  is set. To get the new one, delete the old file and run the installer
  again. An agy-only project should delete it and will not get a new one.
- Existing review files under `.dos-apes/codex-reviews/` and every
  mission's `codex.last_review_path`.
- Existing `verification.jsonl` entries. They become `legacy`.

## Flagged rather than reconciled

1. **CLAUDE.md against the brief.** CLAUDE.md says to present diffs and
   stop, and to commit only on explicit approval. The brief says to run end
   to end in one session with one commit per part. I followed the brief, as
   the more specific and more recent instruction. Nothing was pushed to
   `main`, merged, tagged or published.
2. **Step 0.** Local `main` was not at `04e2340`. Resolved by the
   maintainer's ruling, above.
3. **Commits A and B were amended before push.** An automated security
   review ran after each commit and found three real problems: the evidence
   guard could be bypassed with non-canonical paths (`..`, trailing dot,
   `::$DATA`, a symlinked parent); supersession was too loose; and the
   packet would copy any file `codex.last_review_path` named. Each was fixed
   with tests and folded into its part's commit with `--fixup` and
   autosquash, to keep one commit per part. The branch had not been pushed.
   A fourth finding arrived after the push: the packet would copy any JSON
   object the path named (a credentials file, for example). It now copies
   only a JSON object with a `verdict` and a `findings` list. Because the
   branch was already pushed, this is a seventh commit ("Copy only a review
   into the packet") rather than an amendment, so Part B is two commits.
   CodeQL then failed the first push with one high alert
   (`js/incomplete-sanitization`): the new entries table in `summary.md`
   escaped `|` but not `\`. An eighth commit ("Escape table cells in the
   packet summary") escapes backslash, pipe and line breaks in every cell.
   A ninth commit ("Neutralize every line terminator in packet cells")
   extends the same helper to bare CR, U+2028 and the like, and applies it
   to the level column and the violations list.
4. **A pinned test changed.** `review-target.test.js` pinned the exact key
   list of a `log-verification.js` record. A3 requires a new `source` key,
   so the pin was extended. This changes a test, by necessity, not to make
   it pass around a defect.
5. **Two check scripts exit 0 on failure.** `check-secrets.sh` (grep
   fallback) reports `fail` and exits 0, and `check-doc-drift.sh` always
   exits 0. The brief rules that outcome comes from the exit code, so the
   runner records `pass`. I did not change the scripts' exit codes (hooks
   depend on them). Instead the packet marks a runner `pass` whose script
   reported `fail` as unverified, so `--strict` refuses it. Fixing the exit
   codes is a follow-up.
6. **Existing settings are not upgraded.** A1 to A5 say what a new install
   gets. An existing install keeps its `settings.json` and `hooks.json`, so
   the guard and the deny rules arrive only by hand (upgrade step 3).
7. **`codex-review.js` is not run through the runner.** It writes its own
   L8 entry, now with `source: "script"`, to the mission under review.
8. **No default check for L4, L0.5 or L8.** L4 has no command in the
   framework today. A project that needs L4 as a required level records a
   skip with a reason or defines its own check.
9. **`--yes` also decides the install location.** The brief names only the
   project type. "Asks nothing" required the location prompt to go as well:
   `--yes` with neither `--local` nor `--global` installs into the project.
10. **Template placeholder.** `framework/ci/*.yml` now contain
    `node-version: '__DOS_APES_NODE_VERSION__'`. Someone who copies a
    template out of the package by hand must replace it. The CHANGELOG
    upgrade note says what to write.
11. **`cross-model-review.md` is 2 bytes under the 24,000-byte agy split
    limit** that a test pins. My first wording of the path change pushed it
    over; I shortened it. The next edit to that skill will hit the limit.
12. **agy coverage of the evidence guard is by construction, not by a live
    agy run.** `hooks.json` is derived from `settings.json` and the test
    asserts the guard is in it. I did not run agy.
13. **Out of scope, not started:** a mobile verification level, an agy
    weekly sweep, repairs to `dependency-audit.yml` and `weekly-quality.yml`
    beyond C1 and C2, the six M-0017 follow-ups, `.gitattributes` for user
    projects.
