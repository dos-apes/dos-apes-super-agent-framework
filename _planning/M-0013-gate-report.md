# M-0013 gate report

agy adapter, review contract from the base revision, retention rule, M-0012
closeout. Target 3.9.0.

- Branch: `feat/m-0013-l8-agy-adapter-contract-from-base-m-0012-closeout`
- Worktree: `.worktrees/M-0013`, cut from `origin/main` at `5d76c4a`
- Pull request: #31
- Mission file: `_planning/missions/review/M-0013-l8-agy-adapter-contract-from-base-m-0012-closeout.md` (state `review`)
- Not merged, not pushed to main, not tagged, not published.

## 1. Result

| Item | Result |
|------|--------|
| C1 (agy provider) | **Skipped, not implemented.** The installed CLI refuses the specified arguments (section 3) |
| C2 (contract from base) | Done |
| C3 (retention rule) | Done |
| C4 (M-0012 closeout) | Done |
| `npm test` | 582 passed, 0 failed, exit 0 (local, Windows 11, Node v24.19.0) |
| New tests | 26: `codex-review-contract.test.js` 18, `claude-md-rules.test.js` 4, `mission-closeout.test.js` 4 |
| Red before the change | 22 of the 26 (section 5) |
| `npm pack --dry-run` | 92 files, same as 3.8.0; no tests, fixtures or `_planning` |
| Smoke | Skipped: there is no agy provider to run |

## 2. P0 and P1

- P0: `git fetch origin` ran first. Local `main` == `origin/main` ==
  `5d76c4af13abb3da6ca4122e8bdf2593f98ff201`, tree clean.
- P1: `git worktree add -b <branch> .worktrees/M-0013 origin/main`, then
  `git branch --unset-upstream`. Mission filed inside the worktree with
  `MissionTracker.createMission` on root `_planning/missions`; it returned
  `M-0013`. `required_levels` set to `[L0, L1, L2]`. New files were
  `git add`-ed when created.

## 3. C1: why it was skipped

### What `agy --help` and `agy models` show

`agy --version`: `1.5.18`. Binary: `C:\Users\allen\AppData\Local\agy\bin\agy.exe`
(a native `.exe`, not a `.cmd` shim).

Flags from `agy --help` that matter to C1:

| Flag | Help text (shortened) |
|------|-----------------------|
| `--input-format` | `text` or `stream-json`. "stream-json reads one NDJSON message per line from stdin and runs a turn for each; **it requires --output-format stream-json**" |
| `--output-format` | `text`, `json`, `stream-json` (default `text`) |
| `--json-schema` | JSON schema string or path to a schema file; "for stream-json, only applicable to the final result" |
| `--model` | Model for the session |
| `--effort` | `low`, `medium`, `high`, `xhigh`, `max` |
| `--sandbox` | "Run in a sandbox with terminal restrictions enabled" |
| `--print-timeout` | Time limit for print mode; `0` waits (default `0s`) |
| `--mode` | `accept-edits`, `auto`, `plan`. So `--mode plan` is documented |
| `--print` / `-p` / `--prompt` | Run a single prompt non-interactively |
| `--dangerously-skip-permissions` | Auto-approve all tool permission requests |

Other flags listed: `--add-dir`, `--agent`, `--continue`/`-c`,
`--conversation`/`-r`/`--resume`, `--disable-slash-commands`, `--log-file`,
`--new-project`, `--project`, `--prompt-interactive`/`-i`, `--remote-agent`,
`--remote-control`, `--settings`. Subcommands: `acp`, `agent(s)`,
`changelog`, `help`, `install`, `mcp`, `mic-serve`, `models`, `plugin(s)`,
`remote-control`, `update`.

`agy models` listed 20 models: `gemini-4-neon-{high,xhigh,medium,low}`,
`gemini-4-carbon-{medium,high,low}`,
`gemini-4-hydrogen-{high,xhigh,medium,low}`, `gemini-pro-orchestrator-neon`,
`gemini-pro-orchestrator`, `gemini-pro-orchestrator-argon`,
`claude-opus-5-5-{low,medium,high}`, `claude-sonnet-5-5-{low,medium,high}`.
`gemini-4-neon-high`, the smoke model, is in the list. The model ids carry
an effort suffix of their own, separate from `--effort`.

### The conflict

C1 specifies the prompt on stdin with `--input-format stream-json` **and**
`--output-format json`. The help text says the first requires
`--output-format stream-json`. I ran the arguments as specified to confirm,
in an empty scratch directory, with a one-property schema and a one-line
prompt:

```
agy --input-format stream-json --output-format json --json-schema <path>
    --model gemini-4-neon-low --effort low --sandbox --mode plan
    --print-timeout 120s   < one NDJSON line
```

Exit 2, nothing on stdout, stderr:
`Error: --input-format stream-json requires --output-format stream-json`.
No model call was made.

So C1 cannot be met as written. Its own rule for a CLI that cannot take the
specified stdin invocation is: do not fall back to argv, skip C1, record
why, continue with C2 to C4. I applied that rule. See deviation D1 for why I
read it that way.

### One more probe, for the follow-up decision

C1's skip clause asks specifically whether stdin stream-json can be combined
with `--json-schema`. It can, if the output format is `stream-json` too. One
run, same arguments with `--output-format stream-json`, model
`gemini-4-neon-low`, one small model call (about 11.5k tokens):

- Exit 0. Five NDJSON lines on stdout: `init`, three `step_update`, then
  `{"event":"result","result":{...}}`.
- The `result` object carried `status: "SUCCESS"`, `response` (the text),
  `structured_output: {"answer":"ok"}`, `duration_seconds`, `num_turns`,
  `usage`.
- Nothing was written to the working directory.

Two things in that output a maintainer should see before approving an
adapter on those arguments:

1. The `init` line reported `permission_mode: "request-review"` although
   `--mode plan` was passed.
2. The `init` line listed 60 tools as available, including `run_command`,
   `write_to_file` and browser tools, with `--sandbox` set. I did not test
   what the sandbox or the permission mode actually prevent.

I did not build an adapter on `--output-format stream-json`. It is a
different invocation and a different envelope (last `result` line of a
stream, not one JSON document) from what C1 specifies.

## 4. Files

| File | Change |
|------|--------|
| `framework/scripts/codex-review.js` | C2: `--contract`, `loadReviewContract`, `readFileAtRevision`, `contract_source` on the record and the verification log entry, temporary schema copy; header and `--help` text |
| `framework/scripts/codex-review-contract.test.js` | New. C2, 18 tests |
| `framework/scripts/claude-md-rules.test.js` | New. C3, 4 tests |
| `framework/scripts/mission-closeout.test.js` | New. C4, 4 tests |
| `framework/scripts/fixtures/codex-review/harness.js` | `baseContract` and `contract` options |
| `framework/scripts/fixtures/codex-review/fake-reviewer.js` | Logs the content of the `--output-schema` file |
| `CLAUDE.md` | C3: retention bullet |
| `_planning/missions/done/M-0012-...md` | C4: moved from `review/`, workpad entry |
| `framework/templates/codex-review-config.README.md` | Contract section, `contract_source` row, a known limit |
| `framework/skills/cross-model-review.md` | `contract_source` and how to read it |
| `CHANGELOG.md`, `ARCHITECTURE.md` | `[3.9.0]`; version row and one L8 property row |
| `package.json` | 3.9.0; three test files added to `test:lib`. `files` unchanged |

`codex-providers.js`, `codex-review-loop.js`, `codex-check.js`,
`codex-config.js` and `bin/cli.js` are unchanged.

Commits on the branch:

| SHA | Content |
|-----|---------|
| `e425edd` | Mission filed |
| `d2cfca1` | C2 |
| `8bf3051` | C3 |
| `90106d9` | C4 |
| `37aa6b9` | C2 follow-up: private temp directory for the schema copy |
| `0312370` | Release prep, M-0013 to review |
| (this commit) | Gate report |

## 5. Per-AC evidence

"Red" is the number of that AC's tests that failed before the change.
"Green" is the number passing on `0312370`.

| AC | Code | Tests | Red | Green |
|----|------|-------|-----|-------|
| C1 | none | none | n/a | n/a |
| C2 | `codex-review.js` `loadReviewContract`, `readFileAtRevision`, `parseArgs`, `main`, `logMissionVerification` | `codex-review-contract.test.js`, three groups | 16 of 18 | 18 of 18 |
| C3 | `CLAUDE.md` line 102 | `claude-md-rules.test.js` | 2 of 4 | 4 of 4 |
| C4 | `_planning/missions/done/M-0012-...md` | `mission-closeout.test.js` | 4 of 4 | 4 of 4 |

### C2 in detail

The integration tests run the real `codex-review.js` in a throwaway git
project with a fake reviewer on PATH. No real CLI is called.

| Behaviour | Test |
|-----------|------|
| Both files tracked at base, branch rewrites both: reviewer gets the base prompt and base schema (Copilot, via stdin) | "copilot: a branch that rewrites both files is still reviewed with the base copies" |
| Same for Codex: `--output-schema` names a file holding the base schema byte for byte; it is not the working-tree file; the file and its directory are gone afterwards | "codex: --output-schema names a file holding the base schema, removed afterwards" |
| The validator uses the base schema: a `severity` only the branch's schema allows is `invalid_output`, no record | "the shared validator uses the base schema ..." |
| Files deleted from the working tree are read from the base | "files deleted from the working tree ..." |
| Neither tracked at base: working tree, `contract_source: "working-tree"`, schema passed in place | "neither file tracked at the base ..." |
| Only one tracked: that one from base, the other from working tree, `"mixed"` | two tests, one per file |
| Base schema not valid JSON: exit 1, reviewer never spawned | "a schema tracked at the base that is not valid JSON ..." |
| Missing from both places: exit 1 naming the file | "neither at the base nor in the working tree ..." |
| `--contract working-tree`: working-tree prompt and schema sent; validator follows; Codex gets the file in place | three tests |
| `--contract base` equals the default | one test |
| Unknown value, or no value: exit 1, no reviewer call | two tests |
| Record file and stdout envelope carry `contract_source` beside the six M-0012 fields | one test |
| `contract_source` is independent of `settings_source` | one test |
| The verification log entry carries it | one test (reads the source of `logMissionVerification`) |

Passed before the change (2 of 18):

- "neither at the base nor in the working tree": 3.8.0 already exited 1 on a
  missing template.
- "--contract with no value refuses": 3.8.0 exited 1 with "unknown argument
  '--contract'", which satisfies the test's assertions. It is red-proof only
  together with the "unknown value" test beside it, which was red.

The test for the temporary schema copy was strengthened in `37aa6b9`
(private directory, directory removed) and shown red against `d2cfca1`
before the fix.

### C3

Old text: "Merged mission branches stay on origin until 3.6.0 ships." New
text: "Merged mission branches stay on origin; pruning is a maintainer
decision." The rest of the bullet (the squash-merge reason and
`delete_branch_on_merge`) is unchanged. The two tests that passed before the
edit check that the bullet exists and still states its reason.

### C4

- H1 to H6 and A1 to A7 were already ticked on `main`; no checkbox changed.
- The workpad entry was appended with `MissionTracker.appendWorkpadEntry`.
  The text is the one given, line breaks kept. The tracker puts its own
  heading above it, `### 2026-12-05 02:02` (UTC), as it does for every
  entry.
- `MissionTracker.moveMissionState("M-0012", "done")` moved the file with
  `git mv` and staged the rewritten frontmatter. Verified after the commit
  with `git show HEAD:<new path>`: `state: done` and the entry are present.

## 6. `npm test`

Final run on `0312370`: exit 0.

| Suite | Passed | Failed |
|-------|--------|--------|
| `mission-parser.test.js` | 49 | 0 |
| `mission-tracker.test.js` | 92 | 0 |
| `codex-review.test.js` | 27 | 0 |
| `codex-review-hardening.test.js` | 50 | 0 |
| `codex-review-providers.test.js` | 76 | 0 |
| `codex-review-contract.test.js` (new) | 18 | 0 |
| `codex-review-loop.test.js` | 30 | 0 |
| `codex-review-cwd-equivalence.test.js` | 9 | 0 |
| `codex-config.test.js` | 20 | 0 |
| `evidence-packet.test.js` | 4 | 0 |
| `guard-forbidden-commands.test.js` | 54 | 0 |
| `guard-main-branch.test.js` | 10 | 0 |
| `allowed-tools-guard.test.js` | 108 | 0 |
| `claude-md-rules.test.js` (new) | 4 | 0 |
| `mission-closeout.test.js` (new) | 4 | 0 |
| `bin/cli.test.js` | 27 | 0 |
| **Total** | **582** | **0** |

3.8.0 measured 556; 556 + 26 = 582. No existing test was edited, removed or
reversed. Run on Windows only.

## 7. `npm pack --dry-run`

- 92 files, the same count as 3.8.0. `package.json` `files` is unchanged.
- Packed size 249.3 kB; unpacked 823.0 kB.
- Verified absent from the pack list: every `*.test.js` including the three
  new ones, `framework/scripts/fixtures/`, `_planning/`.

## 8. Smoke

**Smoke skipped.** P3 asks for one real review with provider `agy`. There
is no `agy` provider on this branch (C1 was skipped), so there is nothing to
run. For the record: `agy` is installed (1.5.18), it is signed in (the probe
in section 3 completed a model call), and `gemini-4-neon-high` is in
`agy models`.

No real review of this branch was run with any provider.

## 9. Pre-approved items used

| Pre-approval | Used | Detail |
|--------------|------|--------|
| `_planning` filing workaround | Yes | `MissionTracker` on root `_planning/missions` for filing, all state moves and both workpad entries |
| Exporting functions for tests | No | |
| Fixtures | Yes | `harness.js` options, `fake-reviewer.js` schema logging |
| Fixing header comments the change made false | Yes | Header and `--help` text of `codex-review.js`; header of `fake-reviewer.js` |
| Reversing a test that encodes behaviour an AC changes | No | |

## 10. Deviations and interpretations

**D1. C1 skipped on a conflict its skip clause does not name exactly.** The
clause is triggered when "stdin stream-json cannot be combined with
`--json-schema`". Those two do combine. What fails is stdin stream-json
with `--output-format json`, which C1 also specifies. I had three options:
stop the mission (an AC cannot be met as written), change the output format
and build the adapter, or skip C1 and continue. I skipped: the clause shows
that a CLI incompatibility in C1 was meant to drop C1 and not block C2 to
C4, and building on different arguments would have meant choosing the
reviewer's invocation and envelope myself. If you would rather have had a
full stop here, nothing in C2 to C4 depends on C1.

**D2. 3.9.0 release prep was done without the agy provider.** P2 says to
update the docs "for agy and --contract". The docs cover `--contract` only;
the CHANGELOG and the ARCHITECTURE row say the agy provider was not built
and why. The version bump is its own commit (`0312370`) if you want to hold
the release.

**D3. Two real `agy` runs were made.** The mission asks for `--help` and
`models`. I also ran the two probes in section 3: one that failed before any
model call, and one small model call. Both ran in an empty scratch
directory outside the repository.

**D4. `contract_source` has a third value, `mixed`.** C2 names two sources.
The two files are resolved one by one, so a base that tracks only one of
them pins that one; the record then says `mixed`. The alternative, treating
the pair as a unit, would let a branch change a tracked template because
the schema happens to be untracked.

**D5. `--contract` accepts `base` as well as `working-tree`.** `base` is the
default written out. Any other value is refused with exit 1 and a JSON line
`{ "error": true, "refused": "contract", ... }`.

**D6. A broken base schema refuses the run.** A schema that is tracked at
the base and is not valid JSON exits 1; it does not fall back to the
branch's copy. Same choice as M-0012 D4 for the config.

**D7. `contract_source` also goes into the mission verification log
entry**, beside the M-0012 provenance fields.

**D8. Tests for C3 and C4 read repository files.** "Every AC: regression
test" was applied to the two documentation ACs as well.
`claude-md-rules.test.js` reads `CLAUDE.md`; `mission-closeout.test.js`
reads `_planning/missions` and passes with a notice where that tree is
absent. Both are in `npm test` and neither ships. "Fake binaries" does not
apply to them.

**D9. C2 is two commits.** `d2cfca1` is C2; `37aa6b9` is a fix to it made
after the automated security review (section 11). C1 to C4 are otherwise
one commit each, plus one for filing and one for release prep.

**D10. PR opened before this report was committed.** P4 lists the report
before the PR, but the report has to carry the PR number. The branch was
pushed and PR #31 opened at `0312370`; this report is the next commit.

**D11. CHANGELOG has a "Not done" block.** The 3.8.0 format has no such
heading. I added "Not done — M-0013 C1" so the skipped provider is in the
release notes and not only here. The entry is dated 2026-12-04 (local
date); the tracker stamps UTC, so the mission file says 2026-12-05.

**D12. The M-0013 mission file keeps C1 as an unticked item** with a
"SKIPPED" note under it, and the mission is in `review` with that item
open.

## 11. Automated security review of `d2cfca1`

A background security review ran on the C2 commit and raised two points.

1. **Temporary schema file in a predictable location** (medium). Valid.
   Fixed in `37aa6b9`: the copy goes into an `mkdtemp` directory, is
   created with `wx` and mode `0600`, and the directory is removed after
   the call. The reviewer's `--output-last-message` file
   (`codex-review-<pid>.json` in the temp directory) has the same pattern
   and predates this mission; I did not change it.
2. **`--contract` lets the caller bypass the base contract** (medium). Not
   changed: C2 asks for this flag. The trade-off is real and is now written
   down: a review run with `--contract working-tree` uses the branch's own
   template and schema, nothing refuses it, and it still counts toward
   `codex.required`. The only trace is `contract_source` on the record. The
   review suggested either a trusted channel for the override or treating
   non-`base` records as non-authoritative when the base tracks the files.
   Both are design changes beyond C2 and need a ruling.

## 12. Known limits and open questions for the maintainer

1. **agy adapter.** Whether to build it on
   `--input-format stream-json --output-format stream-json`, reading the
   last `result` line. Section 3 lists what the probe showed, including the
   `permission_mode` and tool-list observations.
2. **`--contract working-tree` is not gated** (section 11, point 2).
3. **`codex-review-loop.js` does not forward `--contract`.** The loop always
   uses the default. Left out of scope.
4. **The diff base is still not trusted.** M-0012 known limit 1 applies to
   the contract as it does to the settings: without `--base`, `diff_base`
   comes from the working-tree config, and the merge-base follows it.
5. **This repository's own `.gitignore` ignores both contract files** under
   `.dos-apes/`, so a review of this repository reads them from the working
   tree (`contract_source: "working-tree"`). C2 protects projects that
   track them.
6. **Windows `.cmd` shim and the temp path.** A base schema is passed to
   Codex as a path under the temp directory. M-0012's H2 refusal for paths
   containing `& | < > ^ % ! ( )` now applies to that path as well as to the
   output file.
7. **Line endings.** A file read from the base is the committed blob. With
   `core.autocrlf` it can differ from the working-tree copy in line endings
   only; `prompt_chars` would differ accordingly.
8. **Platform.** Everything was run on Windows 11 only.
