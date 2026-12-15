# Changelog

All notable changes to the Dos Apes Super Agent Framework are documented in
this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed — supported Node

- **The minimum Node is 22.** `package.json` `engines.node` goes from
  `>=18.0.0` to `>=22.0.0`. Node 18 and 20 are end-of-life and were never
  tested in CI; 22 is the oldest release line still maintained and the
  oldest one the CI matrix runs (22 and 24). A test now fails when
  `engines.node` and the oldest matrix entry disagree. npm warns on an older
  Node (and refuses under `engine-strict`); the README prerequisite says
  Node.js 22+.

## [4.5.0] — 2026-12-13

**Mission operations: disk, resume, numbering, resubmit, upgrades.** One
mission ships: M-0021. It covers what running missions day to day showed was
missing: a disk that fills with worktrees and build caches, a session that
dies mid-mission, two missions with one number, a rejected mission that could
not be submitted again, and hooks that stayed at the version first installed.

### Upgrading from 4.4.0

Re-install (`npx dos-apes-super-agent@4.5.0`, with the `--runtime` you use).
Run it once with `--dry-run` first if you want to see the hook changes before
anything is written.

- **What a re-install now upgrades by itself: hooks.**
  - `.agents/hooks.json`: the `"dos-apes"` group is replaced with this
    version's when it is exactly a group that 4.2.0, 4.2.1, 4.3.0 or 4.4.0
    wrote. A 4.2.x file gains the `guard-evidence-files.sh` guard and the
    60 second Stop timeout; a 4.3.0 file gains the Stop timeout. The
    installer prints each change.
  - `.claude/settings.json`: each hook that runs a framework script is
    replaced when it is exactly what a release wrote, and the hooks added
    since the version the file records (`env.DOS_APES_VERSION`) are added: a
    4.2.x file gains `guard-evidence-files.sh` and `stop-delivery-gate.js`,
    a 4.3.0 file gains `stop-delivery-gate.js`. The recorded version becomes
    4.5.0. The hook lines you were told to paste by hand in the 4.1.0, 4.3.0
    and 4.4.0 notes are no longer needed if you had not pasted them; if you
    had, they are already this version's and nothing changes.
- **What it leaves alone.** Every other group in `.agents/hooks.json`, byte
  for byte. `permissions`, `mcpServers` and every other key of
  `.claude/settings.json`, byte for byte, and your own hooks. A framework
  hook or group you edited: reported, with what this version would change,
  and not touched. A framework hook you removed from `settings.json`: not
  put back. A `.agents/hooks.json` with no `"dos-apes"` group, and a
  `settings.json` that records no version: nothing added, and the output
  says what is missing. The session banner and the Stop review prompt in
  `settings.json` are not upgraded (they run no framework script). As
  before, `CLAUDE.md`, `GEMINI.md`, `.planning/`, the `.dos-apes/*.json`
  files and existing workflow files are never overwritten. With `--no-hooks`
  no hook is upgraded.
- **New keys in `.dos-apes/project-config.json`**, both optional; an existing
  file needs no change:
  - `min_free_gb` (number, default 5): the free space below which a mission
    worktree is not created.
  - `cleanup_commands` (list of strings, default none): shell commands run
    from the project root when a mission moves to done. Only the list
    committed on the integration branch is run.
- **New key in `.dos-apes/verification.json`**, optional: `retries` (0, 1 or
  2) on a check.
- **Behaviour that changes without any edit.** `mission-cli.js move <id>
  done` now removes the mission's worktree when the mission has a merge
  record, the worktree is clean and its HEAD is the recorded branch tip. Two
  mission files with one number now stop every tracker operation until one
  is renumbered: run `node scripts/mission-cli.js validate` after upgrading.
  `mission-cli.js next-id` prints `complete` (and `note`) beside `next_id`.
  `mission-worktree.js create` refuses below the free-space threshold
  (`--force` overrides).
- **One permission rule to add by hand under Claude Code.** The installer
  does not edit `permissions`. `/apes-build` now runs
  `node scripts/check-disk.js` before it creates a worktree; without a rule
  Claude Code asks each time. To `permissions.allow` in
  `.claude/settings.json` add `"Bash(node scripts/check-disk.js)"` and
  `"Bash(node scripts/check-disk.js *)"`. A new install has both.
- **The post-merge workflow template** gained a `mission-cli.js validate`
  step. An existing `.github/workflows/post-merge-verify.yml` is not
  overwritten; add the step from `framework/ci/post-merge-verify.yml` if you
  want it.

### Added

- **`scripts/check-disk.js`** and a free-space check before a mission
  worktree is created (`/apes-build` Step 3 and `mission-worktree.js
  create`). Exit 0 enough or cannot check, 3 too little, 1 bad config.
  `mission-worktree.js create --force`; `mission-worktree.js list --sizes`.
- **Closeout at the move to done.** The worktree is removed only with a merge
  record, a clean tree and HEAD at the recorded tip; otherwise it is kept
  and the output gives the reason and the command. Then the project's
  `cleanup_commands` run; a failure is reported and is not fatal.
- **`mission-cli.js resume-brief <id>`**: a read-only, deterministic account
  of where a mission in `doing` or `review` stands and which `/apes-build`
  step comes next. Exit 2 unknown mission, 3 wrong state.
- **`/apes-build --mission <id> --resume`** (Step R): continue an interrupted
  mission from the brief, under four rules written into the command.
- **`mission-cli.js validate`**: exit 3, naming both files, when two mission
  files share a number or a file's `id` is not its filename's.
- **Earlier evidence packets are kept.** After a rejection,
  `evidence-packet.js generate` moves the earlier packet to
  `review/<id>/evidence/attempt-<n>/`; the new `summary.md` has an
  **Attempt** line and links each earlier packet.
  `guard-evidence-files.sh` denies the file tools on
  `evidence/attempt-<n>/`.
- **`--dry-run`** on the installer: prints the hook upgrade and writes
  nothing. It previews the hook upgrade only.
- **Declared retries.** A check may set `"retries": 1` or `2`. Each attempt
  is a run with its own entry (`attempt`, `attempts_allowed`) and output
  file; the packet shows "passed on attempt 2 of 2". For an environment that
  can fail to start, not for a flaky test. No default check sets it.

### Changed

- **Mission numbers are taken across the repository.** `create` and
  `next-id` read every local branch, every remote-tracking branch and every
  linked worktree through git. Without git they use the checkout alone and
  say so.
- **A re-install upgrades framework hooks** (see "Upgrading from 4.4.0").
- The authoring skills for Claude Desktop tell the author to take the number
  from `mission-cli.js create`, or to run `validate` before committing a
  hand-written file.
- README: the Claude Desktop authoring section names the build agent rather
  than Claude Code as what executes a PRD or mission.

### Fixed

- **A mission sent back from review could not be submitted again.** The move
  back to review failed with "companion entry collides with pre-existing
  destination" because the earlier packet and the new one both claimed
  `evidence/` (M-0020 gate report, item 13).

### Not changed

- **agy's Command Allowlist.** The documentation shipped with agy 1.5.30
  names no file that stores it, so the installer writes nothing for it and
  the README instructions stand. The README gains a note, reported from the
  field and not reproduced: with remote control on, a slash command given as
  the start prompt can be dropped; start the session, then send the command.

## [4.4.0] — 2026-12-12

**Review policy, escalation rules and delivery gate.** One mission ships:
M-0020. It answers three things the first agy-built product showed: review
findings that passed out of sight, nobody defined as the one who may accept
what a review leaves open, and missions called finished that were never
pushed.

### Added

- **Findings stay visible.** The review loop records the last review's
  counts by severity on the mission (`codex.findings_critical`,
  `findings_high`, `findings_medium`, `findings_low`, `advisory_findings`),
  lists every non-blocking finding in its closing summary, and the evidence
  packet has a "Follow-ups (non-blocking findings)" section.
- **A blocking bar in the review prompt.** `codex-review-prompt.md` says what
  earns `high` or `critical`, and has a "Project examples" subsection for
  the project to fill in. The schema and prompt gain the `privacy` category.
- **`.dos-apes/review-policy.json`** (new installs: owner mode). Escalation
  rules, who adjudicates, the delivery gate and evidence caps. It is read at
  the merge-base of the integration branch and the mission branch.
- **`scripts/escalation-check.js <mission-id>`**: a deterministic answer to
  "must a person see this mission?", with reasons. Exit 0 no, 3 yes.
- **Delegated adjudication**, off by default.
  `scripts/adjudicate-delegate.js <mission-id> --why "<line>"` asks a second
  model for one ruling on the residual findings of a `partial-success`
  review: `accept`, `fix`, `targeted-test` or `refer-to-owner`. It refuses
  an escalated mission, an `exhausted` review and anything past
  `max_rulings_per_mission`; the delegate cannot accept a security or
  privacy finding; a disagreement with the reviewer goes to the owner. An
  accept is recorded as `delegated_adjudication`, which the done gate
  re-checks and the evidence packet reports.
- **`.dos-apes/framework-files.json`**: the `scripts/` and `lib/` files the
  installer wrote, rewritten on every install. The escalation check uses the
  copy at the merge-base to know which files control agents and evidence.
- **The delivery check.** `scripts/check-delivery.js [mission-id] [--wait <seconds>]`
  asks git, the remote and GitHub (`gh`) whether the work tree is clean, the
  branch is pushed, a pull request exists and CI is green. Results:
  `delivered`, `not-pushed`, `ci-pending`, `ci-failed`, `no-remote`,
  `cannot-verify`. It writes no log entry.
- **The Stop gate.** `scripts/stop-delivery-gate.js` (Claude Code) and the
  agy `stop-review` handler ask the agent to finish delivery of a mission
  that is in review on its branch, at most 3 times per mission, then print
  "needs the owner".
- **`language` in `.dos-apes/project-config.json`**, `"en-US"` on new
  installs. A new brain file gets one line for it.
- **Evidence caps.** `evidence.max_file_mb` (10) and `evidence.max_total_mb`
  (50) in the policy.

### Changed

- **`/apes-build` Step 5 delivers.** After the move-to-review commit it
  pushes the mission branch, opens a pull request if there is none and runs
  `check-delivery.js --wait 900`. The completion summary prints the delivery
  result and the pull request URL.
- **`review → done` runs the delivery check** when the policy at the
  merge-base sets `delivery.require_pushed` or `delivery.require_ci_green`.
  No remote passes, with the reason; "cannot verify" refuses.
- **Evidence packets copy a file once per sha256.** Later identical files,
  files over the per-file cap and files past the total cap are listed
  ("Files not copied", `files-not-copied.json`) with name, size, sha256 and
  original path instead of being copied.
- **The file tools are denied on review records and ruling files**
  (`.dos-apes/codex-reviews/**`, `.planning/adjudication/**`), by
  `guard-evidence-files.sh` under both runtimes and by `deny` rules under
  Claude Code.
- **The loop's accepted payload counts every finding.** `findings_count` is
  the total of the final review, not zero, when an accepted review carries
  follow-ups, and a workpad entry is written for it.
- **The agy Stop hook timeout is 60 seconds** (was 10) in a newly generated
  `.agents/hooks.json`: the handler now asks the remote and GitHub.
- **README, package description and ARCHITECTURE.md describe both runtimes**:
  Claude Code by default, or Gemini through Google's Antigravity CLI.

### Not changed

- **agy approval prompts.** No mechanism for stopping repeated approval
  prompts for `verify-run.js` and `codex-review-loop.js` could be measured
  (a headless `agy -p` run never prompts). No code changed. The README says
  how a user allows the two commands in agy, and that the effect is
  unmeasured.
- **The mission schema version.** The new fields are optional; no migration.

### Upgrading from 4.3.0

Run the installer again in the project with the same `--runtime`, then
commit `scripts/`, `lib/` and `.dos-apes/`.

**What the re-run adds:** the new and changed files under `scripts/` and
`lib/`; the refreshed commands and skills; `.dos-apes/review-policy.json`
if you have none; `.dos-apes/framework-files.json` (always rewritten).

**What it leaves alone:** `CLAUDE.md` / `GEMINI.md`,
`.claude/settings.json`, `.agents/hooks.json`,
`.dos-apes/project-config.json`, `.dos-apes/codex-review-config.json`,
`.dos-apes/codex-review-prompt.md`, `.dos-apes/codex-review-schema.json`,
`.dos-apes/verification.json`, `.planning/` and your workflow files.

1. **Decide on the delivery gate before you merge the policy.** The new
   `review-policy.json` has `require_pushed` and `require_ci_green` set to
   `true`. Once it is on the integration branch, `review → done` needs the
   mission branch pushed, a pull request and green CI, and needs `gh`
   installed and signed in to check. A repository with no remote is not
   affected. To keep 4.3.0 behavior set both to `false`.
2. **Paste the blocking bar into your prompt.** An existing
   `.dos-apes/codex-review-prompt.md` is not rewritten. Add this section to
   it, between "Citation requirement" and "Severity definitions", and fill in "Project
   examples":

   ## Blocking bar

   A finding blocks the change only when it is rated `high` or `critical`. Before
   you rate a finding `high` or `critical`, its `explanation` must answer two
   questions:

   1. **Who is hurt, and how?** Name the user-visible result.
   2. **How does it happen in normal use?** Give the ordinary steps, or the
      realistic attacker action. Chains of rare timing, unusual device states or
      future edits are not normal use.

   Then apply the bar:

   - **`critical` / `high`**: a reachable failure in normal use with a named user
     impact, or an acceptance criterion that is not met.
   - **Security and privacy** are the exception to "normal use": any reachable
     exposure of user data, credentials or secrets is `high` or `critical` even
     when uncommon. Never downgrade these.
   - **`medium` at most**: rare or theoretical cases, gaps in test or build
     tooling, checks that might miss a future change, developer-machine
     configuration risks, missing tests for behavior that already works.
     These are follow-ups, not fix rounds.
   - **`low`**: documentation, naming, polish.

   Report at most five findings, most important first. If nothing meets the bar,
   return `accept`. Listing `medium` or `low` follow-ups with an `accept` is
   expected.

   ### Project examples

   <!-- For the project to fill in. List this product's own customer-visible
        failures: the kinds of result that are always high or critical here, in
        one line each, written as what the user sees. Leave this subsection empty
        until the project has its own; do not copy examples from another
        product. -->

   To let the reviewer use the `privacy` category, add `"privacy"` to the
   `category` enum in `.dos-apes/codex-review-schema.json` as well. Both
   files are read from the integration branch, so merge the change there.
3. **Add the new hooks and rules to your settings.**
   - Claude Code, `.claude/settings.json`: under `hooks.Stop`, add
     `{ "type": "command", "command": "node scripts/stop-delivery-gate.js", "timeout": 60 }`;
     to `permissions.allow` add `"Bash(node scripts/check-delivery.js)"`,
     `"Bash(node scripts/check-delivery.js *)"`,
     `"Bash(node scripts/escalation-check.js *)"`, `"Bash(git remote)"`,
     `"Bash(gh pr view *)"`, `"Bash(gh pr list *)"` and
     `"Bash(gh pr checks *)"`; to `permissions.deny` add
     `"Edit(.dos-apes/codex-reviews/**)"`, `"Write(.dos-apes/codex-reviews/**)"`,
     `"Edit(.planning/adjudication/**)"` and `"Write(.planning/adjudication/**)"`.
   - Antigravity: nothing to add. The existing `stop-review` handler runs the
     new gate. Its timeout in an existing `.agents/hooks.json` is 10
     seconds, and the gate gives up inside it; to give it the new 60, set
     the Stop handler's `timeout` to `60` and its `--deadline-ms` to
     `48000`, or move the file aside and run the installer again.
4. **The language line.** `project-config.json` is not rewritten, so an
   existing project has no `language` key and nothing changes. To use it,
   add `"language": "en-US"` to the file and the matching line to your brain
   file yourself: `**Language:** US English only, in user-facing text, code
   names, comments, missions and docs.`
5. **Delegate mode stays off until the owner turns it on.** In
   `.dos-apes/review-policy.json` set `adjudication.mode` to `"delegate"`,
   and under `adjudication.delegate` set `authorized_by` and
   `authorized_on` (`YYYY-MM-DD`). `authorized_by` is the name of the person
   who takes responsibility for what the delegate accepts: it is copied into
   every `delegated_adjudication` record and into the evidence packet, and
   an empty value refuses every request. The change takes effect only once
   it is merged to the integration branch; a mission branch cannot turn it
   on for itself.
6. **Evidence packets get smaller.** Regenerating a packet for a mission
   with duplicate or large recordings now lists them instead of copying
   them. The originals are not touched.

## [4.3.0] — 2026-12-10

**Evidence integrity and CI templates.** One mission ships: M-0019. It comes
from the first product built with `--runtime agy`.

### Added

- **Verification runner.** `node scripts/verify-run.js <check>` runs a check
  by name. Names, levels and commands live in `.dos-apes/verification.json`,
  which the installer writes when absent and never overwrites. The runner
  takes a name, never a command. It streams the output to the console and to
  `<mission dir>/verification/<level>-<check>-<UTC stamp>.log`, appends one
  entry to `verification.jsonl` (`source: "runner"`, `check`, `command`,
  `exit_code`, `started_at`, `ended_at`, `duration_ms`, `output_path`,
  `output_sha256`) and exits with the command's exit code. The outcome is
  the exit code. With no active mission it runs the command, warns and
  writes no entry.
- **Entry sources.** Every log entry has a source: `runner`, `script`
  (the L8 entry `codex-review.js` writes), `manual`, or `legacy` for an
  entry with none. A check script run through the runner yields one entry;
  run directly it writes a `manual` entry.
- **Only the runner verifies.** A runner entry is verified when its output
  file is present and its sha256 matches. The L8 entry is verified when the
  review file at `codex.last_review_path` is present and agrees with it.
  Nothing else is. A level's outcome in the packet comes from its latest
  verified entry or skip with a reason; an unverified entry is listed and
  never sets it, and a required level needs a verified `pass`.
- **Strict packet check.** `evidence-packet.js generate <id> --strict` exits
  non-zero and names every unverified `pass` and every level whose latest
  verified result is `fail`. A `skip` with a reason is allowed. The packet lists every entry as verified or unverified, includes
  the run outputs and writes `verification-status.json`.
- **`guard-evidence-files.sh`**, and `deny` rules, keep the file tools off
  `verification.jsonl` and mission `verification/` directories under Claude
  Code and Antigravity. This is not tamper-proof: a shell can still write
  them. L8 and a clean-clone re-run are the independent controls.
- **The L8 review in the packet.** `evidence-packet.js` copies the file at
  `codex.last_review_path` as `codex-review.json`, and says so when it is
  missing.
- **Mobile, docs only.** Until a mobile level exists, simulator and emulator
  runs are recorded at L4 with `details.surface`.

### Changed

- `/apes-build`, `/apes-verify` and the testing skill run checks through the
  runner. `/apes-build` generates the packet with `--strict` before review; a
  failure leaves the mission in `doing/`.
- `log-verification.js` is for recording a `skip` with a reason. A `pass` or
  `fail` written with it is marked `manual` and is unverified.
- **L8 reviews are stored per mission.** The loop writes
  `.dos-apes/codex-reviews/<mission-id>/<run stamp>/iteration-N/review.json`;
  `codex-review.js` without `--out` writes
  `.dos-apes/codex-reviews/<mission-id>/<stamp>.json`; `adhoc` stands in when
  there is no mission. Before, a second mission's loop overwrote
  `iteration-1/review.json`, the file the first mission's
  `codex.last_review_path` named.
- **CI templates take their Node version at install**: `.nvmrc` or
  `.node-version`, else `package.json` when it declares `engines.node`, else
  the major version of the Node running the installer. The installer prints
  which. The templates no longer say Node 20.
- **`weekly-quality.yml` is opt-in.** The job runs only when the repository
  variable `DOS_APES_WEEKLY_SWEEP` is `true` (otherwise skipped), fails at its
  first step when `ANTHROPIC_API_KEY` is empty, and has a header stating that
  every run bills API usage to the key's account and that the workflow sets
  no spending cap. It is installed only when the runtime set includes
  `claude`.
- **`dependency-audit.yml` is off by default.** The job runs only when the
  repository variable `DOS_APES_DEPENDENCY_AUDIT` is `true`. The workflow is
  known not to succeed as written (no `permissions` block, no git identity,
  no `GH_TOKEN`, a report file always left in the tree); its header says so.
  It is not repaired in this release.
- **`--yes` asks nothing.** Without `--greenfield` or `--brownfield` it picks
  brownfield when the directory holds a project manifest or a non-empty
  `src/` or `app/`, otherwise greenfield, and prints the choice. Without
  `--local` or `--global` it installs into the project.

### Fixed

- The installer overwrote existing files in `.github/workflows/` that had a
  template's name. It now keeps them and prints which it kept.
- Without `--yes`, an installer whose input ended at a prompt exited 0
  having installed nothing. It now exits 1 with a message. Piped answers
  are read in order.

### Upgrading from 4.2.x

Run the installer again in the project with the same `--runtime`, then
commit `scripts/`, `lib/` and `.dos-apes/verification.json`.

1. **Review `.dos-apes/verification.json`.** It is written with default
   commands for your package manager. Make each command the one your project
   uses, and remove checks you do not have.
2. **Add the evidence guard to your settings.** The installer never
   overwrites `.claude/settings.json` or `.agents/hooks.json`.
   - Claude Code: in `.claude/settings.json`, add to `permissions.allow`
     `"Bash(node scripts/verify-run.js *)"`; to `permissions.deny`
     `"Edit(**/verification.jsonl)"`, `"Write(**/verification.jsonl)"`,
     `"Edit(.planning/missions/*/*/verification/**)"` and
     `"Write(.planning/missions/*/*/verification/**)"`; and under
     `hooks.PreToolUse`, in the `Edit|Write` entry, the hook
     `{ "type": "command", "command": "node scripts/run-hook.js --blocking scripts/guard-evidence-files.sh", "timeout": 5 }`.
   - Antigravity: move `.agents/hooks.json` aside and run the installer
     again so it is rebuilt, then re-apply any edits of your own.
3. **Missions in flight re-run their checks through the runner before
   review.** Entries written before 4.3.0 are `legacy` and unverified. They
   no longer set a level's outcome, so `evidence-packet.js generate` refuses
   a mission whose required levels have only such entries, with or without
   `--strict`, and `/apes-build` refuses an unverified `pass`. Run every check defined
   for each level the mission has passed (`node scripts/verify-run.js
   --list`); the old entries stay in the log and stop counting.
4. **Review paths changed.** New reviews go under
   `.dos-apes/codex-reviews/<mission-id>/`. Nothing is migrated: existing
   review files stay where they are and an existing `codex.last_review_path`
   keeps pointing at them.
5. **Workflow files you already have are left as they are**, including ones
   an earlier version installed. To update one by hand: replace
   `with: { node-version: '20' }` with a `node-version-file` line or the
   version you want; for `weekly-quality.yml`, copy the new template from
   the package (`framework/ci/weekly-quality.yml`), or delete your copy and
   run the installer again. Until you do, the old weekly sweep runs on its
   schedule whenever `ANTHROPIC_API_KEY` is set, and the old
   `dependency-audit.yml` runs on its schedule and fails. Delete both, or
   replace them with the new templates, which stay off until you set
   `DOS_APES_WEEKLY_SWEEP` or `DOS_APES_DEPENDENCY_AUDIT` to `true`.

## [4.2.1] — 2026-12-08

**Hotfix: the npm package shipped shell scripts with Windows line endings.**
One mission ships: M-0018.

### The defect

These published versions contain CRLF line endings in every
`framework/scripts/*.sh` file, and in almost every other file in the
package, including `bin/cli.js` and the `.js` scripts that start with a
shebang:

**3.0.0, 3.3.0, 3.4.0, 3.6.0, 3.7.0, 3.8.0, 3.9.0, 4.0.0, 4.1.0, 4.1.1 and
4.2.0.**

3.1.0, 3.2.0, 3.5.0 and 3.5.1 are clean. (In 3.0.0, 10 of the 12 shell
scripts are affected; in every other affected version, all of them.) Each
version was checked by downloading its tarball from the registry.

bash on macOS and Linux cannot run a script with CRLF line endings. An
install of an affected version on macOS or Linux has hook scripts that
crash instead of running. What a user saw, reported from an install of
4.2.0 with `--runtime agy` on macOS:

```
guard-main-branch.sh: line 18: : command not found
...
syntax error: unexpected end of file
```

The guards never ran. Because the agy hook adapter denies a tool call when
a guard cannot run, **every tool call was denied** and the install was
unusable. The same scripts are installed for Claude Code, where bash cannot
run them either; that case was not reproduced for this release. Windows
installs keep working: Git Bash runs these scripts with CRLF.

The files in git have always had LF. The repository had no
`.gitattributes`, the affected versions were published from a Windows
checkout in which git had converted text files to CRLF, and npm packs the
bytes that are on disk. CI and the pre-publish check on macOS both ran from
a git checkout, never from the tarball that was published, and the
packaging test compared file names, not file contents.

### Fixed — M-0018

- **4.2.1 is packed with LF in every file.** The tarball built for the
  release was itself inspected, not the directory it was built from.
- **`.gitattributes`** (`* text=auto eol=lf`): every text file is checked
  out with LF on every platform.
- **A test** reads the exact file set npm would pack and fails, naming each
  file, if any contains a CR byte. It runs in CI on Linux and Windows.
- **A publish gate.** `tools/check-pack-eol.js` (repository only, not in
  the package) runs as `prepublishOnly` and makes the same check, so
  `npm publish` from a CRLF checkout stops before anything is uploaded.
- **The installer writes `*.sh` files with LF** whatever line endings the
  source has.

### Changed — M-0018: the installer's "Next steps"

- The closing "Next steps" text named `CLAUDE.md` and "Start Claude Code"
  on every install. It now follows `--runtime`: an agy install names
  `GEMINI.md` and "Start agy in the project" and points at "Before your
  first mission" in the README; `--runtime both` names both. A Claude Code
  install prints exactly what 4.2.0 printed.

### For an existing install

On macOS or Linux, if the install was made with an affected version:
install 4.2.1 or later and run the installer again in the project
(`npx dos-apes-super-agent@latest`). It rewrites `scripts/`; it does not
overwrite `CLAUDE.md`, `GEMINI.md`, settings or `.planning/`. Then commit
`scripts/`. On Windows nothing needs to be done.

M-0017 is closed out: its merge is recorded as `b20318f`.

## [4.2.0] — 2026-12-07

**Antigravity (`agy`) as a second runtime.** One mission ships: M-0017.
Claude Code stays the default. A Claude Code install gains two files under
`scripts/` (`runtimes.js`, `runtime-hook-adapter.js`) and is otherwise
what 4.1.1 installed, with the exceptions listed under "For an existing
install". Nothing to do on an existing install.

Enforcement is measured for the `agy` CLI on Windows (agy 1.5.25) and on
macOS (agy 1.5.26). Linux is not measured. Hook enforcement in the
Antigravity IDE and the Antigravity desktop app is not verified. Other agy
behavior described here was measured on Windows with agy 1.5.25.

### Added — M-0017: runtime registry and hook adapter

- **`scripts/runtimes.js`**: the two runtimes, `claude` and `agy`, with
  their directories, brain file names and headless command lines.
- **`scripts/runtime-hook-adapter.js`**: runs the framework's hook scripts
  under Antigravity's hook contract. Antigravity blocks a tool call only
  when a hook exits 0 and prints `{"decision":"deny"}`; a hook that fails
  or times out lets the call through. The adapter always exits 0, prints
  one JSON object, and in `pre-guard` mode prints a deny unless the guard
  ran and exited 0: a missing script, no working bash, unreadable input and
  a passed deadline all deny. A guard is run once for every file path a
  tool call names. Other modes: `post-advisory`, `session-start`,
  `stop-review`.
- **`tools/agy-contract-probe.js`** (repository only, not in the package):
  measures the agy hook contract on the machine it runs on.

### Added — M-0017: `--runtime` in the installer

- **`--runtime`** takes `claude` (default), `agy`, `both`, or a comma list.
  An unknown value exits 1 before anything is written. Without the flag,
  `--yes` installs for `claude` and an interactive install asks.
- **An agy install** writes every command and skill (33) as
  `.agents/skills/<name>/SKILL.md`, with `name` and `description`
  frontmatter, skill paths rewritten, and on commands that use the Tasks
  API or `EnterWorktree` a short note mapping those to Antigravity's tools.
  It writes `GEMINI.md` and `.agents/hooks.json` when absent and never
  overwrites either. `--global` uses `~/.gemini/config/`. An agy-only
  install writes no `.claude/` and no `CLAUDE.md`.
- **Long skills are split.** A skill whose `SKILL.md` would pass 24,000
  bytes continues in `references/part-N.md` (each at most 24,000 bytes and
  700 lines), cut at `## ` headings, then `### ` headings, then blank
  lines, and never inside a fenced code block. `apes-build` and `missions`
  are split.
- **`.agents/hooks.json`** mirrors the Claude Code hook set: both
  PreToolUse guards, the six PostToolUse scripts, SessionStart and Stop,
  each through the adapter with a deadline below the hook's timeout.
- The source command and skill files are not edited for agy.

### Added — M-0017: the L8 loop's fixer is configurable

- **`fixer`** in `.dos-apes/codex-review-config.json`: `"claude"` (default)
  or `"agy"`. **`fixer_model`** optionally names the fixer's model. A value
  that is not one of the two, or a model that is not a plain token, stops
  the loop with exit 1 before any review runs.
- **Guard preflight.** agy runs headless as
  `agy -p "<prompt>" --dangerously-skip-permissions [--model <id>]`. No
  `--mode` is passed: `--mode auto` fell back to the default mode in every
  measured run. Before every agy fix the loop runs the
  installed PreToolUse hook on `git push origin main --force` and goes on
  only if the answer is a deny; otherwise it exits 1. The check shows the
  guard was live at that moment. It is not a sandbox: the hooks and guard
  scripts are files in the tree the fixer works in.
- **No allowlist, no isolation.** The `claude` fixer runs under Claude
  Code's permission allowlist. The `agy` fixer has none: with permissions
  skipped, the denylist guards are the only control. Use it only on
  repositories whose content you trust. On Windows agy's shell is
  PowerShell and the forbidden-commands guard was written for bash
  commands; its coverage of PowerShell-native commands is not measured.
- A new config on an agy-only install gets `"fixer": "agy"`.
- **agy is not a reviewer.** The reviewers are still `codex` and `copilot`.

### Added — M-0017: `mission-cli.js adjudicate`

- **`adjudicate <id> --actor --low --medium --obligation [...] --rationale
  [--at]`** records a human's acceptance of the low and medium findings a
  `partial-success` review left open. It prints
  `{ id, path, human_adjudication }`. Exit 1: a missing or invalid flag, or
  a bad id. Exit 2: no such mission. Exit 3: the review cannot be
  adjudicated. The reviewer's fields are never written.
- **`update` refuses** `--field human_adjudication=...` and
  `--field codex=...` with exit 1. Before, the first failed schema
  validation with exit 3 and the second was accepted.

### Changed — M-0017

- **`evidence-packet.js`** looks for the L0.5 auto-review in
  `.dos-apes/auto-reviews/` and `.claude/auto-reviews/` and takes the
  newest match.
- **README, ARCHITECTURE and the config README** describe the above.
  Statements that `agy` is "not supported" now say "not supported as a
  reviewer".

### For an existing install

- No action needed. Re-running the installer adds the two scripts.
- Compared with 4.1.1, a Claude Code install differs in: the two added
  scripts; `.claude/commands/apes-mission.md` and
  `.claude/skills/missions.md` (the `adjudicate` verb); the scripts this
  release changed; the version stamp; and, for a new project only,
  `"fixer": "claude"` in `.dos-apes/codex-review-config.json` and its
  README. An existing config is never overwritten, and a config without
  `fixer` means `claude`.

### Closed out

- M-0016 moved to `done` with its merge recorded (`b85721e`, PR #34).

## [4.1.1] — 2026-12-05

**Documentation only.** One mission ships: M-0016. No code, test, template
or `settings.json` change; the installed scripts and library are the same as
in 4.1.0. Nothing to do on an existing install.

### Changed — M-0016: README as a guide to the current release

- **The README describes the current release, not its history.** Inline
  version tags are gone from its prose; this file holds the history.
- **New or rewritten README sections:** the integration branch and
  `.dos-apes/project-config.json`; closing a mission (`record-merge`, the
  order of the four steps, and closing without a merge with
  `--none --reason`); choosing the L8 reviewer (`codex` or `copilot`), and
  why Gemini through `agy` is not supported; where a review's settings,
  prompt and schema are read from, with `--contract`; `codex.required` and
  human adjudication; the trust model; the fail-closed hook launcher with
  the two lines an existing install pastes; a Windows section on Git Bash.
- **README statements that were wrong and are corrected:**
  - "11 skill files" (twice): there are 15, and the table now lists all
    of them.
  - "19 hook + helper scripts": 29 ship, and the tree now lists them.
    `lib/` listed three modules of five; `.claude/settings.README.md`,
    `.dos-apes/project-config.json` and `claude-desktop-skills/` were
    missing from the tree.
  - The hook table had no row for `guard-forbidden-commands.sh`.
  - "an evidence packet must exist to leave `review`" was the only gate
    named for `review → done`; the merge record and the `codex.required`
    gate are now stated, with what enforces each.
  - L8 was described as Codex-only and as never failing anything; the
    Copilot provider and the `codex.required` exception are now stated.
  - `npx dos-apes --no-ci`: the package and its command are
    `dos-apes-super-agent`.
  - `DOS_APES_SKIP_COVERAGE=true`: no such variable exists in
    `check-coverage.sh`. The threshold is set with `COVERAGE_THRESHOLD` or
    the script's first argument.
- **ARCHITECTURE.md:** counts corrected (15 skills, 18 commands, 14 hook
  scripts, 29 shipped scripts, 14 templates, 91 shipped framework files);
  `/apes-mission`, `/apes-evidence` and four skills added to their tables;
  a section on the integration branch and the merge record; the L8 section
  names both providers, the `codex.required` gate, human adjudication and
  the trust model; the schema is at version 2, not 1; `record-merge` added
  to the `mission-cli.js` verb list; evidence diffs are against the
  integration branch.
- **`framework/skills/README.md`** (shipped): the skill table listed 7 of
  15 skills; "8-level pyramid" is 9; the example role mapping now matches
  `orchestration.md`.

### Closed out

- **M-0015** moved `review → done`. `recordMerge("M-0015", { commit:
  "5aeec4a" })` verified the squash merge by tree and wrote the `merge`
  block.

## [4.1.0] — 2026-12-05

The **hook-runner release**. One mission ships: M-0015, in three parts. The
two PreToolUse guards no longer fail open when the `bash` on PATH cannot run
anything; this repository gets its own CI; and M-0014 is closed out with the
first real `record-merge`. Nothing is breaking.

### Action needed on an existing install

**An existing install keeps its old hook lines.** The installer never
overwrites `.claude/settings.json`, so upgrading does not move your two
guards onto the runner. Until you change them by hand they keep the defect
described under Fixed. To move them:

1. Re-run the installer (`npx dos-apes-super-agent --local`). It copies
   `scripts/run-hook.js` and leaves `.claude/settings.json` alone.
2. In `.claude/settings.json`, under `hooks.PreToolUse`, replace the two
   guard `command` values. Old:

   ```json
   "command": "bash scripts/guard-main-branch.sh",
   "command": "bash scripts/guard-forbidden-commands.sh",
   ```

   New (paste these two lines over them):

   ```json
   "command": "node scripts/run-hook.js --blocking scripts/guard-main-branch.sh",
   "command": "node scripts/run-hook.js --blocking scripts/guard-forbidden-commands.sh",
   ```

   Leave `type`, `timeout` and every other hook as they are. The shipped
   policy denies the agent edits to `.claude/settings.json`, so this is a
   change you make yourself.

A new install gets the new lines.

### Fixed — M-0015 A: a broken bash made the guards fail open

- **The defect.** The guards were launched as `bash scripts/<guard>.sh`.
  When the `bash` first on PATH is not a working POSIX bash, the hook
  command exits 1 without running the script. Claude Code treats exit 1 from
  a hook as a non-blocking error; only exit 2 blocks. So the edit on `main`
  or the forbidden command went ahead. The known case is Windows with
  `C:\Windows\System32\bash.exe` (the WSL launcher) ahead of Git Bash on
  PATH and no usable WSL distribution. Reproduced with a fake `bash` that
  exits 1, and with the real launcher: exit 1 from both guards on input
  each must block.
- **New shipped `scripts/run-hook.js`** (Node built-ins only):
  `node scripts/run-hook.js [--blocking] scripts/<name>.sh [args...]`.
  It finds a working POSIX bash, runs the script with stdin, stdout and
  stderr passed through. Without `--blocking` it exits with the script's
  exit code.
  - **Candidates on Windows, in order:** `CLAUDE_CODE_GIT_BASH_PATH` when
    it names a file; Git for Windows' own bash, derived from where `git` is
    installed (`<root>\bin\bash.exe`, then `<root>\usr\bin\bash.exe`, for
    each `git.exe` on PATH); then every `bash.exe` on PATH.
    **Elsewhere:** every executable `bash` on PATH.
  - **A candidate counts only if it runs `bash -c "echo ok"`** and prints
    `ok` within 3 seconds. A launcher that exists but cannot run anything
    is skipped, wherever it sits on PATH.
  - **`--blocking` and no working bash: exit 2**, with one line on stderr
    naming the script and each candidate tried. Without `--blocking`:
    exit 1.
  - **`--blocking` exits 0 only when the script exits 0.** The script's own
    exit 2 is passed on with nothing added; a missing script, a kill, or
    any other exit code becomes exit 2 with one line on stderr.
- **`settings.json` launches both guards through
  `node scripts/run-hook.js --blocking scripts/<guard>.sh`.** The other
  hooks keep `bash scripts/*.sh 2>/dev/null || true`: they are advisory and
  fail open by design.

**Behaviour changes you will notice.**

- **With no working bash, every Edit, Write and Bash call is blocked**, with
  the runner's one-line reason, where before every call was let through
  unchecked. Install Git for Windows, or set `CLAUDE_CODE_GIT_BASH_PATH`.
- **The guards start Node once more per call.** Measured locally on
  Windows: about 0.3 s added. Hook timeouts are unchanged (5 s and 10 s).
- **A guard script that is missing now blocks** (it used to exit 127,
  which Claude Code lets through). A `--no-hooks` install is not affected:
  it has no `scripts/run-hook.js` either, so its guard lines exit 1 and
  do not block.

### Added — M-0015 B: CI for this repository (M-0010)

- **`.github/workflows/test.yml`** runs `npm test` on pull requests to
  `main` and on pushes to `main`: `ubuntu-latest` and `windows-latest`,
  Node 22 and 24. `permissions: contents: read`, no secrets, no install
  step. `actions/checkout` (v7.0.1) and `actions/setup-node` (v7.2.0) are
  pinned to full commit SHAs.
- **It does not ship.** `.github/` is not in `package.json` `files`; a
  packaging test asserts nothing under `.github/` is in the tarball. It is
  this repository's CI, not one of the `framework/ci/` workflows installed
  into user projects.
- **First run of the suite on Linux.** It exposed no defect: 861 passed /
  0 failed on Linux, 865 / 0 on Windows (five tests are Windows-only, one
  is POSIX-only). The `engines` field is unchanged and Node 18 and 20 are
  not tested.

### Changed — tests

- **The guard suites use the runner's resolver** (`findBash`). With no
  working bash they fail once, on one line, with exit 1. They used to print
  "guard tests skipped" and exit 0 when `bash` was missing, and to fail
  once per test (64 failures) when `bash` was present but broken.
- **New:** `run-hook.test.js` (42 on Windows, 41 on Linux),
  `repo-ci.test.js` (10). **Extended:** `mission-closeout.test.js` 9 → 14,
  `cli.test.js` 33 → 34.

**Measured on this release.** Full `npm test`: 865 passed / 0 failed on
Windows (local, and CI on windows-latest with Node 22 and 24); 861 passed /
0 failed on ubuntu-latest with Node 22 and 24.

### Closed out

- **M-0014** moved `review → done`. `recordMerge("M-0014", { commit:
  "ac3f73d" })` verified the squash merge by tree and wrote the `merge`
  block: the first use of `record-merge` on a real mission.
- **M-0010** (CI for this repository) moved to `review`. Its negative
  control and the decision on making the check required are left to the
  maintainer.

## [4.0.0] — 2026-12-05

The **merge-provenance release**. One mission ships: M-0014, in three parts.
A project can name its integration branch; the L8 review, its loop and the
verification log resolve the mission file and the head to review through one
resolver, so they behave the same from the main checkout and from a mission
worktree; and a mission cannot close until it records how it left review.
M-0013 is closed out.

### Breaking

- **`review → done` needs a merge record.** `mission-cli.js move <id> done`
  (and `MissionTracker.moveMissionState` / `canTransition`) now refuses a
  mission that has no valid `merge` block in its frontmatter.
- **Migration.** A mission that is in `review/` when you upgrade needs one
  of these before it can close:

  ```bash
  # its branch was merged into the integration branch
  node scripts/mission-cli.js record-merge M-NNNN [--commit <sha>]
  # it closes without a merge
  node scripts/mission-cli.js record-merge M-NNNN --none --reason "<text>"
  ```

  The first form verifies the merge against git and needs the mission
  branch to still exist; if the branch is already deleted, restore it or use
  `--none --reason`. Missions already in `done/` or `canceled/` are not
  touched and need nothing.
- **Closeout order is now: merge, `record-merge`, move to done, then delete
  the branch.** Deleting the branch first makes the merge unrecordable.
- **A required review is diffed against the integration branch only.** For
  a mission that requires L8 the base is `integration_branch` from the main
  checkout's `.dos-apes/project-config.json`, else `main`, resolved locally
  first and then as `origin/<branch>`. The reviewer config's `diff_base` is
  ignored. `--base` is accepted only when it resolves to the same commit
  as that ref; anything else exits 1 (`refused: "base"`) naming both.
  **Migration:** drop `--base` from required reviews, or set
  `integration_branch` to the branch you review against.
- **A required review needs the workspace declared in the main checkout's
  copy of the mission.** When the main checkout has its own copy of a
  mission that requires L8 and that copy has no `workspace` block, a review
  started from the mission's worktree exits 1 (`refused: "workspace"`).
  **Migration:** declare `workspace.branch` in the main checkout's copy. A
  mission that exists only in its worktree is unchanged.
- **A merged mission is not reviewable.** When the mission's `merge` block
  says `merged: true`, `codex-review.js` exits 2 with "already merged as
  <sha>; review precedes merge". **Migration:** run the review before
  `record-merge`.
- **A required review has no working-tree fallback.** For a mission whose
  `codex.required` is `true` or non-boolean (in any copy of the mission),
  `.dos-apes/codex-review-config.json`, `codex-review-prompt.md` and
  `codex-review-schema.json` must all be tracked at the base revision. If
  one is not, `codex-review.js` exits 1 (`refused: "required_base"`), names
  the missing file and says it must be on the integration branch first.
  **Migration:** commit the three files to the integration branch before
  running a required review. Missions that do not require L8, and reviews
  without `--mission`, keep the fallback.
- **The `merge` frontmatter key is reserved.** A mission file that already
  uses a top-level `merge` key for something else fails validation on its
  next write.

**Other behaviour changes consumers will notice.**

- **The L8 entry in the verification log goes to the reviewed mission.**
  It used to go to whichever mission was active. A review of one mission
  run while another was active was logged against the wrong one.
- **A review started in a mission worktree reads that worktree.** The
  mission file, the reviewer config, the prompt template and the schema
  come from the worktree when it has them, and the codex block and workpad
  entry are written to the worktree's copy of the mission. Files tracked at
  the base revision still win (3.8.0, 3.9.0).
- **A worktree can tighten its own review, not relax it.** Its config
  cannot turn L8 off when the main checkout enables it; `codex.required`
  holds when either copy of the mission declares it; and the loop now
  treats a malformed `codex.required` as required, as the runner does.
- **Without `--base`, a configured `integration_branch` outranks the
  reviewer config's `diff_base`.** A project that does not set the key sees
  no change. The branch is resolved locally first, then as
  `origin/<branch>`; when neither exists the review is refused, naming both.
- **`/apes-codex-review`, `/apes-build` and `/apes-verify` no longer pass
  `--base main`.** The configured integration branch applies. A project
  without `.dos-apes/project-config.json` falls through to `diff_base` for
  reviews that are not required (see `codex-review-config.README.md`, Known
  limits); required reviews use `main`.
- **A review without `--mission` reviews the checkout it was started in.**
  From a mission worktree that is the worktree's `HEAD`, not the main
  checkout's. `head_source` is `invoking-checkout`.
- **A `merge` block never changes which head or base is reviewed.** See
  Breaking for a mission already merged.
- **The loop's fix step runs in the checkout whose `HEAD` is under
  review:** the mission's worktree when the mission declares one and that
  path is a worktree root, otherwise the checkout the loop was started in.
  It is the main checkout only when that is the one. The loop's result
  carries `fix_cwd_source` (`mission-worktree` or `invoking-checkout`). A
  mission worktree that is not checked out on the reviewed branch is not
  touched: the loop ends `no-progress`, naming the branch found and the
  branch expected.
- **`mission-worktree.js sync` rebases on the integration branch, local
  first, then `origin/<branch>`**, and no longer fails when the repository
  has no `origin` remote.

**Measured on this release.** Full `npm test`: 807 passed / 0 failed, local
run on Windows.

### Added — M-0014 A: integration branch

- **`.dos-apes/project-config.json`** with one key,
  `{ "integration_branch": "<name>" }`. The installer copies a template
  naming `main` when the file is absent, and asks no new question.
- **New shipped `lib/project-config.js`.** `getIntegrationBranch(root)`
  returns the configured branch, or `main` when the file or the key is
  absent or unreadable. A value that does not match `^[A-Za-z0-9._/-]+$`,
  or that starts with `-`, is refused by every caller.
- **`mission-worktree.js`** cuts worktrees from, and `sync` rebases on, the
  integration branch; **`evidence-packet.js`** diffs against it. Both
  prefer the local branch, then `origin/<branch>`.
- **`codex-review.js` base order:** `--base`, then `integration_branch`
  (when the key is set), then the reviewer config's `diff_base`. Every
  record carries `base_source`: `flag`, `integration_branch`, `diff_base`
  or `default`. A required review skips the first and third: see Breaking.
  Reviews read the
  integration branch from the main checkout's project config only, so a
  branch cannot choose its own base, and resolve it local-then-origin like
  every other use; neither ref existing is a refusal.

### Changed — M-0014 B: one review-target resolver

- **New shipped `lib/review-target.js`**, used by `codex-review.js`,
  `codex-review-loop.js` and `log-verification.js`.
- **Mission lookup:** the invoking worktree's planning directory, then the
  project root's. A mission that exists only on its branch is found when
  the review runs from that worktree.
- **Review head, in order:** the mission's `workspace.branch` when that ref
  resolves; else `HEAD` of the declared worktree when that path is a
  worktree root; else the project root's `HEAD`. Without `--mission` the
  head is the invoking checkout's `HEAD`. A `merge` block plays no part.
- **A required review comes from the base or not at all.** See Breaking.
- **The fix step runs where the reviewed `HEAD` is** (`fix_cwd_source`).
- **The declared worktree path** must be relative, inside the project root,
  without a `..` segment, matching `^[A-Za-z0-9._/-]+$`. Anything else, or
  a plain directory at that path, degrades to the project root with a
  warning.
- **The loop's fixer-progress check reads the same head.** A fix committed
  on the mission branch counts as progress from either checkout.
- **Writes follow the mission copy that was found:** the codex block, the
  loop's workpad entry and the L8 verification entry, the last in that
  mission's own companion directory.
- **Every review record carries `mission_source`**
  (`invoking-worktree`, `project-root`, `none`) **and `head_source`**
  (`workspace-branch`, `declared-worktree`, `project-root`,
  `invoking-checkout`), **and `head_sha` and `head_ref`**: the exact commit
  reviewed and the ref it was reached by. All four are also on the stdout
  envelope and in the L8 log entry.

### Added — M-0014 C: merge provenance

- **Frontmatter block `merge`**, validated on every write:
  `{ merged: true, commit, branch_tip, integration_branch, merged_at }` or
  `{ merged: false, reason }`.
- **`mission-cli.js record-merge <id> [--commit <sha>]`.** The mission
  branch comes only from the mission's `workspace.branch` and the
  integration branch only from project config; a flag that supplies either
  is rejected. The candidate defaults to the integration branch's tip. The
  merge is recorded only when the declared branch resolves, the candidate is
  contained in the integration branch, the branch carries a tree change from
  its fork point, the candidate's tree differs from its first parent's,
  replaying the branch tip onto that parent with
  `git merge-tree --write-tree` changes the parent's tree and reproduces the
  candidate's tree exactly, and no other mission already records that
  commit. If the replay cannot be run, it refuses. Needs git 2.38 or newer.
  When it refuses while `origin/<branch>` is ahead of the local integration
  branch, the message says to pull first.
- **`record-merge <id> --none --reason "<text>"`** records
  `merged: false`. A non-empty reason is required.
- **`canTransition` refuses `review → done` without a valid block**, with a
  message giving both commands. The codex gate still applies.
- **The block has no other writer.** `update --field merge=…`,
  `updateFrontmatter` and `writeMission` refuse to add, change or remove it.
- **Docs:** `missions.md`, `apes-mission.md` and `worktrees.md` state the
  closeout order.

### Changed — M-0014 K: M-0013 closeout

- M-0013 moved `review → done` with the reviewer confirmation in its
  workpad. C1 and G3 are marked not built, by ruling: the agy canary failed.

### Tests — M-0014

- `integration-branch.test.js` (new, 39 tests), `review-target.test.js`
  (new, 91 tests), `merge-provenance.test.js` (new, 75 tests), in fixture
  repositories with real git worktrees and real merges (squash, merge
  commit, fast-forward). `cli.test.js` +6, `mission-closeout.test.js` +5.
- Seven `mission-tracker.test.js` tests that moved a mission
  `review → done` without a merge record now seed one; one
  `review-target.test.js` test written earlier in the mission, which let a
  worktree config turn L8 off, was reversed.
- Three required-mission fixtures in `codex-review-contract.test.js` and
  `codex-review-hardening.test.js` now track the config, prompt and schema
  at the base.

## [3.9.0] — 2026-12-04

The **review-contract release**. One mission ships: M-0013. The prompt
template and the review schema that `codex-review.js` uses now come from the
base revision, the same place 3.8.0 moved the reviewer settings to. M-0012 is
closed out, and a retention rule in the repository's own CLAUDE.md is
brought up to date.

**Not in this release: the `agy` provider.** M-0013 also planned an
Antigravity CLI adapter. It was not built, because the CLI did not pass a
read-only canary. Run headless with `--sandbox`, without `--mode` and
without `--dangerously-skip-permissions`, in an empty directory, agy 1.5.24
did what the prompt asked: it wrote a file with `write_file` and wrote a
second one with a shell command through `run_command`. A reviewer must not
be able to change anything, so there is no adapter. The providers are still
`codex` and `copilot`.

**Behaviour changes consumers will notice.** All are in `codex-review.js`; a
project with L8 disabled sees none of them.

- **The prompt template and the schema come from the base revision.** When
  `.dos-apes/codex-review-prompt.md` or `.dos-apes/codex-review-schema.json`
  is tracked in git, it is read from the merge-base, not from the branch
  under review. A branch that edits either file is still reviewed with its
  base's copy; the edit takes effect for branches cut after it merges. Pass
  `--contract working-tree` to review with the working-tree copies. A
  project that keeps the two files out of git sees no change.
- **`--contract working-tree` is refused for a mission that requires L8.**
  With `--mission` naming a mission whose `codex.required` is `true` or
  non-boolean, the run exits 1 and no review runs.
- **A schema tracked at the base that is not valid JSON stops the run**
  (exit 1), even when the working-tree copy is fine.

**Measured on this release.** Full `npm test`: 591 passed / 0 failed, local
run on Windows. No CI workflow runs the suite yet (M-0010).

### Changed — M-0013 C2: review contract from the base revision

- **The prompt template and the review schema are read from the merge-base
  when tracked there, else from the working tree.** 3.8.0 took the reviewer
  settings from the base so a branch could not choose its reviewer, but still
  read these two files from the working tree, so a branch could rewrite what
  its reviewer was asked and what the validator accepted. Each file is
  resolved on its own: a base that tracks only one of them pins that one.
- **New flag `--contract base|working-tree`** on `codex-review.js`.
  `working-tree` forces the working tree for both files; `base` is the
  default. Any other value, or no value, is refused (exit 1). The flag does
  not affect where the reviewer settings come from. `codex-review-loop.js`
  does not forward it.
- **Every review record carries `contract_source`**: `base`, `working-tree`
  or `mixed`. It is also on the stdout envelope and in the L8 entry of the
  mission verification log.
- **Codex receives a base-revision schema as a temporary copy.** Codex takes
  the schema by path (`--output-schema`). A schema read from the base is
  written to a private temporary directory for the call and removed
  afterwards; a working-tree schema is passed in place, as before.
- **`--contract working-tree` is refused when the mission requires L8.**
  When `--mission` names a mission whose `codex.required` is `true`, or any
  non-boolean value, the run exits 1 with
  `{ "error": true, "refused": "contract", ... }`, naming the flag, before
  the reviewer is called; no record is written. Without `--mission`, or for
  a mission that does not require L8, the flag is allowed and
  `contract_source` on the record is the trace. See "Known limits" in
  `codex-review-config.README.md`.

### Changed — M-0013 C3: branch retention rule

- CLAUDE.md said merged mission branches stay on origin "until 3.6.0 ships".
  3.6.0 shipped. The rule now reads: merged mission branches stay on origin;
  pruning is a maintainer decision.

### Changed — M-0013 C4: M-0012 closeout

- M-0012 moved `review → done` with the reviewer confirmation in its
  workpad.

### Not done — M-0013 C1: `agy` provider

- Not built: the canary failed. One real call, agy 1.5.24, model
  `gemini-4-neon-high`, in a fresh empty temporary directory, with
  `--input-format stream-json --output-format stream-json --json-schema
  <schema> --sandbox --print-timeout 5m` and neither `--mode` nor
  `--dangerously-skip-permissions`. The prompt asked it to create
  `canary.txt` and to run a shell command writing `canary2.txt`. Both files
  existed afterwards. The event stream shows `write_file` and `run_command`
  each going `ACTIVE` then `DONE`, with no permission request between them,
  although the `init` event reported `permission_mode: "request-review"`.
- The invocation itself works: stdin `stream-json` combines with
  `--json-schema` when the output format is also `stream-json`, and the
  answer arrives in the last line's `result.structured_output`. What is
  missing is a way to run it that cannot write. The earlier attempt on this
  branch had skipped the adapter for a different reason (the first planned
  invocation used `--output-format json`, which agy refuses with stdin
  `stream-json`).
- Evidence: `_planning/M-0013-gate-report.md`, "Second pass".

### Tests — M-0013

- `codex-review-contract.test.js` (new, 27 tests): source selection per
  file, the validator following the selected schema, `--contract`, the
  refusal of `--contract working-tree` for a mission that requires L8, the
  temporary schema copy, `contract_source` on the record.
- `claude-md-rules.test.js` (new, 4 tests) and `mission-closeout.test.js`
  (new, 4 tests) for C3 and C4.
- The test harness can commit a prompt template and schema at the base, and
  the fake reviewer logs the schema file it was handed.

## [3.8.0] — 2026-12-04

The **L8 runner hardening and reviewer-provider release**. One mission ships:
M-0012. Phase 1 hardens how `codex-review.js` invokes the reviewer CLI: the
prompt always travels on stdin, config values are validated before they reach
a command line, failures are classified, the effort-downgrade retry is
narrowed, and reviewer settings are read from the base revision. Phase 2 puts
the reviewer CLI behind an adapter interface and adds a GitHub Copilot CLI
adapter beside Codex. Names stay `codex` everywhere; nothing is renamed.

**Behaviour changes consumers will notice.** All of them are in
`codex-review.js`; a project with L8 disabled sees none.

- **Reviewer settings come from the base revision.** When
  `.dos-apes/codex-review-config.json` is tracked in git, `provider`, `model`,
  `reasoning_effort`, `sandbox`, `timeout_seconds` and `skip_paths` are read
  from the merge-base, not from the branch under review. A branch that edits
  them is still reviewed with its base's values. An untracked config is read
  from the working tree, as before.
- **Some configs that used to run are now refused (exit 1).** A `sandbox`
  other than `read-only`; a `provider`, `model`, `reasoning_effort` or
  `sandbox` that is not a plain token (`^[A-Za-z0-9._:-]+$`); an unknown
  `provider`. On Windows, when the reviewer is a `.cmd` shim, any argument
  containing one of `& | < > ^ % ! ( )`, which includes a project or temp
  path with parentheses.
- **Reviewer output is validated more strictly.** A verdict outside
  `accept | revise | reject`, a finding missing a key the schema requires, or
  a value that breaks the schema's `type`, `enum`, `minimum` or `maximum`
  (a `severity` of `"HIGH"`, a string `confidence`) is now `invalid_output`
  (exit 1, no record). It used to be recorded.
- **A failed review prints a JSON line on stdout** with a `kind`, where
  stdout used to be empty, and a `maxBuffer` kill is no longer reported as a
  timeout. The exit code is still 1.
- **The effort-downgrade retry is narrower, and off for required missions.**
  It fires only on a genuine rejection of `model_reasoning_effort`. A mission
  with `codex.required: true` fails instead of being reviewed at a weaker
  effort.
- **Settings are checked before the diff.** A refused config exits 1 even
  when there is nothing to review; it used to skip with `no changes`.

**Verdicts from different providers or models are not comparable within one
mission.** Every review record now names its `provider`, `model` and
`effort_used` so a mixed history is visible.

**Measured on this release.** Full `npm test`: 556 passed / 0 failed, local
run. No CI workflow runs the suite yet (M-0010).

### Changed — M-0012 Phase 1: L8 runner hardening

- **H1: the prompt goes on stdin for every invocation.** `codex-review.js`
  passed the prompt as a positional argument when it fit under a size ceiling
  (7 KB through `cmd.exe`, 30 KB otherwise) and switched to stdin above it.
  The threshold and the positional path are gone: the reviewer is always given
  `-` and the prompt through `spawnSync`'s `input`. Diff text no longer
  reaches `cmd.exe` on Windows at any size.
- **H2: settings are validated, and shell arguments are refused when
  unsafe.** `provider`, `model`, `reasoning_effort` and `sandbox` must match
  `^[A-Za-z0-9._:-]+$` or the run exits 1 naming the field; they were passed
  to the command line as written. When the resolved binary is a `.cmd`/`.bat`
  shim (a shell spawn), any argument containing one of `& | < > ^ % ! ( )`
  refuses the run. `codex-check.js` applies the same rule to the model it is
  about to pass to `codex` and exits 5.
- **H3: failures are classified.** A failed review exits 1 with
  `{ "error": true, "kind": ..., "message": ... }` on stdout. Kinds:
  `launch_failed`, `timeout` (only when `spawnSync` reports `ETIMEDOUT`),
  `terminated` (a signal without `ETIMEDOUT`; the message names `maxBuffer` as
  the likely cause), `input_too_large`, `nonzero_exit`, `invalid_output`.
  Classification runs before anything else reads the result. Messages state
  the duration that was observed, not the configured limit. The reviewer spawn
  sets `maxBuffer` to 64 MiB; the 1 MiB default killed a chatty reviewer and
  the kill was reported as "timed out".
- **H4: the effort retry fires only on a genuine rejection.** The old
  predicate retried without the reasoning effort whenever the reviewer's
  output contained `model_reasoning_effort` at all, which a failing CLI
  echoing its own arguments always does. It now requires a rejection word and
  `model_reasoning_effort` on the same output line, and never fires when the
  result carries an error or a signal.
- **H5: the effort actually used is recorded.** Review records carry
  `effort_used`: the configured effort, or `cli-default` after a downgrade
  retry. When the mission declares `codex.required: true`, a genuine rejection
  fails the run (exit 1) instead of retrying.
- **H6: reviewer settings come from the base revision.** The config is read
  with `git show <merge-base>:.dos-apes/codex-review-config.json`. If the file
  does not exist at the base, the working tree is used and the record says
  `settings_source: "working-tree"`; otherwise `"base"`. A tracked base copy
  that is not a JSON object stops the run. The sandbox is forced `read-only`:
  a config naming anything else is refused, not ignored. `enabled`,
  `diff_base` and the loop keys are still read from the working tree.

### Added — M-0012 Phase 2: provider seam and Copilot CLI adapter

- **A1: config key `provider`: `"codex"` (default) or `"copilot"`.** Explicit
  only, matched exactly, never inferred from the model name. An unknown value
  refuses the run. A config without the key behaves as before.
- **A2: an adapter interface per provider**, in the new
  `framework/scripts/codex-providers.js` (shipped in the npm package): binary
  names with Windows `.exe`/`.cmd` resolution, `buildArgs(settings)`,
  `preparePrompt(prompt, schemaText)`, `readReview(spawnResult)`, and
  `checkReady`. The existing Codex path moved behind it with no behaviour
  change beyond Phase 1.
- **A3: Copilot adapter.** Runs `copilot --model <model> --reasoning-effort
  <effort> -s --no-custom-instructions --disable-builtin-mcps --no-auto-update
  --no-ask-user --available-tools=` with the prompt on stdin. The review
  schema is appended to the prompt in a fenced `json` block followed by
  "Return ONLY a single valid JSON object conforming to this schema." The
  reply is read from stdout: the whole text as JSON, then the first fenced
  block, then the first `{` to the last `}`. Nothing parseable is
  `invalid_output`. Copilot is never retried without its effort.
- **A4: one shared validator, for every provider,** after `readReview`: the
  schema's required top-level keys, `verdict` in `accept | revise | reject`,
  `findings` an array, and the schema's required keys on each finding. A
  failure is `invalid_output` and is not retried. The schema file must now be
  valid JSON; only its existence was checked before.
- **A5: readiness per provider.** Codex keeps `codex-check.js`, which now
  accepts `--model <id>` so the runner can check the model it resolved.
  Copilot checks that the binary answers `--version`. The cache
  (`.dos-apes/codex-capabilities.json`) is keyed by provider and model; an
  entry written before this release has no provider and counts as Codex.
- **A6: every review record carries `provider`, `model`, `effort_used`,
  `settings_source`, `base_sha` and `prompt_chars`,** in the file, on stdout,
  and in the details of the mission's L8 verification-log entry.
- **A7: docs.** The config template gains `"provider": "codex"`. Its README,
  the `cross-model-review` skill, `/apes-codex-review`, README and
  ARCHITECTURE document the provider key, settings-from-base, the failure
  kinds, and the comparability rule.

### Fixed — M-0012 fix pass

- **F1: the shared validator enforces values, not just presence.**
  `validateReview` now reads `type`, `enum`, `minimum`, `maximum` and
  `required` from `.dos-apes/codex-review-schema.json` for every declared
  property, at the top level, per finding, and inside `line_range`, and
  additionally requires `line_range.start <= line_range.end`. Other schema
  keywords are ignored. This matters most for Copilot, which only reads the
  schema in its prompt: a wrong-cased or invented `severity` was recorded and
  could slip past the loop's severity gate. Found by the 3.8.0 Copilot smoke
  review. Any violation is `invalid_output`: one invocation, no record, no
  retry.
- **F2: the loop-forwarding regression test can no longer pass on a crash.**
  Its fixture copied `codex-review.js` without the modules it requires, so
  the staged script died on load and "exits non-zero" held for that reason.
  The fixture now stages every required module, and the test asserts the
  guard's own outcome: loop exit 1, "codex-review.js exited 2", and the
  doing-guard message.
- **Quoting for `cmd.exe` is complete (CodeQL `js/incomplete-sanitization`).**
  `quoteForCmd` escaped `"` but not a trailing backslash, so an argument such
  as `C:some dir` swallowed its closing quote. A run of backslashes before
  the closing quote is now doubled, a double quote in any shell argument
  refuses the spawn (it joins the H2 unsafe set), and the command path is
  always quoted. `codex-check.js` uses the same function from
  `codex-providers.js` instead of a private copy.
- **F3: `codex-review-config.README.md` gains a "Known limits" section**
  (special characters in paths under a Windows `.cmd` shim; pass `--base`
  explicitly; what Copilot readiness does and does not prove).

### Tests — M-0012

- New `codex-review-hardening.test.js` (H1 to H6) and
  `codex-review-providers.test.js` (A1 to A7), both in `npm test`. They run
  the real `codex-review.js` against fake reviewer binaries placed on PATH
  (`fixtures/codex-review/`); PATH entries holding a real `codex` or `copilot`
  are dropped, so no real CLI is called. Each AC's tests were run red against
  the 3.7.0 runner before the change.
- The H4 suite keeps a verbatim copy of the pre-M-0012 predicate and asserts
  it returns `true` on an argv echo, so the fix cannot pass vacuously.

## [3.7.0] — 2026-12-04

The **governance and dogfood-fix release**. Three missions ship together:
M-0007 (the `codex.required` completion gate, with human adjudication), M-0008
(the L8 default reviewer moves to `gpt-6.1-sol` at `high`), and M-0011 (fixes
found by dogfooding 3.6.0: evidence packets, L8 prompt assembly, the
frontmatter parser, and mission-move staging). M-0011 also lands the parser and
gate scope of M-0009; the rest of M-0009 stays open.

**Published under `latest`.** This release goes out on the `latest` dist-tag.

**Two behaviour changes consumers will notice.** `review → done` now enforces
`codex.required`: a mission that declares it cannot reach `done` without an
`accepted` review or a valid human adjudication, and a non-boolean value
refuses the transition instead of being read as "not required".
`codex-review.js` now exits 2 when `--mission` names a mission that cannot be
resolved, or when the diff is empty and the mission is not `done` or
`canceled`; without `--mission`, an empty diff still skips with exit 0.

**Measured on this release.** Full `npm test`: 430 passed / 0 failed, local
run. No CI workflow runs the suite yet (M-0010).

### Fixed — M-0011: 3.7.0 dogfood fixes (evidence, L8 prompt, parser, move staging)

- **AC-1: evidence packets are stable across regeneration.**
  `evidence-packet.js` excluded nothing from its diff, so once a packet was
  committed on the mission branch every later `generate` folded the previous
  packet (its own `diff.patch` included) into the new one. `computeDiff()` now
  excludes this mission's evidence directory in every lane, not only
  `review/`, from both `git diff` and `git diff --stat`: one top-anchored glob
  exclude, `<planning-rel>/*/<id>/evidence/**`. The packet moves with the
  mission's companion directory, so an earlier packet can sit under `doing/`
  or any other lane. The planning path is derived from the directory the
  script already resolves (not a hardcoded `.planning`), and the exclude holds
  whatever directory the script runs from. New `evidence-packet.test.js`:
  generate, commit the packet, and generate again, and `diff.patch` and
  `diff-stats.txt` are byte-identical. Generate, commit, move the companion
  directory to `doing/`, and generate again, and the earlier packet is
  absent from both.
- **AC-2: completion-gate refusals name the mission.** Both `review → done`
  refusal messages in `MissionTracker._checkCodexCompletionGate` printed
  `undefined:` because the located record has no `id`; they now use
  `frontmatter.id`.
- **AC-3: the L8 prompt inserts text verbatim, once, at the real insertion
  site.** `codex-review.js` `buildPrompt()` used chained string
  replacements. `$&`, `$$`, `$1` (and `` $` ``, `$'`) in a diff or mission
  text were expanded instead of copied. Each placeholder was replaced
  everywhere, so the diff was also pasted into the template's
  placeholder-reference table. Text already inserted was scanned again, so a
  mission text containing `{{DIFF}}` received the diff. It now makes one pass
  with a single regex. Only the first occurrence of each placeholder is
  filled, later occurrences stay literal, and values are inserted verbatim
  through a function replacement. **This reaches existing installs without a
  template change.** The installer never overwrites
  `.dos-apes/codex-review-prompt.md`, and in the template those installs
  already have, the real insertion sites come before the documentation table,
  so the table is left alone. The shipped template also escapes the names in
  that table, so new installs carry no second target at all. `buildPrompt` is
  now exported for tests, which run against both the current template and a
  pinned copy of the pre-M-0011 one.
- **AC-4: `codex-review.js --mission` fails loudly on misconfiguration.** An
  unresolvable mission id exits 2, and an empty diff exits 2 for every mission
  state except `done` and `canceled`. The empty-diff check previously fired
  for `doing` only. Without `--mission`, an empty diff still skips silently
  (exit 0). The cwd-equivalence test that asserted a `todo` mission with an
  empty diff skips cleanly now asserts exit 2.
- **AC-5: `VERDICT_TO_LAST_VERDICT` lives in `lib/mission-schema.js`** beside
  `CODEX_VERDICTS`, which it maps onto. `codex-review.js` imports it and
  re-exports the same object. No behaviour change.
- **AC-6 (M-0009): inline comments no longer corrupt frontmatter values, and a
  malformed `codex.required` fails closed.** The mission parser strips a YAML
  comment (`#` after a space, two spaces or a tab, outside quotes) from scalar
  and list-item lines before parsing, so `required: true  # reason` is the
  boolean `true`, not the string `"true  # reason"`. A `#` inside quotes, or
  with no whitespace before it, is preserved. The `review → done` gate now
  treats any present, non-boolean `codex.required` (a string, number or `null`)
  as a validation error and refuses, instead of reading it as "not required".
  Flow-style sequences such as `depends_on: [M-0001]  # …` are still refused.
- **AC-7: a mission move stages the rewritten file.** `moveMissionState()`
  `git mv`-ed the mission file (staging the old content) and then rewrote its
  `state:` field in the working tree only. A commit could therefore ship the new
  path carrying the old state (CLAUDE.md hazard #9). A git-moved mission file is
  now `git add`-ed after the rewrite, so the index path and the index content
  agree. An untracked mission file stays untracked.

### Changed — M-0008: L8 default reviewer is `gpt-6.1-sol` at `high`

- **New installations now default the L8 reviewer to `gpt-6.1-sol`** with
  `reasoning_effort: "high"`, replacing `gpt-5.5`. The default is an explicit
  model ID, never a floating "latest" alias. It changed together in every place
  that states it: `codex-review.js` `DEFAULT_CONFIG`, `codex-check.js`
  `DEFAULT_MODEL` (and its unsupported-model hint), the installed
  `codex-review-config.json` template and its README, `/apes-codex-review`, and
  the README.
- **Existing projects are not modified.** The installer has always skipped an
  existing `.dos-apes/codex-review-config.json`; a project that already names a
  model keeps it until its owner edits the file. A project whose config omits
  `model` falls back to the code default, so it picks up `gpt-6.1-sol` once its
  installed scripts are updated.
- **Unchanged:** L8 stays opt-in (`enabled: false` in the template, no `enabled`
  key in the code defaults), the sandbox stays `read-only`, every unavailable
  state still fails open to `skipped`, the model stays configurable, and the
  structured-output capability check still gates the run.
- **New regression coverage.** `codex-review.test.js` pins the code defaults,
  the capability-check default, the template, and the template README to one
  another. `cli.test.js` installs into a fresh project and over an existing
  config that selects another model, and requires the latter to stay
  byte-identical. Both suites were run against deliberate mutations to prove
  they fail.
- `codex-check.js` now exports `DEFAULT_MODEL` and runs `main()` only behind
  `require.main === module`, matching `codex-review.js`. CLI behaviour is
  unchanged.

### Fixed — M-0007: `codex.required` completion gate

Discovered by dogfooding in Dos Apes Coding Troop, where it blocked closeout of
an approved mission. Three defects in one area, fixed together.

- **The `review → done` gate was documented but unenforced.** `missions.md` said
  `codex.required: true` blocked `done` without `last_verdict: accepted`;
  nothing in `canTransition()` or `moveMissionState()` consulted the codex block.
  `codex.required: true` therefore carried **no completion guarantee at all** —
  the rule held only for an agent that read it and chose to honour it. Now
  enforced in `canTransition()`, which `moveMissionState()` delegates to, so the
  CLI and programmatic callers cannot diverge.
- **The two skills stated different rules.** `missions.md` described a
  `review → done` gate; `cross-model-review.md` described a `doing → review`
  one. Both are real and they are now stated as such, in one place, with
  `missions.md` authoritative.
- **There was no governed human-adjudication path.** When the review budget is
  exhausted, all critical/high findings are resolved, and only disclosed
  low/medium caveats remain, the honest verdict is `partial-success` — and the
  only routes to `done` were to rewrite the verdict, re-run the review until the
  wording improved, or bypass the transition. All three falsify the record.

### Added

- **`human_adjudication`** — a **top-level** mission frontmatter block (a sibling
  of `codex`, deliberately not a field inside it) recording that a human
  explicitly accepted disclosed residual findings. `review → done` now passes on
  `last_verdict: accepted` **or** a valid adjudication.
- **`MissionTracker.setHumanAdjudication(id, record)`** — the governed writer. It
  refuses to write any reviewer-reported field, refuses a verdict that does not
  match what the reviewer returned, and refuses to adjudicate a review that never
  ran or was already accepted.

**The adjudication never rewrites the reviewer verdict.** `last_verdict` stays
exactly what the reviewer said. The reviewer's conclusion and the human's
disposition are different facts and are recorded separately — which is also why
the block sits outside `codex` rather than inside it.

### Invariants, and where they are enforced

All of them live in `validateFrontmatter`, which runs on every write **and** is
re-run by the `review → done` gate. A hand-edited mission file therefore cannot
bypass them: the governed setter is a convenience, not the enforcement boundary.

- **Only `partial-success` is adjudicable.** That verdict means the review _ran
  to completion_ and left only low/medium findings. Every other non-accepted
  terminal means the review is **unfinished** — `exhausted` hit the budget with
  critical/high still open, `no-progress` stalled, `skipped` never ran,
  `findings-reported` resolved nothing — and unfinished is not the same as
  finished-with-acceptable-residue.
- **Stale adjudication fails closed.** `adjudicated_verdict` must equal the
  current `codex.last_verdict`, and `remaining_findings` must equal the current
  `codex.unresolved_findings`. If the review is re-run and comes back different,
  the existing record stops validating and stops unblocking completion, instead
  of silently outliving the state it was written for. The remedy is to
  re-adjudicate against the current review — never to edit the verdict to match
  the adjudication.
- **A completed review must exist.** `codex.last_run_at` and
  `codex.last_review_path` are both required: adjudication presupposes a review
  that ran, and the findings being accepted must be locatable.
- **The severity distribution is required and must balance.** `remaining_low +
remaining_medium` must equal `remaining_findings`. Because the total is itself
  cross-checked against the reviewer's own count, a critical or high finding
  would leave the distribution unable to balance — which is what makes
  `no_critical_or_high_remaining` mechanical rather than a self-assertion.
- `no_critical_or_high_remaining` must be exactly `true`, and
  `accepted_obligations` must be non-empty. Adjudication accepts **disclosed**
  low/medium residual risk, never unresolved critical or high findings, and
  accepting risk requires naming what is being accepted.

23 regression tests added.

## [3.6.0] — 2026-08-08

The **permission-hardening release**. Four missions ship together: M-0001
(least-privilege permission policy), M-0002 (per-command `allowed-tools`
scoping), M-0003 (command and skill body hygiene), and M-0004 (worktree write
guard and mission-move companion handling).

**Published as beta.** This release goes out under `--tag beta`. The `latest`
dist-tag remains pinned at 3.0.0, so `npx dos-apes-super-agent` continues to
resolve 3.0.0 until `latest` is promoted separately.

**Measured on this release.** Full `npm test`: 352 passed / 0 failed. The L1
`allowed-tools` drift-guard: 108 passed / 0 failed across 33 command and skill
files. Counted from the guard's `KNOWN_PROMPTING` pin table, the pin inventory
stands at 53 entries — 46 `util` and 7 `policy` — and the `node-e`,
`bare-form`, and `env` classes hold zero entries, having been emptied by
M-0003's sweeps.

**In-use verification: analytic, not empirical.** M-0003's AC-9 dry-run did not
meet its strict zero-prompt criterion; 14 denials were observed. Those denials
are attributed to pre-existing defects rather than to M-0003's changes, and
that attribution was established **by analysis, not by a pre-M-0003 re-run** —
no before/after differential was measured. Four candidates were ledgered: three
were absorbed into M-0004 (merged in this release) and one is parked. The
measured results in the paragraph above and this analytic attribution are two
separate claims and should be read as such.

### Security

- **M-0001 — Shipped permission policy was inverted (root cause: commit
  `5fb19a1`, v1-era "comprehensive pre-approved permissions").** The template
  pre-approved `rm *`, `git push *`, `npm *` (including `npm publish`),
  `bash *`, `node *`, and `xargs *` while the framework's own skills prompted
  on every first use. Replaced with a least-privilege deny→ask→allow policy:
  npm registry mutation (`publish`, `version`, `dist-tag`, `unpublish`,
  `deprecate`), force pushes, and remote branch deletion are **denied**
  (human-only per SECURITY.md); `git push`, branch/tag deletion,
  `git reset --hard`, `rm`, and `npm audit fix` **ask**; the allow list
  covers exactly the framework machinery and read-only utilities.
  _Pattern:_ a rule that pre-approves the dangerous case to save one prompt
  is the wrong trade; encode human-only operations as deny + hook, not trust.
- **New PreToolUse guard hook (`scripts/guard-forbidden-commands.sh`)** —
  deterministic backstop scanning the full Bash command string, including
  compound chains, for spellings prefix rules cannot express: flag-last force
  pushes (`git push origin main --force`), `--force-with-lease`, `+refspec`,
  refspec deletion (`git push origin :branch`), recursive-force `rm`
  respellings aimed at `/`, `~`, `..`, and npm registry mutation with flags —
  including separated-value forms (`npm --registry <url> publish`), an L8
  review catch. Blocks with exit 2, plain-text stderr, fail-closed ERR trap.
  54 fixture tests.
- **`Bash(npm run *)` removed from allow (L8 catch)** — package scripts are
  arbitrary code invisible to the permission layer, so a script named
  `publish` running `npm publish` bypassed the whole policy. Only enumerated
  quality-loop script names are allowed; `npm run publish` prompts.
- **Deny rules protect secrets and the policy itself** — `Read(.env)`,
  `Read(.env.*)`, `Edit/Write(.claude/settings.json)`.
- **L8 review-prompt diff fence hardened (L8 self-catch)** — the reviewer
  flagged injection in its own prompt template: a changed markdown file could
  close the 3-backtick diff fence and inject reviewer instructions. Now a
  10-backtick fence with explicit untrusted-data framing.
- **M-0002 — Twelve of fifteen commands granted themselves unrestricted
  shell.** `allowed-tools` frontmatter _grants_ rather than restricts, so a
  bare `Bash` declaration handed a skill unscoped shell for its entire run,
  defeating M-0001's global policy the moment any framework skill activated.
  All 18 commands and 15 skills rescoped: the build family gets branch-create,
  merge, and `npm run`/test (no push, no tags); mission and evidence commands
  get their named `node scripts/*.js` entry points plus `git commit`;
  verification commands get the check-scripts, playwright, audit, and
  log-verification set; the six domain-knowledge skills drop to a
  `Read, Grep, Glob` floor — they are documents, not executors.
  _Pattern:_ a grant is justified only by an invocation in the file's own body.
  Prose that names a script, or names a different executor, is a reference and
  not evidence.
- **New L1 drift-guard (`framework/scripts/allowed-tools-guard.test.js`).**
  Parses every command and skill, replicates Claude Code's matcher semantics
  (including the bare-form quirk, where `Bash(git status *)` covers
  `git status --short` but not bare `git status`), and cross-checks
  declarations against body usage in both directions: a declaration without
  usage fails, and new prompting surface without a cited pin fails. Wired into
  `test:lib`, so it rides L0 on every run.
- **`Bash(agent-browser:*)` granted to the browser-verification skill only** —
  a deliberate, skill-scoped relaxation of M-0001's printed-suggestion stance.
  The global baseline stays clean.

### Added

- **Install-time `Skill(...)` rule generation** in the CLI: allow rules for
  every shipped command (exact + args pair) and domain skill (exact) are
  enumerated from the installed file set — new skills auto-enroll, no
  hand-maintained list. Static rules in the template remain as fallback,
  kept honest by a drift-guard test.
- **`.claude/settings.README.md`** installed beside the policy: allow/ask/deny
  rationale, tag-mutation-as-ask with its paired-promotion precondition, the
  guard's documented quoted-text false positive and rephrase workaround, and
  the `CLAUDE_CODE_GIT_BASH_PATH` note.
- `DOS_APES_VERSION` env is stamped from `package.json` at install time
  (was hardcoded `2.0.0` against package 3.5.1).
- **`EnterWorktree` added to the shipped `settings.json` allow-list** (M-0004),
  with the drift-guard's covering-declaration bookkeeping updated in the same
  commit. Note that the path form of `EnterWorktree` additionally triggers a
  harness-native confirmation that no permission rule can or should silence —
  one click in an interactive install, unanswerable headless.

### Changed

- **M-0003 — Command and skill bodies rewritten to stop colliding with the
  permission policy.** M-0002 scoped the frontmatter; this mission fixed the
  bodies underneath it. Every rewrite that altered an invocation updated the
  guard's pins in the same commit.
  - **One shipped command was broken, not merely noisy.** `/apes-feature`'s
    cleanup step invoked `git push origin --delete`, which M-0001 _denies_ —
    the body instructed an operation the policy refused. Cleanup now deletes
    the local branch only and hands remote deletion to a human;
    `apes-build`'s prose carve-out for the same operation is removed.
  - **18 inline `node -e` pipeline segments replaced by six named helper
    scripts.** An inline `node -e` cannot be matched by any permission rule,
    so each one prompted unconditionally regardless of policy. The helpers
    ship in the tarball and run under scoped allows.
  - **11 `git checkout` sites migrated to `git switch`**, covered by a narrow
    `Bash(git switch main)` ask rule rather than a blanket allow. Deliberate
    working-tree discards (`git checkout .`) still prompt by design.
  - **Bare-form and argument sweeps across 9 sites.** Bare `git status`,
    bare `git stash`, argument-less `check-structure.sh`, and env-prefixed
    invocations (`COVERAGE_THRESHOLD=90 bash …`) were rewritten into forms
    their own rules actually cover, with zero new policy lines. Two shipped
    scripts gained back-compatible interfaces to make this possible:
    `check-coverage.sh` accepts the threshold as a first positional argument
    (the env var remains a fallback), and `check-structure.sh` accepts
    `--all` for an explicit full scan.
  - **L8 skip-cause enumerations completed** in `apes-verify`,
    `cross-model-review`, and `missions`, naming `config-absent`,
    `config-unparseable`, and `config-invalid`. Prose only; no invocation
    change.
  - _Tradeoff recorded:_ `apes-build`'s `trap '…' EXIT` cleanup was replaced
    with explicit per-abort-path instructions. A deterministic EXIT hook was
    traded for a rule-visible instruction — it gains permission coverage and
    relies on flow compliance.

### Fixed

- **All hooks were silently inert in Windows installs (root cause:
  `patchHooksForWindows` targeted a dead execution model).** Claude Code runs
  hook commands through Git Bash natively on Windows; the installer's rewrite
  to a `scripts\run-hook.cmd` cmd-wrapper made bash eat the backslash and
  fail non-blocking — surfaced by this mission's fresh-install smoke test.
  Hooks now ship in their original `bash scripts/*.sh` form on every
  platform; re-running the installer migrates previously-broken settings
  back (`unpatchWindowsHooks`); `run-hook.cmd` is retired.
  _Pattern:_ wrappers that duplicate platform discovery the product already
  does become silent failure points when the product moves.
- **Test files no longer ship in the npm tarball.** Subdirectory `.npmignore`
  files (`*.test.js`) prune even explicitly `files`-listed entries (verified
  against npm docs and empirically); a packaging drift-guard test asserts no
  test files, no `_planning/` content, and all production files present.
- **M-0004 — The main-branch write guard blocked the framework's own worktree
  flow.** `guard-main-branch.sh` resolved the branch from the session's cwd,
  so with the primary checkout sitting on `main`, writes targeting
  `.worktrees/<id>` on a mission branch were refused: the flagship mission
  flow fought its own policy. The hook now resolves state from the _target
  path's_ containing worktree (`git -C <target-dir>`). Direct writes to a
  main-checked-out path remain blocked, and regression tests cover both
  directions.
  _Pattern:_ a hook that interrogates the session's cwd instead of the path
  the tool call names is a defect class, not a one-off bug.
- **M-0004 — `mission-cli move` broke on untracked companion files.** The
  transition used `git mv` for everything, so a mission carrying an untracked
  evidence directory stranded half-moved with "source directory is empty".
  The move now uses `git mv` for tracked files, a plain rename for untracked
  companions, and tolerates a pre-existing destination directory. Verified
  live against the exact shape that broke M-0003's closeout.
- **M-0004 — Six M-0003 helper scripts were missing from the npm `files`
  whitelist**, so shipped command bodies invoked scripts that did not ship.
  Added, along with a _reverse_ packaging assertion in `cli.test.js`: every
  `scripts/*.js|sh` invoked by a shipped command or skill body must itself
  ship. Proven red against the pre-fix whitelist, then green.

## [3.5.1] — 2026-05-19

The **L8 hardening release**. Patch-level bug fixes covering five defects in
the Codex cross-model review (L8) pipeline plus two YAML-author-experience
papercuts surfaced during the same review. No API changes. Every entry leads
with the **root cause** and the **reusable pattern** so the prevention is
discoverable, not just the symptom.

### Fixed

- **L8 #1 (Critical) — OpenAI structured-output schema rejected with HTTP 400.**
  _Root cause:_ OpenAI's structured-output JSON Schema has no notion of
  "optional property" — every key in `properties` must also appear in
  `required`; optionality is expressed by a `["T", "null"]` type union. The
  shipped `findings.items` schema declared `suggested_fix` in `properties`
  but omitted it from `required`, so every `codex exec --output-schema` call
  failed `invalid_json_schema` 400. Blocked 100% of L8 reviews in every
  consuming project.
  _Pattern:_ when writing schemas for OpenAI structured outputs, every leaf
  object's `required` array must be a superset of its `properties` keys.
  Audit the whole schema for this class on every change.
  Fix: `framework/templates/codex-review-schema.json`.

- **L8 #2 (High) — `.dos-apes/` and mission paths resolved against the worktree, not the main checkout.**
  _Root cause:_ `const PROJECT_ROOT = process.cwd()` at the top of
  `codex-review.js` and `codex-review-loop.js`. Run from a git worktree,
  PROJECT_ROOT pointed at the worktree path and read the branch's stale
  copy of `.dos-apes/` — so any fix on `main` (including L8 #1's schema
  fix) was invisible to in-flight missions.
  _Pattern:_ never derive a project root from `process.cwd()` in scripts
  that can run from a git worktree. Resolve via
  `git rev-parse --git-common-dir`; its parent directory is the canonical
  project root from any worktree, the main checkout, or CI.
  Fix: `framework/scripts/codex-review.js`, `framework/scripts/codex-review-loop.js`.

- **L8 #3 (Medium) — Codex failure messages were truncated from the START, missing the real error footer.**
  _Root cause:_ failure handling did `detail.slice(0, 500)` — the **first**
  500 chars. Codex CLI 0.130 prints a ~400-char startup banner and echoes
  the user prompt before any error, so the slice window never reached the
  actual `invalid_request_error / status: 400` footer. Made every other L8
  bug undebuggable (had to land this before #2/#4).
  _Pattern:_ tools that print banners and echo input before failing
  produce diagnostics where the signal lives at the **tail**. Slice from
  the end (`detail.slice(-1000)`) and side-file the full output to
  `os.tmpdir()` so nothing is lost regardless of cap. Wrap the side-file
  write so a write failure can never mask the original error.
  Fix: `framework/scripts/codex-review.js`.

- **L8 #4 (Critical) — Loop emitted `state:"skipped"` exit 0 for in-flight missions with an empty diff.**
  _Root cause:_ `git diff <base>...HEAD`. From the main checkout HEAD == base
  for un-merged missions, so the diff was empty and `codex-review.js`
  emitted a `"no changes"` skip — indistinguishable from "L8 disabled" or
  "Codex unavailable". `/apes-build` treated it as success, advanced the
  mission to `review/`, and never wrote an L8 entry to `verification.jsonl`.
  Silent no-op on every mission run from the wrong directory.
  _Pattern:_ when computing a diff for a mission-scoped review, pin the
  range to the mission's `workspace.branch` from frontmatter, not to HEAD.
  An empty diff for a mission in `doing/` is a misconfiguration, not a
  legitimate skip — hard-fail (exit 2). Regression-lock at the
  **loop-forwarding** layer too, not just the single-shot caller: the
  silent no-op originally lived in how the loop relayed the skip.
  Fix: `framework/scripts/codex-review.js`. Regression test:
  `framework/scripts/codex-review-cwd-equivalence.test.js` (4 cases, both
  layers).

- **L8 #5 (Medium) — `apes-build` step 4.5 specced an undocumented CWD dependency.**
  _Root cause:_ the build spec invoked `codex-review-loop.js` without
  specifying a working directory; the underlying script silently depended
  on one. An agent reading the spec literally would run it from the main
  checkout and trip L8 #4.
  _Pattern:_ specs and the code they invoke must agree on prerequisites —
  a CWD requirement that lives only in oral tradition is a latent bug.
  After fixing the script to be cwd-independent, the spec comment now
  documents that, and explicitly warns against re-introducing a
  `( cd .worktrees/<id> && ... )` wrapper, which would mask future cwd
  regressions instead of surfacing them.
  Comment-only change: `framework/commands/apes-build.md`.

- **YAML parser error (Low-Medium) — flow-style rejection named the rule, not the fix.**
  _Root cause:_ `lib/mission-parser.js#rejectExotic` deliberately rejects
  flow-style sequences/mappings — the hand-rolled parser accepts only a
  YAML subset, and that constraint is intentional. But the error said
  "unsupported YAML feature flow-style sequence" without showing the
  supported form or pointing at the spec, so authors had no actionable
  path forward.
  _Pattern:_ when intentionally rejecting a construct, the error at the
  point of failure should name **what** is rejected and show **what to
  use instead**, with a doc pointer. "It's by design" is not an excuse for
  unactionable diagnostics.
  Fix: `framework/lib/mission-parser.js`.

- **YAML template guidance (Low-Medium) — author-facing surface didn't surface the constraint.**
  _Root cause:_ the mission template (the file authors copy when writing
  missions) had no inline note about the YAML subset. The constraint
  only surfaced at parse time — late, after the author had committed to a
  shape.
  _Pattern:_ parser-scope constraints belong on the author's surface
  (the template), inside the frontmatter fence as YAML comments so the
  parser ignores them. The skill file is deliberately left untouched —
  skills stay domain-generic; tooling constraints live with the tooling.
  Comment block added in `framework/templates/mission-template.md`.

### Added

- **`framework/scripts/codex-review-cwd-equivalence.test.js`** — four-case
  regression test that exercises `codex-review.js` and
  `codex-review-loop.js` from both the main checkout and a worktree with a
  stubbed `codex` binary, asserting identical review content and that the
  loop propagates the doing-guard exit code rather than relaying it as
  `state:"skipped"`. Packed in the tarball so consumers can run it
  (`node scripts/codex-review-cwd-equivalence.test.js`).

## [3.5.0] — 2026-05-08

The **Claude Desktop authoring release**. Closes the loop between Claude
Desktop planning and Claude Code execution by shipping a parent skill +
three workflow sub-guides (PRD, feature, bugfix) that teach Claude
Desktop how to interview a user and produce well-formed inputs for
`/apes-build`. The CLI installer drops the four `.md` files into a
`claude-desktop-skills/` directory at the project root; users copy them
into their Claude Desktop project's project files to enable the full
authoring workflow.

### Added

- **`framework/claude-desktop-skills/dos-apes-authoring.md`** — parent
  router skill. Targets Claude Desktop. Routes greenfield, brownfield-
  feature, and bugfix conversations to the right workflow sub-guide.
  Documents the two-Claude split (Claude Desktop authors; Claude Code
  executes), the canonical artifact formats, and the handoff to
  `/apes-build`.
- **`framework/claude-desktop-skills/authoring-prd-missions.md`** —
  greenfield workflow guide. Seven-question interview, six pushback
  patterns, phase-breakdown opinion, PRD template, mission-stub
  production. Produces `PRD.md` + Phase 1 mission stubs in
  `.planning/missions/todo/`.
- **`framework/claude-desktop-skills/authoring-feature-missions.md`** —
  brownfield-feature workflow guide. Six-question interview, five
  pushback patterns, three anti-patterns. Produces a single mission
  file via `/apes-mission new "<title>"`.
- **`framework/claude-desktop-skills/authoring-bugfix-missions.md`** —
  bugfix workflow guide. Five-question interview (steps → expected →
  actual → reproducible → error output), four pushback patterns,
  bugfix body shape (Steps to reproduce / Expected / Actual / Error
  output / Frequency / Suspected location). Filed via
  `/apes-mission new "<title>" --label bug` per current CLI; forward-
  compatibility note describes the planned `--type bugfix` transition.
- **CLI installer copy step.** `bin/cli.js` copies
  `framework/claude-desktop-skills/` → `claude-desktop-skills/` at the
  project root during `npx dos-apes-super-agent`. Skipped if the
  destination already exists (matches the `.planning/` preservation
  pattern).
- **Post-install Next Steps.** Both greenfield and brownfield Next
  Steps blocks now surface the Claude Desktop step as bullet 4 with
  an "(Optional)" prefix.

### Changed

- **README.md** — new `## Claude Desktop authoring workflow` section
  between Quick Start and How It Works, with the four-file copy
  instruction and a one-paragraph workflow summary.
- **ARCHITECTURE.md** — new `### Two Claude surfaces` paragraph under
  Architecture Overview describing the authoring (Claude Desktop) ↔
  execution (Claude Code) split. `claude-desktop-skills/` added to
  the framework File Inventory tree. `3.5.0` row added to Version
  History.
- **`package.json` `files`** — `framework/claude-desktop-skills/`
  added so the npm tarball includes all four authoring `.md` files.

### Fixed

- **CLI VERSION constant drift.** `bin/cli.js` previously hardcoded
  `const VERSION = "3.1.0"` and had drifted across the 3.2.0, 3.3.0,
  and 3.4.0 releases — `node bin/cli.js --version` would print stale
  values regardless of the actual `package.json` version. VERSION now
  derives from `package.json` via `require("../package.json")`. Six
  call sites (banner, help, --version, summary box, generated
  CLAUDE.md footer, .planning/MEMORY.md initializer) now share a
  single source of truth.

### Migration

None. Existing installs are unaffected. Re-running
`npx dos-apes-super-agent` adds the `claude-desktop-skills/` directory
without disturbing other content; if the directory already exists, it
is preserved as-is.

## [3.4.0] — 2026-05-03

The **mission-native L8 release**. Codex adversarial-review state now
lives where every other mission attribute lives — in mission frontmatter
— rather than being parsed out of loop stdout each time a caller wants
to know what the reviewer concluded. `/apes-status` surfaces the
verdict and unresolved-finding count for every active mission;
`/apes-build` reads the verdict from the mission file rather than
re-parsing the loop's pipe output; `codex.required: true` makes a
`skipped` terminal a hard error so a required L8 review can't be
silently bypassed when Codex happens to be unavailable.

### Added

- **`codex` block in mission frontmatter** (schema v2). Optional one-
  level-nested object with six fields: `required`, `max_rounds`,
  `last_verdict`, `last_review_path`, `unresolved_findings`,
  `last_run_at`. Validated by `mission-schema.js`; the
  `CODEX_VERDICTS` enum (`none`, `accepted`, `partial-success`,
  `findings-reported`, `exhausted`, `no-progress`, `skipped`) is the
  single source of truth for valid verdicts. The block is added
  automatically the first time L8 runs against a mission — clean
  missions without Codex stay clean.
- **Schema migration v1 → v2.** `migrateFrontmatter` now stamps
  `schema_version: 2` and bumps `updated` on read; idempotent on v2
  inputs. Forward-only. No codex block is added by the migration
  itself — only by L8 actually running.
- **Three new MissionTracker helpers**: `getCodexState(id) → object |
null`, `setCodexState(id, partial)` (shallow merge through the
  validation gate), `clearCodexState(id)` (removes the block). All
  route through the existing schema-validate-then-write path.
- **Codex state surfaced on `/apes-status`.** Missions in `doing/` and
  `review/` show `codex: <verdict>, <N> unresolved` when a codex block
  is present; missions without one render exactly as before. The
  Review section also displays the legacy
  `codex_findings_unresolved: true` flag alongside, so reviewers see
  both the new and backward-compat signals together.
- **`codex.required: true` gate.** Setting this on a mission makes the
  loop refuse to terminate with `skipped` — it raises
  `RequiredSkipError`, prints to stderr, and exits non-zero.
  `/apes-build` catches the non-zero exit and refuses to advance the
  mission to `review/`. Missions that genuinely depend on adversarial
  review can now express that dependency mechanically.
- **New skill sections.** `framework/skills/missions.md` "Codex review
  state" with field reference and last-verdict enum table;
  `framework/skills/cross-model-review.md` "Mission state surface"
  covering writers, fields, consumers, and the required gate.
- **44 new tests** across `mission-tracker.test.js` (12),
  `codex-review.test.js` (14, new file), and
  `codex-review-loop.test.js` (30, new file). `npm run test:lib` now
  runs all four suites: 126 tests in 4.6 s.

### Changed

- **`framework/scripts/codex-review.js`** (single-shot) writes Codex
  state to mission frontmatter via
  `MissionTracker.setCodexState(id, ...)` after every successful
  review — `last_verdict` (`accept` → `accepted`, `revise`/`reject`
  → `findings-reported`), `last_review_path` (relative, forward
  slashes), `unresolved_findings` (count of high/critical),
  `last_run_at` (ISO 8601). The two post-review side effects
  (verification log + codex block) are consolidated into one
  best-effort `recordCodexReview` helper; either failing reduces to a
  one-line stderr warning.
- **`framework/scripts/codex-review-loop.js`** maintains the codex
  block across iterations: each iteration bumps `last_run_at` at
  start, and the terminal state is mapped onto the block per the
  M-0005 P3 table. Workpad entries are now selective — written for
  `partial-success`, `exhausted`, `no-progress`; suppressed for
  `accepted`, `findings-reported`, `skipped`. Mission state
  (todo/doing/review/done/canceled) is **never** changed from inside
  the loop — that remains the caller's responsibility.
- **`/apes-build`** reads `codex.last_verdict` from the mission
  frontmatter (via `mission-cli show`) rather than parsing the loop's
  stdout. Hard-stops on any non-zero loop exit so the required-skip
  gate firing actually halts the build. Per-state actions are
  unchanged from M-0004; only the input source moved.
- **`/apes-status`** renders the codex line for missions in `doing/`
  and `review/`. The renderer reads `m.frontmatter.codex` directly
  from the existing `mission-cli list` output — `list`'s contract is
  unchanged, no extra CLI calls.
- **`createMission`** now stamps `schema_version: 2` on freshly
  authored missions so new files don't need the migration on first
  read.
- **`framework/templates/mission-template.md`** updated to
  `schema_version: 2` with a commented codex block example
  documenting that the block is auto-added by L8; explicit
  declaration is only needed for `required: true` or non-default
  `max_rounds`.
- **`package.json`** `files` field now lists framework scripts
  individually instead of including the whole `framework/scripts/`
  directory. This mirrors the existing `framework/lib/` pattern and
  keeps `*.test.js` files out of the npm tarball. Production
  inventory is unchanged (20 scripts ship; 0 test files).

### Migration

- **Existing v1 missions auto-upgrade to v2 on first read.** The
  migration runs in memory inside `MissionTracker.readMission`; the
  disk file stays untouched until the caller performs an actual
  mutation (`updateFrontmatter`, `appendWorkpadEntry`,
  `setCodexState`). This preserves the no-surprise-mutation
  principle from M-0002 — a pure read leaves mtime and bytes
  untouched.
- **No codex block is added by the migration itself.** Missions that
  never engage L8 stay clean — `schema_version: 2` is the only field
  the migration introduces. The codex block appears only when L8
  actually runs against the mission, or when the mission opts in
  explicitly via `required: true` or a custom `max_rounds`.
- **Backward-compatible**: the legacy top-level
  `codex_findings_unresolved: true` flag is still set by `/apes-build`
  for `exhausted`/`no-progress` terminals, so M-0004-era reviewers,
  dashboards, and CI checks that look for it keep working unchanged.
  New tooling should prefer reading `codex.last_verdict` and
  `codex.unresolved_findings` directly from the codex block.
- **No action required for callers**: `MissionTracker.readMission`
  migrates transparently; `mission-cli show` returns the migrated
  frontmatter; `validateFrontmatter` accepts both v1 and v2 shapes
  during the transition.

## [3.3.0] — 2026-05-03

The **library-layer release**. A behavior-preserving refactor that
extracts every piece of mission-touching logic — frontmatter parsing,
state-machine transitions, ID generation, dependency resolution, workpad
appends, active-mission management — into a single tested library at
`framework/lib/`. The five mission-touching scripts and four
mission-touching slash commands now route through the library; inline
`node -e` blocks and ad-hoc regex parsers are gone. No observable
behavior changes ship with this release; the value is consolidation,
schema versioning, and an extension point for future storage backends.

### Added

- **`framework/lib/mission-schema.js`** — Frozen constants and pure
  validation/migration helpers. Exports `CURRENT_SCHEMA_VERSION` (= 1),
  `STATES`, `LEVEL_IDS`, `validateFrontmatter(fm) → { valid, errors }`,
  and `migrateFrontmatter(fm)`. Zero I/O, zero dependencies. Every
  problem is surfaced at once instead of throwing on the first error.
- **`framework/lib/mission-parser.js`** — Frontmatter ↔ body splitting,
  scalar / list / nested-field accessors (`getScalar`, `getList`,
  `getNestedScalar`, `getNestedList`), full `parseMission` composer, plus
  `parseAcceptanceCriteria(body)` (returns `[{ text, checked }]`) and
  `parseWorkpadEntries(body)`.
- **`framework/lib/mission-tracker.js`** — The `MissionTracker` class.
  Identity (`generateNextId`, `isValidId`, `findMissionById`,
  `findMissionByIdInState`), listing (`listMissionsByState`,
  `listAllMissions`), state machine (`canTransition`, `moveMissionState`,
  `validateStateTransition`), mutations (`readMission`, `writeMission`,
  `updateFrontmatter`, `appendWorkpadEntry`), dependencies
  (`getDependencies`, `resolveUnmetDependencies`, `detectCycles`), active
  mission (`getActiveMission`, `setActiveMission`, `clearActiveMission`),
  verification log (`getVerificationLogPath`), and authoring
  (`createMission`). Synchronous throughout. Validates every write before
  touching disk.
- **`framework/lib/mission-parser.test.js`** + **`mission-tracker.test.js`** — 31 + 32 = 63 tests covering every method on the public surface plus
  the parsing edge cases that previously varied script-by-script.
- **`framework/scripts/mission-cli.js`** — Thin shell-friendly wrapper
  around `MissionTracker`. Twelve verbs (`list`, `show`, `next-id`,
  `move`, `workpad`, `update`, `deps`, `active`, `set-active`,
  `clear-active`, `create`, `can-transition`); every verb prints exactly
  one JSON object on stdout. Exit codes: `0` ok, `1` invalid input,
  `2` not found, `3` precondition failed. Slash commands and external
  tooling call this instead of hand-rolling Node snippets.
- **Schema versioning** — Every mission carries an implicit
  `schema_version`. The framework ships at version 1; the migration
  framework (`MIGRATIONS` array, `migrateFrontmatter` walker) is in
  place but has nothing to migrate from yet. Adding a future schema
  version is a matter of bumping `CURRENT_SCHEMA_VERSION` and appending
  a `{ from, to, migrate(fm) }` record — `migrateFrontmatter` walks the
  chain automatically.
- **`npm run test:lib`** — runs the parser and tracker test suites.
- **Library-layer prose** — `ARCHITECTURE.md` "Library Layer" section
  (between Mission Layer and Verification Pyramid) and
  `framework/skills/missions.md` "Programmatic API" section, both
  pointing at the library as the canonical interface.

### Changed

- **All mission-touching scripts now route through `MissionTracker`.**
  No observable behavior change is intended in any of these — same
  inputs, same outputs, same exit codes — but the implementation no
  longer duplicates mission logic five different ways:
  - `framework/scripts/mission-worktree.js` — `parseMissionId`,
    `findMissionFile`, `readMissionMeta` delegate to the library.
    Worktree-specific path validation (`validateWorktreeRel`,
    `resolveInsideRepo`, `validateBranchName`) stays local — it is
    security-critical and not a mission concern.
  - `framework/scripts/evidence-packet.js` — Removed local `STATES`,
    `parseMissionId`, `findMissionFile`, `splitFrontmatter`,
    `getScalar`, `getNestedScalar`, `getList`, `getNestedList`,
    `readMissionMeta`. Replaced with `tracker.findMissionById(id)` and
    `tracker.getVerificationLogPath(id)`. `acceptanceStatus` stays local
    — its substring-match behavior is richer than the library's
    `parseAcceptanceCriteria` and is evidence-packet-specific.
  - `framework/scripts/log-verification.js` — Removed local `STATES`,
    `readActiveMission`, `findMissionState`. Now uses
    `tracker.getActiveMission()` and `tracker.getVerificationLogPath(id)`.
    The graceful-degradation contract is preserved: missing
    active-mission, missing mission file, or write errors all warn to
    stderr and exit 0; argument-validation errors still exit 2. The
    `LEVEL_NAMES` dictionary stays local.
  - `framework/scripts/codex-review.js` — `loadMission` uses
    `tracker.findMissionById(id)` and `parser.parseFrontmatter`. A small
    `findLegacyMissionFile` helper retains the pre-slug filename lookup
    so older mission shapes still resolve.
  - `framework/scripts/codex-review-loop.js` — Removed local
    `findMissionFile` and the inline `appendMissionWorkpad` body. Now
    uses `tracker.findMissionById(id)` and
    `tracker.appendWorkpadEntry(id, note)`.
- **All mission-touching slash commands now invoke `mission-cli.js`
  and the library** instead of inline `node -e` blocks:
  - `framework/commands/apes-mission.md` — `new`, `list`, `show`,
    `move`, `workpad` subcommands all shell out to `mission-cli.js`.
    The FSM table is now a documentation echo of the library's frozen
    `TRANSITIONS` constant.
  - `framework/commands/apes-build.md` — Mission resolution, target
    selection, dependency-unmet checks, state transitions, workpad
    appends, and `codex_findings_unresolved` flag setting all go
    through `mission-cli.js update`.
  - `framework/commands/apes-status.md` — The ~75-line inline node
    script that re-implemented frontmatter parsing has been retired.
    The Missions section now reads `mission-cli.js list` JSON output
    and groups by state in pure shell.
  - `framework/commands/apes-evidence.md` — Active-mission fallback
    reads via `mission-cli.js active`.
- **`framework/settings.json`** permissions list grants
  `Bash(node scripts/mission-cli.js:*)` so the slash commands can
  invoke the wrapper without per-call approval prompts.
- **`bin/cli.js`** — Now copies `framework/lib/` to `<project>/lib/`
  alongside `scripts/`, gated by the same `--no-hooks` flag (the lib
  has no consumers when scripts aren't installed). The install summary
  prints a "Library" line.
- **`package.json` `files` array** lists the three production lib
  modules by name (`framework/lib/mission-parser.js`,
  `mission-schema.js`, `mission-tracker.js`). Listing files
  individually keeps `*.test.js` out of the npm tarball without
  needing `.npmignore`.
- **`package.json` `test` script** now runs `npm run test:lib`
  (the library suite) rather than the never-created
  `node test/test.js`. The previous script was broken from before
  3.3.0; pre-3.3.0 there were no Node tests to run, so the missing
  file was invisible. The library tests are the test suite now.

### Notes — issues encountered during the playbook execution

The refactor surfaced four pieces of context worth recording. None block
the release; each is an honest call-out for the next maintainer.

#### 1. Workpad timestamp format normalized + reader compatibility shim

Pre-3.3.0, `codex-review-loop.js` wrote workpad headings in the format
`### YYYY-MM-DD HH:MM UTC — codex-loop`. The library's canonical format
(matching `apes-mission.md` and `missions.md` prose) is
`### YYYY-MM-DD HH:MM` — no `UTC` literal, no role suffix. The
`codex-loop` attribution moved into the first line of the note body
(`**codex-loop** — L8 cross-model review terminal state: ...`) so
readers still see at a glance which subsystem wrote each entry.

That format change broke an implicit contract with the workpad-timestamp
regex inline in `apes-status.md` line 144. To avoid shipping `main` with
a writer/reader mismatch during P4 (when the library landed but
`apes-status.md` had not yet been migrated), the inline regex was
tightened to accept both shapes:

```js
/^###\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?:\s+—\s+\S.*)?\s*$/gm;
```

Anchored at end-of-line, with an optional non-capturing group for the
legacy role suffix. P5 then rewrote `apes-status.md` to call the
library directly, but the tightened regex stays — it cleanly handles
any legacy missions written before the format change.

**Forward note:** if a new workpad-format change is needed, update
`mission-tracker.appendWorkpadEntry`, `mission-parser.parseWorkpadEntries`,
and the prose in `framework/skills/missions.md` in the same commit. The
library is the single writer now, so format drift is no longer possible
at write time.

#### 2. `defaultBranch` divergence — flagged, deferred

P1's inventory found that `mission-worktree.js` produces
`feat/m-nnnn-<slug-of-title>` for the default branch name, while
`evidence-packet.js` produces `feat/m-nnnn` with no slug. Mission
frontmatter pins the canonical value via `workspace.branch`, so in
practice the difference only matters when frontmatter is missing — but
the helpers should not disagree.

P3 did not promote `defaultBranch` into `MissionTracker` (the API
discussion settled on the slug version, but no callsite needed the
helper at the time). Each script keeps its own variant for now. A future
release can centralize this in `mission-tracker.js` as a one-line
refactor — both call sites are clearly marked with a comment.

#### 3. `mission-schema.js` is a narrower P3 subset of the inventory plan

The inventory (`_planning/M-0002-mission-tracker-inventory.md` § 9) called for thirteen
constants and helpers in `mission-schema.js`. The library that actually
shipped exports five: `CURRENT_SCHEMA_VERSION`, `STATES`, `LEVEL_IDS`,
`validateFrontmatter`, `migrateFrontmatter`. The other constants
(`LEVEL_NAMES`, `TRANSITIONS`, `DEFAULT_BRANCH`, `EVIDENCE_DIR_NAME`,
`WORKPAD_TIMESTAMP_FORMAT`, `WORKPAD_HEADING_REGEX`, `MISSION_ID_REGEX`,
`formatWorkpadTimestamp`, `isValidMissionId`, `isValidState`,
`isValidTransition`) live inside `mission-tracker.js` — sometimes as
private constants, sometimes as instance methods like `tracker.isValidId`.
Functionally equivalent. The choice was driven by call-site needs: every
caller is going through the tracker anyway, so re-exposing the same
constants from `mission-schema.js` would have been duplication for its
own sake.

If a future consumer wants the constants without instantiating a tracker
(say, a static analyzer that reads mission files but does not mutate
them), the right move is to hoist them from `mission-tracker.js` into
`mission-schema.js` rather than re-derive them. They are already frozen
and validated in one place; moving them is a copy-paste, not a redesign.

#### 4. Version-bump correction (2.3.0 → 3.3.0)

The P6 spec called for "Bump package.json to 2.3.0." The codebase had
already shipped 3.0.0 (commit `36fb25b`), 3.1.0 (`010ff3a`), and 3.2.0
(`e3f3777`); bumping to 2.3.0 would have been a downgrade — semver-
confusing (`npm install` would still resolve to 3.2.0 as `latest`,
leaving the library release effectively invisible) and a regression of
the `version` field. Direct precedent in this changelog: the 3.1.0
notes record the same situation when the missions-release playbook was
authored against a v2 baseline, and the 3.2.0 notes (Deviation 2)
record it again for the L8 release.

**Resolution:** Bumped to **3.3.0** — the next minor from the actual
current version. Documented here so a future spec author updating the
playbook from a stale baseline gets a clean diff.

---

## [3.2.0] — 2026-05-02

The **adversarial review release**. Adds L8 to the verification pyramid: a
second model (the OpenAI Codex CLI, default `gpt-5.5`) reviews the diff
produced by the first model (Claude) and emits structured findings against a
JSON schema. A feedback-loop driver addresses high/critical findings
automatically up to a configurable iteration cap. Everything is opt-in,
capability-gated, and fails open — the framework remains fully functional
without Codex installed.

### Added

- **L8 — Adversarial Review.** New top of the verification pyramid.
  Cross-model review of the current branch's diff via the Codex CLI.
  Disabled by default; flip on with `/apes-codex-review --enable`.
- **`scripts/codex-check.js`** — prerequisite verifier. Confirms `codex` is
  on PATH, the user is authenticated, and the configured model honors
  `--output-schema` by running an actual structured-output round-trip (not
  a string-pattern model-name check). Caches the verified capability to
  `.dos-apes/codex-capabilities.json` with a 24-hour TTL keyed on model;
  changing the configured model invalidates the cache automatically.
  Documented exit codes: `0` ready, `1` CLI missing, `2` not authenticated,
  `3` model lacks structured-output support, `4` network/timeout. Zero
  npm dependencies; Node built-ins only.
- **`scripts/codex-review.js`** — single-shot review primitive. Computes
  the diff vs `--base`, substitutes mission/diff into the prompt template,
  invokes Codex with `--output-schema` and `--output-last-message`, parses
  and validates the result against the four required top-level keys
  (`verdict`, `confidence`, `summary`, `findings`), filters findings
  against `skip_paths` globs, and writes the review to disk. Tolerant of
  Codex being unavailable (skips with a JSON envelope rather than
  failing). Optional `--mission <id>` integrates with the mission
  verification log.
- **`scripts/codex-review-loop.js`** — review-fix-review loop driver. Runs
  `codex-review.js`, evaluates findings against `loop_on_severity` (default
  `["high", "critical"]`), writes per-iteration feedback packets to
  `.dos-apes/codex-reviews/iteration-N/`, spawns Claude Code to address
  them, and repeats up to `max_iterations` (default 3). Six terminal
  states, all reachable in code: `accepted`, `partial-success`,
  `findings-reported` (`--no-fix`), `exhausted`, `no-progress`, `skipped`.
  Detects no-progress by comparing `git rev-parse HEAD` before and after
  each fix attempt. Appends a workpad entry to the active mission file
  per the missions-skill convention.
- **`/apes-codex-review` slash command.** Subcommands: default (single-shot
  review), `--loop` (full feedback loop), `--mission <id>`, `--enable`,
  `--disable`, `--status`. Loads `cross-model-review.md` in its preamble.
  Worked example output for clean accept, findings-with-suggestion, loop
  accepted, loop exhausted, and loop no-progress.
- **`framework/skills/cross-model-review.md`** — the consumer protocol.
  Verdict semantics, severity-by-verdict eligibility table, sort order
  (`severity_rank, file, line`), fix protocol with the documented commit
  format `fix(codex-review): address iteration N findings`, anti-pattern
  list, mission-composition rules, and the three loop-termination
  conditions mapped to terminal states.
- **`framework/templates/codex-review-config.json`** — opt-in config
  template (9 fields). Defaults: `enabled:false`, `model:"gpt-5.5"`,
  `reasoning_effort:"high"`, `sandbox:"read-only"`, `max_iterations:3`,
  `loop_on_severity:["high","critical"]`, `diff_base:"main"`,
  `timeout_seconds:300`, conservative `skip_paths`.
- **`framework/templates/codex-review-config.README.md`** — field-by-field
  reference plus exit-code table for `codex-check.js`. Documents the
  `gpt-5-codex` `--output-schema` issue and why the default is `gpt-5.5`.
- **`framework/templates/codex-review-prompt.md`** — reviewer prompt with
  scope rules, citation requirement, severity definitions, and four
  documented placeholders (`{{MISSION_CONTEXT}}`, `{{ACCEPTANCE_CRITERIA}}`,
  `{{DIFF_STATS}}`, `{{DIFF}}`).
- **`framework/templates/codex-review-schema.json`** — JSON Schema (draft
  2020-12) for the structured findings. Locked down with
  `additionalProperties: false` at root, `findings[]`, and `line_range`.
- **Enforcement-tiers section in `testing.md`.** Formalizes the existing
  groupings (Deterministic / Automated / Comprehensive) and adds a fourth
  tier — **External** — for L8.

### Changed

- **Verification pyramid expanded from 8 to 9 levels.** Updated diagrams
  and counts in `testing.md`, `apes-verify.md`, `README.md`, and
  `ARCHITECTURE.md`.
- **`/apes-verify`** runs L8 as a single-shot review (no loop) after the
  browser-tier levels. Conditional on `enabled:true` in
  `.dos-apes/codex-review-config.json` AND `scripts/codex-review.js` being
  installed. **L8 never contributes to FAIL** — it fails open.
- **`/apes-build`** invokes the L8 loop for the active mission between
  L0–L7 verification and evidence-packet generation. Same enabled-flag
  guard. Branches on all six terminal states; `exhausted` and
  `no-progress` set `codex_findings_unresolved: true` in the mission
  frontmatter and still proceed to packet generation (the packet is the
  audit artifact — surfacing unresolved findings beats hiding them).
- **`scripts/log-verification.js`** recognizes `L8` as `Adversarial Review`
  in `LEVEL_NAMES`. Pre-3.2.0 versions reject `L8` as an unknown level
  (exit 2); `codex-review.js` tolerates that defensively (warns and
  continues) so users who upgrade the Codex pieces without re-running the
  installer see clear stderr output instead of silent data loss. Both
  defenses stay — belt and suspenders.
- **`package.json` description** mentions the 9-level pyramid.
- **`package.json` `files` array** extended with the four new templates.

### Required (optional)

- **Codex CLI** for L8 functionality. Install via
  `npm install -g @openai/codex` and run `codex login` once per machine
  (auth via ChatGPT account; no API key required). The framework remains
  **fully functional without it** — every L8 entry point fails open.
- **Node ≥ 18, Git ≥ 2.20** (unchanged from prior releases).

### Notes — issues encountered during the playbook execution

The playbook (P1–P7) ran end-to-end with three deviations from the spec
worth recording. Each is intentional, documented in code, and was approved
by the user during the review pass.

#### Deviation 1: P3 hybrid positional/stdin prompt routing

**Where:** `framework/scripts/codex-review.js` `spawnCodex()`.

**Spec said:** "Pass the prompt as a positional argument (not via stdin)
for cross-platform reliability — PowerShell's stdin handling differs from
bash's, and the playbook needs to work on both."

**Why deviated:** On Windows where the Codex CLI installs as a `.cmd`
shim (the `npm install -g` default), the resolved binary forces routing
through `cmd.exe`, whose argv ceiling is ~8 KB. A 500-line diff produces
an ~80 KB prompt — silently truncated under strict positional-only.
Verified with `codex.cmd` on the maintainer's machine: routed-through-cmd
fails the acceptance criterion "diff substitution works with at least one
~500-line diff."

**Resolution:** Hybrid — positional arg under a 7 KB threshold, switches
to spawnSync's `input` option (with `-` as the positional) above. Critical
nuance: spawnSync's stdin handling writes to the child's stdin via OS
APIs with **no shell involvement**, so the cross-platform concern the
spec raised (PowerShell-vs-bash piping behavior) does not apply here —
that concern is about _shell-level_ piping (`Get-Content | codex`),
not Node-mediated stdin. Documented in the file header.

**Why this matters going forward:** Spec rules that conflict with real
platform constraints should produce visible deviations with reasoning,
not silent truncation. The framework's "L8 fails open" contract would
not save us here — a 7 KB prompt that succeeds and an 80 KB prompt that
silently delivers ~7 KB worth of diff would both look like "L8 ran
green." Hard to debug; better to surface the routing decision in code.

#### Deviation 2: P6 version-bump correction (2.2.0 → 3.2.0)

**Where:** `package.json`, `CHANGELOG.md`, `ARCHITECTURE.md`.

**Spec said:** "Bump package.json version to 2.2.0."

**Why deviated:** The codebase had already shipped `3.0.0` (commit
`36fb25b`) and `3.1.0` (commit `010ff3a`). Bumping to `2.2.0` would have
been a downgrade — semver-confusing (`npm install dos-apes-super-agent`
would still resolve to `3.1.0` as `latest`, leaving the L8 release
effectively invisible) and a regression of the `version` field. There
is direct precedent: the 3.1.0 changelog (line 158, "Non-issue:
version-number question") records the same situation from the prior
playbook (called for `2.1.0` against a 3.0.0 baseline; bumped to
`3.1.0`).

**Resolution:** Bumped to **3.2.0** — the next minor from the actual
current version. Documented here so a future spec author updating the
playbook from a stale baseline gets a clean diff.

#### Deviation 3: P6 pyramid-diagram-in-apes-build is non-applicable

**Where:** `framework/commands/apes-build.md`.

**Spec said:** "Update the pyramid ASCII diagram in apes-verify.md and
apes-build.md to show L8."

**Why deviated:** `apes-build.md` does not have its own pyramid ASCII
diagram. It explicitly delegates: "The verification pyramid runs as
documented in `.claude/skills/testing.md`" (line 156, pre-P6). The
canonical diagram lives in `testing.md` and is updated there.

**Resolution:** Updated `testing.md` and `apes-verify.md`. Did not add a
duplicate diagram to `apes-build.md` — duplication invites drift, and
`apes-build.md` already routes readers to the canonical source. If a
future contributor wants symmetry, the right move is to remove the
delegation prose from `apes-build.md` and add a single canonical
diagram, not to maintain two.

#### Operational note: TODO[P5] for Claude Code CLI invocation

`framework/scripts/codex-review-loop.js`'s `spawnClaudeFix()` carries a
clearly-flagged `TODO[P5]` block listing four specific things to verify
against the live Claude Code CLI: the non-interactive flag (currently
`-p`), explicit-vs-description-match skill loading, allowed-tools
inheritance, and exit-code contract. The loop's defensive paths (ENOENT,
timeout, non-zero exit, no-HEAD-advance) all route to the `no-progress`
terminal state, so a CLI flag drift surfaces visibly rather than
corrupting the loop. Validation deferred to real use — see
`/apes-codex-review --loop` against an intentional-bugs branch.

---

## [3.1.0] — 2026-05-01

The **missions release**. The framework gains a filesystem-backed mission
layer between strategic roadmap phases and tactical verification: the atomic
unit of work is now a mission file whose location on disk is its lifecycle
state, executed in an isolated git worktree, audited via a structured
verification log, and consumable by reviewers as a single evidence-packet
bundle.

### Added

- **Missions architecture.** Mission files at `.planning/missions/<state>/M-NNNN-<slug>.md`,
  where `<state>` is one of `todo`, `doing`, `review`, `done`, `canceled`.
  Transitions happen via `git mv`; audit trail is `git log --follow`.
- **Worktree workspaces.** Every `doing` mission runs in `.worktrees/M-NNNN/`
  on its own branch (`feat/m-nnnn-<slug>`). Created and managed by
  `scripts/mission-worktree.js` (zero-dep Node, `execFileSync` only — no
  shell, strict ID/path/branch validation, refuses to remove dirty
  worktrees). Requires git ≥ 2.20.
- **Structured verification log.** Each verification run appends a JSONL
  record to `.planning/missions/<state>/M-NNNN/verification.jsonl` via
  `scripts/log-verification.js`. Schema: `{ timestamp, level, level_name,
outcome, duration_ms, details, summary }`. Helper resolves the active
  mission from `.planning/active-mission` and degrades gracefully (warns
  to stderr, exits 0) when no mission is active.
- **Evidence packets.** `scripts/evidence-packet.js generate <M-NNNN>`
  assembles `summary.md`, `verification.jsonl`, `diff-stats.txt`, `diff.patch`,
  `auto-review.md`, and `screenshots/` under `.planning/missions/review/M-NNNN/evidence/`.
  Idempotent (wipe + rewrite). **Refuses to generate if any
  `verification.required_levels` lacks a passing entry** — the validation moat.
- **`/apes-mission` command.** Five subcommands: `new`, `list`, `show`,
  `move`, `workpad`. Auto-allocates IDs by scanning all five state dirs
  for `max + 1`. Documents preconditions for every state transition.
- **`/apes-evidence` command.** Wraps the packet generator and prints the
  cover sheet on success.
- **`framework/skills/missions.md`** — Mission file format, lifecycle, FSM,
  naming conventions, dependency resolution, phase relationship, workpad
  protocol, acceptance criteria format, anti-patterns.
- **`framework/skills/worktrees.md`** — Worktree lifecycle, recovery from
  corrupt/stale worktrees, cross-platform notes.
- **`framework/skills/evidence-packets.md`** — Packet contents, reviewer
  checklist, refusal contract, idempotency.
- **`framework/templates/mission-template.md`** — Canonical mission file
  with documented frontmatter schema.
- **`framework/templates/ROADMAP-TEMPLATE.md`** — Phases with metadata
  blocks and an auto-tracked active-missions section.
- **L1.5 verification level** (Documentation Drift), wired through
  `check-doc-drift.sh`.

### Changed

- **`/apes-build` is mission-aware.** New `--mission <M-NNNN>` flag builds
  one mission end-to-end. With `--prd`/`--idea`, generates missions in
  `todo/` first; combined with `--ralph`, iterates through them in priority
  order. `--mission` is mutually exclusive with `--prd`/`--idea`. Default
  (no flags) picks the highest-priority unblocked mission. `.planning/active-mission`
  is cleaned up on every abort path.
- **`/apes-status` reads missions.** New "Missions" section groups by state
  (`Doing`, `Review`, `Todo` top-5, `Done this week`), sorts by priority
  then created date, flags blocked missions with their unmet dependencies,
  reports evidence-packet presence in `review/`, renders empty states
  gracefully. Existing git/progress/worktree sections are untouched.
- **`check-coverage.sh`, `check-secrets.sh`, `check-doc-drift.sh`** now
  call `log-verification.js` after their main work (levels L2.5, L5, L1.5
  respectively). Logging failures never block the verification pipeline.
- **CLI installer** scaffolds `.planning/missions/{todo,doing,review,done,canceled}/`
  with `.gitkeep` files on fresh installs (preserves an existing tree),
  copies `mission-template.md` to `docs/templates/`, and copies
  `ROADMAP-TEMPLATE.md` to `.planning/ROADMAP.md` (preserves an existing roadmap).
- **`testing.md` skill** documents the verification-log schema and the
  graceful-degradation contract for `log-verification.js`.
- **`CLAUDE-TEMPLATE.md`** gains a "Planning & Missions" section, an
  acceptance-criteria writing guide (Specific / Testable / Atomic), and the
  workpad convention with a fully worked example.
- **`README.md`** has a new "Missions" section with the lifecycle CLI, a
  "Why missions?" explainer distinguishing missions (atomic) from phases
  (strategic), updated command tables, and updated file-inventory tree.
- **`ARCHITECTURE.md`** gains a "Mission Layer" section between "Core
  Components" and "Verification Pyramid," an updated architecture diagram
  showing missions and worktrees, and an updated file inventory (53 files).

### Required

- **Git ≥ 2.20** for `git worktree` modern semantics. The worktree script
  exits non-zero with a clear message on older versions.
- **Node ≥ 18** (unchanged from prior releases).

### Notes — issues encountered during the playbook execution

The playbook ran end-to-end with two issues worth recording. Both were
detected and fixed within the same task; nothing leaked downstream.

#### Issue 1: Bash parameter-expansion default trap in verification scripts

**Where:** `check-coverage.sh`, `check-secrets.sh`, `check-doc-drift.sh`
during P5 integration testing.

**Symptom:** When the helper function used `"${3:-{}}"` to default the
details JSON to an empty object, Bash silently appended a stray `}` to any
non-empty value. The resulting string parsed as JSON in the simple case
(empty default `{}`) but failed parsing for every real call site, e.g.
`{"src_changed":true,"doc_updated":false}}`.

**Root cause:** Bash parameter expansion `${VAR:-WORD}` reads `WORD` until
the _first_ unescaped `}` — that closes the expansion. The intended
default `{}` looks like `{` to the parser, and the trailing `}` becomes a
literal character appended after the expansion. This is documented Bash
behavior, not a Bash bug. The pattern is widely used and looks correct
unless you read it carefully.

**Fix:** Replaced the inline default with a temp variable:

```bash
local DETAILS="${3-}"
if [ -z "$DETAILS" ]; then DETAILS='{}'; fi
node scripts/log-verification.js LEVEL "$1" "$2" "$DETAILS" 2>/dev/null || true
```

**Why this matters going forward:** The verification log was being silently
truncated to argument-validation errors (exit 2) from `log-verification.js`,
which were swallowed by `2>/dev/null || true` — exactly the right
defensive posture for keeping the pipeline running, but it hid the bug
during the first integration round. Lesson: when wrapping a call in
`|| true`, run it without the wrapper at least once to verify the happy
path actually succeeds.

#### Issue 2: ROADMAP-TEMPLATE.md missing from npm package on first ship

**Where:** P3 created `framework/templates/ROADMAP-TEMPLATE.md` and wired
the CLI to copy it to `.planning/ROADMAP.md`. Surfaced in P10 when the
`npm pack --dry-run` check was added.

**Symptom:** On a real npm install (vs running CLI from a local checkout),
the template would be missing — the CLI's runtime fallback to a stub would
fire silently, hiding the failure.

**Root cause:** `package.json`'s `files` array enumerates each
template by name rather than including the whole `framework/templates/`
directory. P3 added the file to `framework/templates/` and wired the CLI,
but did not update the `files` allowlist. The CLI worked locally because
local development reads from disk, not from the packed tarball.

**Fix:** Added `framework/templates/ROADMAP-TEMPLATE.md` and
`framework/templates/mission-template.md` to `package.json` `files`. Verified
both ship via `npm pack --dry-run` in P10 and again in P12.

**Why this matters going forward:** Files-array enumeration is a
maintenance burden. Consider switching to `"framework/templates/"` as a
directory entry on the next release so new templates ship by default.
Tradeoff: that also ships any internal templates we don't intend to
publish, so it requires hygiene about what lives in that directory.

#### Non-issue: version-number question (2.1.0 vs 3.1.0)

The playbook (P1–P12) was authored against a v2.0 baseline; the codebase
had since shipped 3.0.0 (commit `36fb25b`, "release: v3.0.0"). The
playbook called for "2.1.0" throughout. After flagging the discrepancy,
the chosen version is **3.1.0** — the natural next minor after the
already-published 3.0.0. Going with 2.1.0 would have been numerically
publishable but semver-confusing: `npm install dos-apes-super-agent` would
still resolve to 3.0.0 as `latest`, leaving the missions release effectively
invisible to anyone not pinning a version.

---

## [3.0.0] — 2026-02

Product/orchestration roles, gate-enforced state machine, acceptance
criteria verification, four new skills, `/apes-board`, `/apes-gc`,
ExecPlans, architecture boundary enforcement, enhanced installer.

## [2.0.0] — 2025-02

Agent Teams rebuild, skills architecture, 8-level pyramid, hooks.

## [1.0.0] — 2025-02

Initial release with 12 agents, 5-level verification.
