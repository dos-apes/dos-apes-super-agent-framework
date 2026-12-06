# M-0016 gate report

Docs: README as a guide to the current release. Builder: Claude Code,
unattended run, 2026-12-05. Branch
`feat/m-0016-docs-readme-as-a-guide-to-the-current-release`, cut from
`origin/main` at `5aeec4a`. Target 4.1.1. Docs only.

## 1. Summary

| Item | Result |
|------|--------|
| Files changed | `README.md`, `ARCHITECTURE.md`, `framework/skills/README.md`, `CHANGELOG.md`, `package.json` (version only), mission files, this report |
| Code, tests, templates, `settings.json` | Not touched |
| D1 audit, README as it stood at `5aeec4a` | 50 user-facing changes: 6 covered accurately, 8 partly, 36 not at all |
| D1, README after this mission | 34 covered, 2 partly, 14 left out on purpose (section 3) |
| D4 | **Succeeded.** `recordMerge("M-0015", { commit: "5aeec4a" })` recorded the merge at the first attempt. M-0015 is in `done/` |
| Version | 4.1.1 |
| `npm test`, local | 871 passed / 0 failed, 21 suites, exit 0, Windows 11, run on this branch before the mission moved to review. Same count as `main`: no test was added, changed or removed |
| Mission state | M-0016 in `review/`; M-0015 in `done/` |
| CI on the final commit | Not in this file: it is watched after the last push. See the PR and the builder's final message |

## 2. P0 and P1

- P0: `git fetch origin` ran first. Local `main` == `origin/main` ==
  `5aeec4a97b03e94d8af66cc50f0e5cadca68bf39`, tree clean.
- P1: worktree `.worktrees/M-0016` cut from `origin/main` with
  `--no-track`. Mission filed with `MissionTracker.createMission` on root
  `_planning/missions`; it returned `M-0016`, as expected. New files were
  `git add`-ed when created.

## 3. D1: README against CHANGELOG 3.7.0 to 4.1.0

"Before" is the README at `5aeec4a`. "After" is the README on this branch.
"Left out" means it was judged too fine-grained for the README and is
documented where the last column says.

| # | Rel. | User-facing change | Before | After |
|---|------|--------------------|--------|-------|
| 1 | 3.7.0 | `review → done` enforces `codex.required` (accepted verdict or adjudication) | Not | Covered |
| 2 | 3.7.0 | `human_adjudication` block and `setHumanAdjudication`; only `partial-success`; goes stale | Not | Covered |
| 3 | 3.7.0 | A non-boolean `codex.required` fails closed | Not | Covered |
| 4 | 3.7.0 | `codex-review.js` exits 2 on an unresolvable `--mission` or an empty diff for a non-terminal mission | Not | Left out (script header) |
| 5 | 3.7.0 | Default reviewer `gpt-6.1-sol` at `high`; existing configs untouched | Accurate | Covered |
| 6 | 3.7.0 | Evidence packets stable across regeneration (fix) | Not | Left out (fix, no user action) |
| 7 | 3.7.0 | L8 prompt placeholders filled once, verbatim (fix) | Not | Left out (fix, no user action) |
| 8 | 3.7.0 | Inline comments in mission frontmatter are stripped | Not | Left out (`missions.md`) |
| 9 | 3.7.0 | A mission move stages the rewritten file (fix) | Not | Left out (fix, no user action) |
| 10 | 3.8.0 | `provider`: `codex` or `copilot` | Partly: one tagged bullet; intro, prerequisites, pyramid and command table still said Codex only | Covered |
| 11 | 3.8.0 | Reviewer settings read from the base revision | Partly: one clause; not which keys, the fallback, or `settings_source` | Covered |
| 12 | 3.8.0 | Configs now refused: `sandbox` not `read-only`, non-token values, unknown `provider`, shell metacharacters under a `.cmd` shim | Not | Partly: `sandbox` and unknown `provider` stated; the token rule and the `.cmd` case are in `codex-review-config.README.md` |
| 13 | 3.8.0 | Reviewer output validated against the schema's types and enums | Not | Left out (`codex-review-config.README.md`) |
| 14 | 3.8.0 | A failed review exits 1 with a JSON line and a `kind` | Not | Covered |
| 15 | 3.8.0 | Effort-downgrade retry narrowed; off for a required mission | Not | Covered |
| 16 | 3.8.0 | Settings are checked before the diff | Not | Left out (runner detail) |
| 17 | 3.8.0 | Records name `provider`, `model`, `effort_used`; verdicts across providers are not comparable | Accurate | Covered |
| 18 | 3.8.0 | Readiness cache keyed by provider and model | Accurate | Covered |
| 19 | 3.8.0 | `codex-providers.js` ships | Accurate | Covered |
| 20 | 3.9.0 | Prompt template and schema read from the base revision | Not | Covered |
| 21 | 3.9.0 | `--contract base\|working-tree` | Not | Covered |
| 22 | 3.9.0 | `--contract working-tree` refused for a required mission | Not | Covered |
| 23 | 3.9.0 | `contract_source` on every record | Not | Covered |
| 24 | 3.9.0 | A schema tracked at the base that is not valid JSON stops the run | Not | Left out (`codex-review-config.README.md`) |
| 25 | 3.9.0 | The `agy` provider was not built, and why | Not | Covered |
| 26 | 4.0.0 | `review → done` needs a merge record | Partly: the command was in the lifecycle block; the gate sentence named only the evidence packet | Covered |
| 27 | 4.0.0 | `record-merge <id> [--commit <sha>]`, verified by content | Partly: shown without `--commit` or what it checks | Covered |
| 28 | 4.0.0 | `record-merge <id> --none --reason "<text>"` | Not | Covered |
| 29 | 4.0.0 | Closeout order: merge, record, done, then delete the branch | Partly: record-then-move shown; nothing on the branch | Covered |
| 30 | 4.0.0 | `.dos-apes/project-config.json`, `integration_branch`, default `main` | Not | Covered |
| 31 | 4.0.0 | Worktree base, `sync` and evidence diff use the integration branch, local then origin | Not | Covered |
| 32 | 4.0.0 | Review base order: `--base`, `integration_branch`, `diff_base`; `base_source` | Not | Covered |
| 33 | 4.0.0 | Required review: integration branch only, no working-tree fallback (`required_base`), workspace declared in the main checkout | Not | Partly: the first two stated; the `workspace` refusal is in `codex-review-config.README.md` |
| 34 | 4.0.0 | A mission recorded as merged is not reviewable | Not | Covered |
| 35 | 4.0.0 | The `merge` block has two writers only | Not | Covered |
| 36 | 4.0.0 | The L8 log entry goes to the reviewed mission, not the active one | Not | Left out (now in ARCHITECTURE.md) |
| 37 | 4.0.0 | A review started in a worktree reads that worktree; it can tighten, not relax | Not | Left out (`codex-review-config.README.md`) |
| 38 | 4.0.0 | Shipped commands no longer pass `--base main` | Not | Left out (no user action) |
| 39 | 4.0.0 | Without `--mission` the invoking checkout's `HEAD` is reviewed | Not | Left out (`codex-review-config.README.md`) |
| 40 | 4.0.0 | The loop's fix step runs in the checkout under review (`fix_cwd_source`) | Not | Left out (`codex-review-config.README.md`) |
| 41 | 4.0.0 | Records carry `mission_source`, `head_source`, `head_sha`, `head_ref` | Not | Covered |
| 42 | 4.0.0 | `lib/project-config.js` and `lib/review-target.js` ship | Not: the tree listed three of five modules | Covered |
| 43 | 4.0.0 | `record-merge` needs git 2.38 or newer | Not | Covered |
| 44 | 4.1.0 | The two guards are launched through `run-hook.js --blocking` and fail closed | Accurate | Covered |
| 45 | 4.1.0 | The two lines an existing install pastes | Partly: pointed at `settings.README.md` and the CHANGELOG; the lines were not in the README | Covered |
| 46 | 4.1.0 | Which bash is used on Windows, and the probe | Partly: "Git for Windows' own first" only | Covered |
| 47 | 4.1.0 | With no working bash every Edit, Write and Bash call is blocked | Partly: "blocks when there is none", inside a troubleshooting paragraph | Covered |
| 48 | 4.1.0 | A missing guard script blocks; a `--no-hooks` install is not affected | Not | Covered |
| 49 | 4.1.0 | The other hooks keep `\|\| true` and fail open | Accurate | Covered |
| 50 | 4.1.0 | This repository's own CI (`.github/workflows/test.yml`, not shipped) | Not | Left out (not part of an install; in CLAUDE.md) |

**Counts, before:** accurate 6 (5, 17, 18, 19, 44, 49); partly 8 (10, 11,
26, 27, 29, 45, 46, 47); not at all 36.

**Counts, after:** covered 34; partly 2 (12, 33); left out on purpose 14
(4, 6, 7, 8, 9, 13, 16, 24, 36, 37, 38, 39, 40, 50).

The trust model (D2) is not a CHANGELOG change of its own: it is the sum of
rows 11, 20, 32 and 33. The README did not state it before; it has a
paragraph now.

Also wrong in the README before, and outside the 3.7.0 to 4.1.0 range:
section 5.

## 4. D2: what the README states, and where each was checked

Every item was read in the file named, on this branch (code identical to
`5aeec4a`).

### Integration branch and project config

| Statement | Checked against |
|-----------|-----------------|
| File `.dos-apes/project-config.json`, one key `integration_branch` | `framework/templates/project-config.json`; `lib/project-config.js` header |
| Default `main` when the file or key is absent | `project-config.js` `DEFAULT_INTEGRATION_BRANCH`, rules in header |
| Installer writes the file naming `main` when absent; never overwrites | `bin/cli.js` step 8b-2 (lines 1068 to 1076) |
| Plain branch name: `^[A-Za-z0-9._/-]+$`, not starting with `-` | `project-config.js` `INTEGRATION_BRANCH_RE` |
| Local branch first, then `origin/<branch>` | `project-config.js` header; `mission-worktree.js` line 194 |
| Used by worktree base and `sync`, evidence diff, review base, `record-merge` | `mission-worktree.js` header; `evidence-packet.js`; `codex-review.js` header step 5; `mission-tracker.js` `_recordMergeVerified` |
| Read from the main checkout only | `codex-review.js` lines 134 to 138; `mission-tracker.js` `_projectRoot` |

### Closeout and `record-merge`

| Statement | Checked against |
|-----------|-----------------|
| `node scripts/mission-cli.js record-merge <id> [--commit <sha>]` | `mission-cli.js` usage (lines 571 to 574) |
| `record-merge <id> --none --reason "<text>"`; reason required | `mission-cli.js` lines 416 to 428; `recordNoMerge` |
| Four steps: merge, record, move, delete branch | `skills/missions.md` "Closeout order"; `commands/apes-mission.md` |
| Replay with `git merge-tree --write-tree`; must reproduce the tree | `mission-tracker.js` lines 1273 to 1303 |
| Squash, merge commit, fast-forward | `merge-provenance.test.js` (line 15; "a fast-forward of a one-commit branch is recorded") |
| Branch from `workspace.branch`, integration branch from config; no flag | `mission-tracker.js` lines 1146 to 1153; `mission-cli.js` line 402 |
| Refusal names a stale local integration branch | `_staleIntegrationHint` |
| `move … done` refused without a valid `merge` block | `_checkMergeRecordGate` |
| Only two writers of the block | `writeMission`, `updateFrontmatter` |
| A merged mission is not reviewable | `codex-review.js` header step 2 |
| git 2.38 for `record-merge`; 2.20 for worktrees | `mission-tracker.js` line 1286; `mission-worktree.js` `MIN_GIT` |
| Evidence packet and dependency checks done by `/apes-mission move` | `commands/apes-mission.md` "Preconditions to check before invoking `move`" |

### L8: provider, base revision, `--contract`

| Statement | Checked against |
|-----------|-----------------|
| Providers `codex` (default) and `copilot`; exact match; unknown refused | `codex-providers.js` line 358; `codex-review-config.README.md` `provider` |
| Config defaults: `enabled false`, `provider codex`, `model gpt-6.1-sol`, `reasoning_effort high`, `sandbox read-only`, `max_iterations 3`, `loop_on_severity [high, critical]`, `diff_base main`, `timeout_seconds 300`, `skip_paths` (4 globs) | `framework/templates/codex-review-config.json` |
| `sandbox` other than `read-only` refused | `codex-review-config.README.md` `sandbox` |
| `node scripts/codex-check.js` prints `{ "ok": true }`; 24 hour cache per provider and model | `codex-review-config.README.md`; `commands/apes-codex-review.md` line 19 |
| Copilot: no tools, schema in the prompt, readiness is `copilot --version` | `codex-review-config.README.md` `provider` |
| `gpt-5-codex` drops `--output-schema` | `codex-review-config.README.md` `model` |
| `/apes-codex-review` `--loop`, `--mission`, `--enable`, `--disable`, `--status` | `commands/apes-codex-review.md` lines 39 to 45 |
| Settings keys read from the base: `provider`, `model`, `reasoning_effort`, `sandbox`, `timeout_seconds`, `skip_paths` | `codex-review.js` header step 3 |
| `enabled`, `diff_base`, `max_iterations`, `loop_on_severity` from the working tree | `codex-review-config.README.md` |
| Prompt and schema from the base, each on its own | `codex-review.js` header step 6 |
| `node scripts/codex-review.js --contract working-tree`; `base` is the default; loop does not forward it | `codex-review.js` line 204; `codex-review-loop.js` flag list (no `--contract`) |
| `settings_source`, `contract_source` (`base`, `working-tree`, `mixed`), `base_source` | `codex-review-config.README.md` "Review records" |
| Six failure kinds | `codex-review.js` header "FAILURE KINDS" |
| Reviews written to `.dos-apes/codex-reviews/` | `codex-review.js` header step 8 |
| agy 1.5.24, headless with `--sandbox`, wrote a file and ran a shell command | CHANGELOG `[3.9.0]`; `_planning/M-0013-gate-report.md`. No `agy` in `codex-providers.js` |

### `codex.required`, adjudication, trust model

| Statement | Checked against |
|-----------|-----------------|
| Loop may not end `skipped` | `codex-review-loop.js` lines 506 to 514 |
| Config, prompt and schema must be tracked at the base (`required_base`); integration branch only; `--base` to another commit refused; `--contract working-tree` refused | `codex-review.js` header step 2 and step 6 |
| No effort-downgrade retry | `codex-review-config.README.md` `reasoning_effort` |
| `review → done` needs `accepted` or a valid adjudication; non-boolean refused | `_checkCodexCompletionGate` |
| `MissionTracker.setHumanAdjudication(id, record)`; no CLI verb | `mission-tracker.js` line 470; `mission-cli.js` verb list (none) |
| Only `partial-success`; verdict never rewritten; staleness | `skills/missions.md` "The `required: true` completion gate" |
| Trust model paragraph | `codex-review-config.README.md` "Trust model" |
| Record fields `base_sha`, `mission_source`, `head_source`, `head_sha`, `head_ref` | `codex-review-config.README.md` "Review records" |

### Hook launcher and Windows

| Statement | Checked against |
|-----------|-----------------|
| The two new `command` lines | `framework/settings.json` `hooks.PreToolUse` |
| The two old lines | CHANGELOG `[4.1.0]`; `main` before `e3a4ec0` |
| Exit 2 blocks, exit 1 does not; WSL launcher case | `framework/settings.README.md`; `_planning/M-0015-gate-report.md` section 5 |
| Probe `bash -c "echo ok"`; `--blocking` exits 0 only on 0, otherwise 2 | `run-hook.js` header; `settings.README.md` |
| Candidate order on Windows | `settings.README.md`; CHANGELOG `[4.1.0]` |
| Message starts `run-hook: no working POSIX bash` | `run-hook.js` lines 197 and 206 |
| Other hooks: `bash scripts/<name>.sh 2>/dev/null \|\| true` | `framework/settings.json` `PostToolUse`, `SessionStart` |
| Installer copies `run-hook.js`, leaves `.claude/settings.json` alone; `npx dos-apes-super-agent --local` | CHANGELOG `[4.1.0]`; `bin/cli.js` flags |
| The policy denies edits to `.claude/settings.json` | `framework/settings.json` `permissions.deny` |
| Git Bash required; PowerShell tool not covered; `CLAUDE_CODE_GIT_BASH_PATH` | `framework/settings.README.md` "Windows: Git Bash and hooks" |
| `run-hook.cmd` lines are rewritten by the installer | `bin/cli.js` lines 324 to 347 |
| Hook table triggers | `framework/settings.json` matchers |
| `guard-main-branch.sh` blocks on `main` and `master` | `_planning/M-0015-gate-report.md` section 12 |

### Installed tree, counts, other

| Statement | Checked against |
|-----------|-----------------|
| 15 skills, 18 commands | `ls framework/skills` (15 + README), `ls framework/commands` |
| 29 scripts, 5 `lib` modules | `package.json` `files` (13 `.sh`, 16 `.js`; 5 under `framework/lib/`) |
| `.claude/settings.README.md` installed | `bin/cli.js` lines 908 to 911 |
| `claude-desktop-skills/`, 4 files | `bin/cli.js` line 1091; `ls framework/claude-desktop-skills` |
| `--no-hooks` installs neither `scripts/` nor `lib/` | `bin/cli.js` lines 742 to 743 |
| Installer flags | `bin/cli.js` lines 456 to 464 |
| `COVERAGE_THRESHOLD`, first argument, default 80 | `framework/scripts/check-coverage.sh` line 5 |
| `/apes-build` and `/apes-mission` flags, `/apes-gc --fix`, CI schedules | the command files; `framework/ci/*.yml` |

**Not checkable against this repository:** `npm install -g @openai/codex`
and `codex login` (the package name appears nowhere in the code; kept as
it was), and the external links.

## 5. Other corrections in the README

Found while checking; none is from 3.7.0 to 4.1.0.

1. "11 skill files" (twice) above a table of 12 and a tree of 15. Now 15,
   with all of them in the table.
2. "19 hook + helper scripts" above a list of 21; 29 ship. All listed.
3. The hook table had no row for `guard-forbidden-commands.sh`, nor for
   the format, typecheck and related-test hooks.
4. `npx dos-apes --no-ci`: the package and bin are `dos-apes-super-agent`.
5. `DOS_APES_SKIP_COVERAGE=true`: the variable is not read anywhere in the
   repository. Replaced by `COVERAGE_THRESHOLD` and the first argument.
6. "v1 had 12 hardcoded agents. v3 has 11 skill files": reworded without
   version names.
7. Version tags removed from prose: "(4.0.0)", "(3.8.0)", "(3.4.0)",
   "From 4.1.0", "before 4.1.0". The only version left in the README is
   `agy 1.5.24`, which is the tested tool's version.

## 6. D3: ARCHITECTURE.md and `framework/skills/README.md`

### ARCHITECTURE.md

| Was | Now |
|-----|-----|
| "12 skills" (summary), "Skills (11)" | 15; four rows added (missions, worktrees, evidence packets, cross-model review) |
| "Slash Commands (15)", 16 rows | 18; `/apes-mission` and `/apes-evidence` added |
| "Hook Scripts (12)", 14 rows | 14 |
| Evidence diff "against `main`" | against the integration branch |
| Verification log always goes to the active mission | the L8 entry goes to the reviewed mission |
| Gates enforced by commands and the packet generator only | plus the two gates in `canTransition` |
| No account of the integration branch or the merge record outside Version History | new subsection "Integration branch and merge record" |
| "ships at version 1, with no prior versions to migrate from" | version 2; v1 is migrated on read (`mission-schema.js` `CURRENT_SCHEMA_VERSION`, `MIGRATIONS`) |
| `mission-tracker.js` row without codex state, adjudication, merge record | added |
| `mission-cli.js` verb list without `record-merge` | added |
| L8 "requires Codex CLI … never blocks"; "uses OpenAI's Codex CLI as the reviewer"; cache "keyed on model" | both providers; the `codex.required` exception; provider and model; why there is no `agy` adapter |
| No rows for required reviews or the trust model | two rows added to the L8 properties table |
| "File Inventory (57 files)", "19 … scripts", "13 templates" | 91 shipped files; 29 scripts with the missing eight listed; 14 templates with `project-config.json`; `settings.README.md` |
| `done/ ← merged, immutable` | closed with a merge record |

Version History gets a 4.1.1 row.

**Left as they are in ARCHITECTURE.md:** the version tags in the L8
properties table and in "Mission-native review state (3.4.0)" (the brief
names the README for tag removal; ARCHITECTURE keeps a Version History and
these tags point into it); the title "Architecture v3"; the "v2 → v3
Migration" table, which is history; the phase-branch Git Workflow section,
which was not audited.

### `framework/skills/README.md` (shipped)

| Was | Now |
|-----|-----|
| Table of 7 skills | all 15 |
| "8-level pyramid" | 9-level (`testing.md` line 11) |
| "Instead of 12 separate agents" | removed |
| Example mapping: tester loads `testing.md` only; no product role | matches the role table in `orchestration.md` |
| State table without missions or `.dos-apes/` config | two rows extended |

`cli.test.js` and `allowed-tools-guard.test.js` exclude `README.md` from
the skill set, so this file is not a skill and has no frontmatter to keep.

## 7. D4: M-0015 closeout

**Result: recorded.** Run in the worktree, with `MissionTracker` on root
`_planning/missions`:

```
RECORDED {
  "path": "_planning\\missions\\review\\M-0015-hook-runner-for-a-broken-bash-repository-ci-m-0014-closeout.md",
  "merge": {
    "merged": true,
    "commit": "5aeec4a97b03e94d8af66cc50f0e5cadca68bf39",
    "branch_tip": "d1cf3be33ed5aaef40bc846100f5d2410af9afe4",
    "integration_branch": "main",
    "merged_at": "2026-12-06T01:19:07.286Z"
  }
}
```

Checked before the call: `5aeec4a^{tree}` and the tree of the branch tip
`d1cf3be` are both `fde81d5e6b4af6425f530beb13fbf5d20a948934`; the local
branch and `origin`'s copy are at the same commit.

The reviewer confirmation entry was appended with `appendWorkpadEntry`,
line breaks as given. `canTransition("M-0015", "done")` returned
`{"allowed":true,"reason":"ok"}` and the mission moved `review → done`.
The committed file was read back (`git show HEAD:…`): `state: done`, the
merge block and the entry are in it.

## 8. Commits

| Commit | What |
|--------|------|
| `b48f18b` | Mission filed, todo → doing |
| `1eff48a` | D4: M-0015 closeout |
| (next) | D1 to D3, release prep, M-0016 to review, this report |

## 9. Deviations and interpretations

1. **Dates.** The tracker stamps in UTC, so M-0016's `created` and the
   heading over the M-0015 confirmation entry say 2026-12-06. The entry
   text itself is verbatim and says 2026-12-05. The CHANGELOG heading uses
   the local date, 2026-12-05.
2. **M-0015's P3 acceptance line stays unticked.** The mission marks it
   "left unticked on purpose", and the brief asked for the merge record,
   the entry and the move, nothing else.
3. **M-0016 declares no `verification.required_levels`** and has no
   evidence packet: it changes no code. `npm test` was run anyway.
4. **D1 to D3 and the release prep are one commit.** The CHANGELOG entry
   describes the same edits and is not useful apart from them.
5. **ARCHITECTURE.md keeps its version tags** (section 6).
6. **Not every changelog item went into the README.** Fourteen are left
   out on purpose and two are covered in part; the table says where each
   is documented.
7. **Corrections outside the 3.7.0 to 4.1.0 range** were made where the
   README stated something the code contradicts (section 5).
8. **Sections of the README not rewritten:** Build Flow, Git Workflow, The
   AI Software Company, Philosophy (one sentence changed). Their commands
   and flags were checked (section 4, last table); their prose about
   phases and tags was not audited against `/apes-build`.
9. **CLAUDE.md's "present diffs and stop / commit only on approval"** was
   not followed: the brief for this run authorises unattended commits on
   the mission branch, the push and the PR. Nothing was merged, pushed to
   `main`, tagged or published.

## 10. Open questions

1. **This repository's CLAUDE.md is stale in the same way** ("7 skill
   files", "Verification Pyramid (8 levels)", `npx dos-apes`, a `files`
   list that names whole directories). It was not in the brief and was not
   touched.
2. **M-0010 is still in `review/`.** See the M-0015 report, open
   question 1: its declared branch does not exist, and 5aeec4a is now
   recorded by M-0015, so it can only close with `--none --reason`.
3. **`framework/settings.json` carries `DOS_APES_VERSION: "3.5.1"`.** The
   installer stamps the real version over it (`bin/cli.js` line 428), so
   an install is correct; the template value is only confusing to read.
4. **No README statement on the Codex CLI install command can be checked
   here** (section 4).

## 11. Not done

- No merge, no push to `main`, no tag, no publish.
- No L8 review: the brief did not ask for one.

## 12. Correction after review

The README's "Integration branch" section and the new ARCHITECTURE.md
subsection said the project config is "always" read from the main checkout.
That holds for L8 reviews (`codex-review.js` lines 134 to 138) and for
`record-merge` (`mission-tracker.js` `_projectRoot`). `mission-worktree.js`
and `evidence-packet.js` pass the root of the checkout they run in
(`git rev-parse --show-toplevel`, lines 92 and 71). Both documents now say
exactly that. In section 4, the row "Read from the main checkout only" is
true of the two files it cites and of nothing else.

`framework/templates/codex-review-config.README.md` was checked and left
alone: its sentence "The integration branch is always read from the main
checkout's `project-config.json`" sits under "Where a review looks", which
is scoped to `codex-review.js`, `codex-review-loop.js` and
`log-verification.js`, and is true there.
