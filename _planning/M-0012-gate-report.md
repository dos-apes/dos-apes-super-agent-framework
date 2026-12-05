# M-0012 gate report

L8 runner hardening, provider seam, Copilot CLI adapter. Target 3.8.0.

- Branch: `feat/m-0012-l8-runner-hardening-provider-seam-copilot-cli-adapter`
- Worktree: `.worktrees/M-0012`, cut from `origin/main` at `3fbc93b`
- Implementation commit: `7a49e56`
- Pull request: #30
- Mission file: `_planning/missions/review/M-0012-l8-runner-hardening-provider-seam-copilot-cli-adapter.md` (state `review`)
- Not merged, not pushed to main, not tagged, not published.

This report covers both stop gates in one document. The stop gates were
waived as stopping points by the overrides; Phase 1 ran before Phase 2.

## 1. Result

| Item | Result |
|------|--------|
| `npm test` | 522 passed, 0 failed, exit 0 (local, Windows 11, Node v24.19.0) |
| New tests | 92: `codex-review-hardening.test.js` 43, `codex-review-providers.test.js` 49 |
| Red before the change | 87 of the 92 failed against the 3.7.0 runner (section 4) |
| `npm pack --dry-run` | 92 files; `codex-providers.js` shipped; no tests, fixtures or `_planning` |
| Copilot smoke | Ran once: verdict `accept` (confidence 0.78), 1 finding (0 critical, 0 high, 1 medium, 0 low), 105 s |
| ACs met as written | H1 to H6, A1 to A7 |

## 2. P0 and P1

- P0: `git fetch origin` ran first. Local `main` == `origin/main` ==
  `3fbc93b3ffef26775dc94526928acc4f1f150531`, tree clean.
- P1: worktree created with
  `git worktree add -b <branch> .worktrees/M-0012 origin/main`, then
  `git branch --unset-upstream`. Mission filed inside it with
  `MissionTracker.createMission` on root `_planning/missions`; it returned
  `M-0012`. The ACs were written into the file and `required_levels`
  set to `[L0, L1, L2]`. Every new file was `git add`-ed when created.

## 3. Files

| File | Change |
|------|--------|
| `framework/scripts/codex-review.js` | Runner: stdin-only prompt, settings resolution from base, validation, failure classification, narrowed retry, shared validator, provenance fields, provider dispatch |
| `framework/scripts/codex-providers.js` | New. Adapter interface, `codex` and `copilot` adapters, binary resolution, spawn helper, readiness cache |
| `framework/scripts/codex-check.js` | `--model <id>`; model-token check (exit 5); cache entry stamped `provider: "codex"` |
| `framework/scripts/codex-review-hardening.test.js` | New. H1 to H6 |
| `framework/scripts/codex-review-providers.test.js` | New. A1 to A7 |
| `framework/scripts/fixtures/codex-review/fake-reviewer.js` | New. Fake reviewer binary |
| `framework/scripts/fixtures/codex-review/harness.js` | New. Fixture project builder and runner |
| `framework/templates/codex-review-config.json` | `"provider": "codex"` |
| `framework/templates/codex-review-config.README.md` | Provider key, settings-from-base, records, failure kinds, cache, exit code 5 |
| `framework/skills/cross-model-review.md` | Reviewer identity and comparability section |
| `framework/commands/apes-codex-review.md` | Provider section, prerequisites, failure envelope |
| `README.md`, `ARCHITECTURE.md` | Provider bullet, tree entries, L8 property rows, 3.8.0 version row |
| `CHANGELOG.md` | `[3.8.0]` entry |
| `package.json` | 3.8.0; `codex-providers.js` in `files`; two test files in `test:lib` |

`codex-review-loop.js`, `codex-config.js`, `codex-envelope.js` and
`bin/cli.js` are unchanged.

## 4. Per-AC evidence

"Red" is the count of that AC's tests that failed when the test file was run
against the unmodified 3.7.0 `codex-review.js` (before any change to it).
"Green" is the count passing on `7a49e56`. Tests run the real
`codex-review.js` in a throwaway git project with a fake reviewer on PATH;
the harness drops every PATH directory that holds a real `codex` or
`copilot`, so no real CLI is called.

How to read the red numbers: the integration tests are red on behaviour (the
3.7.0 runner did the wrong thing). The unit tests of newly exported functions
(`classifyReviewerFailure`, `findShellUnsafeArg`, `validateReview`, the
adapters) are red because the function did not exist. Five tests passed
before the change; each is a compatibility check of behaviour that was
already right and had to stay right. They are listed per AC.

### Phase 1

| AC | Code | Tests (group in `codex-review-hardening.test.js`) | Red | Green |
|----|------|------|-----|-------|
| H1 | `codex-review.js` `invokeReviewer`; `codex-providers.js` `codex.buildArgs`, `spawnBinary` | "H1 - the prompt goes on stdin for every invocation": small prompt on stdin and in no argument; large prompt same path | 1 of 2 | 2 of 2 |
| H2 | `codex-review.js` `validateReviewerSettings`; `codex-providers.js` `findShellUnsafeArg`, `spawnBinary`; `codex-check.js` | "H2 - settings are validated; shell arguments are refused when unsafe": hostile `model`, `reasoning_effort`, `sandbox`, `provider` each refuse and name the field with zero reviewer spawns; non-string model; diff containing `& \| < > ^ % ! ( )` reaches stdin byte-exact; `findShellUnsafeArg` per character; `.cmd`-shim refusal (Windows only) | 8 of 8 | 8 of 8 |
| H3 | `codex-review.js` `classifyReviewerFailure`, `failReview`, `REVIEWER_MAX_BUFFER` | "H3 - failures are classified into a machine-readable kind": 8 classifier unit tests; timeout with observed duration; 2 MiB stderr survives; 66 MiB flood is `terminated` and names maxBuffer; `nonzero_exit`; `input_too_large`; `launch_failed`; `invalid_output` | 15 of 15 | 15 of 15 |
| H4 | `codex-review.js` `isReasoningEffortRejection` | "H4 - the effort retry fires only on a genuine rejection": non-vacuity test (verbatim pre-M-0012 predicate returns `true` on an argv echo, new one `false`); same-line rule; different-line rule; rejection word alone; never with error or signal; argv-echo reviewer invoked once; timed-out reviewer never retried | 7 of 8 | 8 of 8 |
| H5 | `codex-review.js` `invokeReviewer` (`effort_used`, `forbidDowngrade`), `main` | "H5 - effort_used is recorded; codex.required forbids the downgrade": normal run records configured effort; genuine rejection retries and records `cli-default`; `codex.required: true` exits 1 after one invocation, no record; `required: false` still retries | 4 of 4 | 4 of 4 |
| H6 | `codex-review.js` `resolveReviewerSettings`, `readConfigAtRevision`, `validateReviewerSettings` | "H6 - reviewer settings come from the base revision": branch edits its config, base model and effort used, `settings_source: "base"`; untracked config gives `"working-tree"`; non-read-only sandbox refused in working tree and at base; always `--sandbox read-only`; unparseable base config refuses | 5 of 6 | 6 of 6 |

Passed before the change (Phase 1): "a large prompt takes the same path"
(3.7.0 already used stdin above the threshold), "a timed-out reviewer is
never retried", "the reviewer is always spawned with --sandbox read-only".

### Phase 2

| AC | Code | Tests (group in `codex-review-providers.test.js`) | Red | Green |
|----|------|------|-----|-------|
| A1 | `codex-providers.js` `getProvider`; `codex-review.js` `validateReviewerSettings`, `DEFAULT_CONFIG.provider` | "A1 - provider is an explicit config key": no key gives codex even with a copilot-looking model name; `"copilot"` runs copilot; `gemini`, `Codex`, `COPILOT` refuse | 5 of 5 | 5 of 5 |
| A2 | `codex-providers.js` (interface, `codex` adapter, `resolveBinary`) | "A2 - one adapter interface per provider": interface shape for both; codex `buildArgs` exact; `preparePrompt` identity; `readReview` reads the out file; Windows `.exe` over `.cmd`; POSIX resolution; every module `codex-review.js` requires is in `package.json` `files` | 7 of 7 | 7 of 7 |
| A3 | `codex-providers.js` `copilot` adapter | "A3 - Copilot adapter": exact args; schema fence plus sentence; whole-text, first-fence, untagged CRLF fence, brace scan, fall-through, nothing parseable; end to end argv and stdin; unparseable reply is `invalid_output`; never retried | 11 of 11 | 11 of 11 |
| A4 | `codex-review.js` `validateReview` | "A4 - one validator for every provider": conforming review; each missing top-level key; verdict enum; findings array; each required finding key by index; non-object; codex out-of-enum verdict and copilot missing finding key are `invalid_output`, one invocation, no record | 8 of 8 | 8 of 8 |
| A5 | `codex-providers.js` `checkReady` (both), `readReadinessCache`, `writeReadinessCache`; `codex-check.js` | "A5 - readiness check per provider, cache keyed by provider+model": copilot probe then cache write; fresh cache skips probe; codex entry does not satisfy copilot; other model does not; copilot entry does not satisfy codex; legacy entry satisfies codex; `--version` failing skips with no cache; binary missing skips; `codex-check.js` stamps provider and honours `--model`; `codex-check.js` refuses a hostile model with exit 5 and zero spawns | 9 of 10 | 10 of 10 |
| A6 | `codex-review.js` `main` (record assembly), `logMissionVerification` | "A6 - every review record says what produced it": codex record and stdout envelope carry all six; copilot record with `settings_source: "base"` and `prompt_chars` equal to the stdin length; verdict fields survive | 2 of 3 | 3 of 3 |
| A7 | Docs listed in section 3 | "A7 - docs state the provider key and the comparability rule": template; README; skill; command; CHANGELOG | 5 of 5 | 5 of 5 |

Passed before the change (Phase 2): "a pre-M-0012 cache entry (no provider
key) still satisfies codex", "the reviewer's own verdict fields survive
alongside the provenance fields".

Totals: Phase 1 red 40 of 43, green 43 of 43. Phase 2 red 47 of 49, green
49 of 49.

One Phase 1 test is Windows-only (the `.cmd`-shim refusal), so the hardening
suite has 42 tests on other platforms. The suite has only been run on
Windows; the POSIX path of the harness (a `sh` shim) is untested by me.

## 5. `npm test`

Final run on the committed tree: exit 0.

| Suite | Passed | Failed |
|-------|--------|--------|
| `mission-parser.test.js` | 49 | 0 |
| `mission-tracker.test.js` | 92 | 0 |
| `codex-review.test.js` | 27 | 0 |
| `codex-review-hardening.test.js` (new) | 43 | 0 |
| `codex-review-providers.test.js` (new) | 49 | 0 |
| `codex-review-loop.test.js` | 30 | 0 |
| `codex-review-cwd-equivalence.test.js` | 9 | 0 |
| `codex-config.test.js` | 20 | 0 |
| `evidence-packet.test.js` | 4 | 0 |
| `guard-forbidden-commands.test.js` | 54 | 0 |
| `guard-main-branch.test.js` | 10 | 0 |
| `allowed-tools-guard.test.js` | 108 | 0 |
| `bin/cli.test.js` | 27 | 0 |
| **Total** | **522** | **0** |

3.7.0 measured 430; 430 + 92 = 522. No existing test was edited, removed or
reversed. Wall time about 1 min 50 s, of which the two new suites are about
45 s (they spawn real processes, including a 66 MiB flood and two timeouts).

## 6. `npm pack --dry-run`

- 92 files (3.7.0 packed 91). The one addition is
  `framework/scripts/codex-providers.js`. `package.json` `files` went from 53
  to 54 entries.
- Shipped under `framework/scripts/codex*`: `codex-check.js`,
  `codex-config.js`, `codex-envelope.js`, `codex-providers.js`,
  `codex-review-loop.js`, `codex-review.js`.
- Excluded, verified absent from the pack list: every `*.test.js` (including
  the two new ones), `framework/scripts/fixtures/` (including
  `fake-reviewer.js` and `harness.js`), `_planning/`.
- Packed size 244,796 bytes; unpacked 803,876 bytes.
- A new test (A2, "every module codex-review.js requires from framework/
  ships in the npm package") fails the suite if a module the runner requires
  is missing from `files`.

## 7. Smoke

One real review, run once, after `npm test` was green and `7a49e56` was
committed.

- Reviewer: provider `copilot`, model `mai-code-2`, effort `medium`.
  GitHub Copilot CLI 1.0.115, installed as an npm `.cmd` shim, so this was
  a shell spawn on Windows.
- Subject: this branch at `7a49e56` against `main` at `3fbc93b`
  (16 files, +2809 / -244).
- Where: a scratch clone outside the repository, so the main checkout's own
  `.dos-apes/codex-review-config.json` was not touched. The clone got the
  shipped prompt template and schema and a config with `enabled: true`,
  `provider: "copilot"`, `model: "mai-code-2"`,
  `reasoning_effort: "medium"`, `timeout_seconds: 900`, no `skip_paths`.
  The runner was the worktree's `framework/scripts/codex-review.js`,
  invoked as `--base main --out smoke-review.json`, no `--mission`.
- Exit code 0. Nothing on stderr.
- Elapsed: 105 s wall clock for the whole run (readiness probe, review,
  record write).

Result:

| Field | Value |
|-------|-------|
| verdict | `accept` |
| confidence | 0.78 |
| findings | 1 total: 0 critical, 0 high, 1 medium, 0 low |
| provider | `copilot` |
| model | `mai-code-2` |
| effort_used | `medium` |
| settings_source | `working-tree` (the config is untracked in the clone) |
| base_sha | `3fbc93b3ffef26775dc94526928acc4f1f150531` |
| prompt_chars | 183610 |

Reviewer's summary: "The change is substantially sound, with one medium-risk gap in shared output validation that can admit malformed Copilot reviews."

Finding, listed and not acted on:

1. **medium / correctness**, `framework/scripts/codex-review.js` lines 585-614.
   The shared validator checks only key presence, verdict membership, and that findings is an array. Because the Copilot adapter lacks native --output-schema enforcement, malformed values such as string confidence, out-of-range confidence, invalid severity/category, non-string summary, or malformed line_range are accepted and persisted; invalid severities can also evade the review loop's severity gate.
   Suggested fix from the reviewer: Validate the remaining declared schema constraints, at minimum confidence number/range, summary string, finding enum/string fields, and line_range start/end integers, or use a JSON Schema implementation compatible with the existing zero-dependency constraint.

What the smoke does and does not show. It shows the Copilot path works end
to end against the real CLI: `copilot --version` readiness, the exact
argument list through `cmd.exe`, a 183,610-character prompt on stdin, a
reply the lenient parser and the shared validator accepted, the six
provenance fields on the record, and a cache entry written for
`copilot` + `mai-code-2`. It is one run of one model at one effort on one
machine. It says nothing about the Codex path against the real Codex CLI,
which was not run; that path is covered by the fake-binary tests only.

The finding is about A4's validator checking presence and not value types.
A4 as written asks for required keys, the verdict enum, findings being an
array, and the schema's required keys per finding; value-type checks are
beyond it. Left for a maintainer ruling.

## 8. Pre-approved items used

| Pre-approval | Used | Detail |
|--------------|------|--------|
| `_planning` mission-filing workaround | Yes | `MissionTracker` constructed with root `_planning/missions` (the default `.planning/` is gitignored here). Filing, both state moves and the workpad entry went through the tracker |
| Exporting a function for tests | Yes | `codex-review.js` now also exports `classifyReviewerFailure`, `isReasoningEffortRejection`, `findShellUnsafeArg`, `validateReviewerSettings`, `validateReview` |
| Fixture files under `fixtures/` | Yes | `framework/scripts/fixtures/codex-review/fake-reviewer.js`, `harness.js` |
| Updating header comments the change made false | Yes | Headers of `codex-review.js` and `codex-check.js`; the "Cross-platform stdin" row in ARCHITECTURE |
| Reversing an existing test that encodes behaviour an AC changes | No | Not needed. See deviation D2 for the one existing test that went red during the work and how it was kept green without editing it |

## 9. Deviations and interpretations

Each of these is a place where the ACs left a choice or I went past their
letter. The conservative option was taken in each case.

**D1. Both phases are in one implementation commit.** The Phase 1 patch
failed to apply on the first attempt (line endings), and I then landed the
runner changes for both phases in one pass. Order of work was still Phase 1
tests, Phase 2 tests, implementation. Both test files were run red against
the untouched 3.7.0 runner before any change to it. There is no commit that
holds Phase 1 alone.

**D2. Gate order kept as in 3.7.0.** Resolving settings from the base needs
the merge-base, which 3.7.0 only needed at the diff. My first version moved
the readiness check after the diff; that turned the existing
`codex-config.test.js` test "enabled: true → proceeds to the capability gate"
red, because its fixture has no `main`. I did not reverse the test. The
runner now resolves settings before the readiness gate, and when there is no
merge-base it uses the working-tree settings for the readiness gate only; the
diff that follows needs the same merge-base and fails, so no review runs on
unresolved settings (and a guard exits 1 if it ever would).
Net ordering change versus 3.7.0: settings validation now precedes the diff,
so a refused config exits 1 even when the diff is empty (it used to skip with
`no changes`).

**D3. Which keys count as "reviewer settings" (H6).** I took `provider`,
`model`, `reasoning_effort`, `sandbox`, `timeout_seconds` and `skip_paths`
from the base as one block. `enabled`, `diff_base`, `max_iterations` and
`loop_on_severity` still come from the working tree. Consequence: a branch
can still switch its own L8 off (`enabled: false`); `codex.required` is the
existing control for that.

**D4. A base config that is tracked but broken refuses the run (exit 1).**
H6 says what to do when the file does not exist at the base, not when it
exists and is not a JSON object. I refuse instead of falling back to the
branch's copy.

**D5. `input_too_large` detection (H3).** With the prompt on stdin, the OS
errors (`E2BIG`, `ENAMETOOLONG`) are close to unreachable. I also classify a
non-zero exit whose output matches one of six phrases
(`context_length_exceeded`, "maximum context length", "exceeds the context
window", "prompt/input is too long/large", "command line is too long",
"argument list too long"). These phrases are my guess at what reviewers
print; none was observed from a real CLI.

**D6. `launch_failed` without spawning.** When no binary is found on PATH the
runner reports `launch_failed` directly. On Windows the old fallback spawned
the bare name through `cmd.exe`, which reports a missing command as exit 1
and would have been classified `nonzero_exit`.

**D7. H5 failure kind.** A refused downgrade on a `codex.required` mission is
reported as kind `nonzero_exit` (the reviewer did exit non-zero) with a
message naming `codex.required`. I did not add a seventh kind. A
`codex.required` value that is present and not a boolean counts as required
(fails closed, as in M-0011 AC-6).

**D8. Refusals are not failure kinds.** A refused setting or argument exits 1
with `{ "error": true, "refused": "<field>", "message": ... }` on stdout,
without a `kind`. The six kinds stay reserved for reviewer failures.

**D9. Failure envelope on stdout.** "Return a machine-readable kind" is
implemented as one JSON line on stdout at exit 1. Stdout was empty on failure
before. `/apes-verify` branches on the exit code first, so its behaviour is
unchanged; `codex-review-loop.js` reports the stderr line, which now carries
`[kind]`.

**D10. `codex-check.js` was changed (A5 says codex "keeps" it).** It is still
the Codex readiness check. Three additions: `--model <id>` so the runner can
check the model it resolved from the base; a model-token check that exits 5
before anything is spawned (the script passes the model through `cmd.exe` on
Windows, and it reads the working-tree config when run directly by
`/apes-codex-review --enable`); `provider: "codex"` in the cache entry.

**D11. Effort retry is Codex-only.** The retry is tied to the
`model_reasoning_effort` key by H4, so only the Codex adapter declares it.
Copilot is never retried.

**D12. Validator and schema file (A4).** The required keys are read from
`.dos-apes/codex-review-schema.json`. If the schema declares no top-level
`required`, the four keys 3.7.0 checked are used; if it declares no
per-finding `required`, no per-finding keys are demanded. The schema file
must now parse as JSON (exit 1 otherwise); 3.7.0 only checked it existed.

**D13. Adapter interface has one method beyond A2's list.** `checkReady`
(A5's readiness check) lives on the adapter, and the Codex adapter declares
`effortRejectionKey`. `readReview` keeps the single `spawnResult` argument;
the output-file path travels on it as `spawnResult.outFile`.

**D14. Readiness cache holds one entry.** Keyed by provider and model as A5
requires, but it is still one entry in one file: switching provider or model
overwrites it and the next switch back re-verifies.

**D15. CHANGELOG lead.** Written in the 3.7.0 format with the behaviour
changes named. I left out the 3.7.0 "Published under `latest`" paragraph:
the dist-tag is the maintainer's decision and nothing has been published.
The entry is dated 2026-12-04 (local date); the mission file's `created` is
2026-12-05 because the tracker stamps UTC.

**D16. Extra docs.** A7 names four documents. I also updated `README.md`
(one bullet, three tree lines) and the L8 section of `ARCHITECTURE.md`,
because both described the positional-prompt behaviour or the model-keyed
cache that this mission removed.

**D17. Mission state moves.** `todo → doing → review` were made back to back
through `moveMissionState` and committed together, so git history shows the
file added directly under `review/`.

## 10. Known limits and open questions for the maintainer

1. **The diff base is not itself trusted.** `--base` falls back to
   `diff_base` from the working-tree config. In a project that tracks the
   config, a branch could set `diff_base` to a ref it controls, and the
   merge-base (and so the "base" settings) would then be a commit of its own.
   The framework's own commands pass `--base main` explicitly, which avoids
   this. An automated security review of the commit flagged the same point.
   H6 fixes the mechanism as the merge-base, so I did not change it. A
   ruling is needed if `diff_base` should also be read from a trusted place.
2. **Windows paths with parentheses.** With a `.cmd`-shim reviewer (the npm
   install of both CLIs), H2 refuses a run whose project or temp path
   contains `( ) & % !` and so on, because the schema path and the output
   file are arguments. This is H2 as written; it will refuse users under
   paths like `C:\Users\Name (Work)\`.
3. **Timeout under a `.cmd` shim.** `spawnSync` kills `cmd.exe`, not the
   reviewer process underneath it. Classification and the observed duration
   are correct in the tests, but the real reviewer process may outlive the
   kill. Pre-existing; not addressed.
4. **Copilot readiness is shallow.** `copilot --version` proves the binary
   runs. It does not prove sign-in or that the model exists; both surface as
   a failed review.
5. **Copilot flags are taken from the mission text.** I did not verify them
   against Copilot CLI documentation; the smoke in section 7 is the only
   evidence of how the real CLI treats them.
6. **A prompt echoed in failure output can trip the retry.** If a reviewer
   exits non-zero and its output contains a line with both
   `model_reasoning_effort` and a rejection word for an unrelated reason (for
   example it echoes a diff of this very repository), H4's predicate matches.
   The cost is one retry, or a failure on a `codex.required` mission.
7. **Observation outside scope, not changed:**
   `codex-review-cwd-equivalence.test.js` "Loop forwarding" copies only
   `codex-review.js` into its fixture. `codex-review.js` already required
   `./codex-config.js` before this mission, so in that fixture the script
   dies on a missing module and the test's "exits non-zero" assertion passes
   for that reason rather than because the doing-guard fired. This mission
   adds a second missing module (`codex-providers.js`) to the same fixture;
   the test's outcome is unchanged. It was vacuous before and still is.
8. **Out-of-scope items were not started:** agy adapter, renaming codex,
   findings caps, slicing, the prompt/schema source, dependency enforcement.

## 11. Commit message (as committed, ASCII)

Subject: `M-0012: L8 runner hardening, provider seam, Copilot CLI adapter (3.8.0)`

The body lists H1 to H6, A1 to A7, the release prep and the test counts; see
`git show 7a49e56`.

## Addendum: fix pass

Follow-up to the first gate, on the same branch and PR (#30). Items F1 to
F4. Same overrides as before: committed and pushed to the PR branch; not
merged, tagged or published. Sections 1 to 11 above describe the tree at
`7a49e56` and are left as written; where this addendum differs, it wins. In
particular the `npm test` total is now 549, and deviation D12 and the smoke
finding in section 7 are answered by F1.

### Result

| Item | Result |
|------|--------|
| `npm test` | 549 passed, 0 failed, exit 0 (local, Windows 11, Node v24.19.0) |
| New tests in this pass | 27, all in `codex-review-providers.test.js` (49 → 76) |
| Tests changed | 1: "Loop forwarding" in `codex-review-cwd-equivalence.test.js` (strengthened, not reversed) |
| `npm pack --dry-run` | 92 files, unchanged; no tests or fixtures |

### F1: validateReview enforces values

Code: `framework/scripts/codex-review.js`, new `checkAgainstSchema` and a
rewritten `validateReview`. Nothing provider-specific: the one validator
still runs after `readReview` for every provider.

- Constraints are read from `.dos-apes/codex-review-schema.json` for the
  declared properties: `type` (a name or a list of names), `enum`,
  `minimum`, `maximum`, `required`. It recurses through `properties` and
  `items`, so it covers the top level, each finding, and `line_range`.
- Every other schema keyword is ignored. Tested with `pattern`, `maxLength`,
  `maxItems`, an `x-vendor` key and `additionalProperties`.
- `line_range.start <= line_range.end` is checked in addition, whatever the
  schema says.
- A violation returns a message naming the path (for example
  `findings[1].severity`); the runner reports it as `invalid_output`, exit 1,
  no record, no retry.

Tests: group "F1 — validateReview enforces the schema's value constraints",
27 tests.

| Case from the item | Test | Red before | Green after |
|--------------------|------|-----------|-------------|
| severity "HIGH" | `rejects severity "HIGH" (enum is case-sensitive)`; end to end for codex and copilot | failed | pass |
| severity "blocker" | `rejects severity "blocker" (not in the enum)` | failed | pass |
| confidence as a string | `rejects confidence as a string`; end to end for codex and copilot | failed | pass |
| confidence out of range | `rejects confidence above the maximum`, `... below the minimum` | failed | pass |
| non-string summary | `rejects non-string summary` | failed | pass |
| line_range with a string | `rejects line_range.start as a string` | failed | pass |
| start > end | `rejects line_range.start > line_range.end`; end to end for codex and copilot | failed | pass |
| valid review still passes, codex and copilot | `codex: a fully valid review with findings still passes`, `copilot: ...`, plus one unit test | passed | pass |

Red run, against the validator as committed in `7a49e56`: 23 of the 27
failed. The 4 that passed are the three "valid review still passes" tests
and "unknown schema keywords are ignored", all of which describe behaviour
the old validator already had. After the change: 27 of 27, and the file as a
whole 76 of 76.

Each of the six end-to-end tests (three violations for each provider)
asserts exit 1, kind `invalid_output`, exactly one reviewer invocation, and
no record file.

Beyond the cases listed in the item I added: category outside the enum,
non-integer `line_range.end`, `line_range.start` below the minimum,
`line_range` missing `end`, `line_range` not an object, non-string `file`,
`suggested_fix` of a type outside `string | null`, constraints following a
modified schema, and a bare schema.

### F2: "Loop forwarding" test

Code: `framework/scripts/codex-review-cwd-equivalence.test.js` only.

- `stageFrameworkScripts` now copies every sibling module `codex-review.js`
  requires. The list is derived from the script's own `require("./x.js")`
  calls (today `codex-config.js` and `codex-providers.js`), so a module added
  later is staged without editing the test.
- The test asserts the specific outcome: no "Cannot find module" on stderr;
  the required modules exist in the fixture; loop exit code 1; stderr
  contains `codex-review-loop: codex-review.js exited 2.`; stderr contains
  `mission M-0099 is in doing/ but the diff vs main is empty`; stdout is
  empty; no `"state":"skipped"`.

Red with the guard disabled. I disabled the doing-guard in a working copy of
`codex-review.js` (prefixed its condition with `false &&`), ran the suite,
and restored the file from a byte-compared backup; the disabled guard was
never staged.

| Test version | Guard enabled | Guard disabled |
|--------------|---------------|----------------|
| Old (as on `7a49e56`) | pass | **pass** (vacuous: the staged script crashed on a missing module either way) |
| New | pass | **fail**: "loop must exit 1 when the single-shot doing-guard fires", observed exit 0 with stdout `{"state":"skipped",...,"message":"no changes"}` |

With the guard disabled the three single-shot guard tests in the same file
failed too, as they should. Suite with the guard in place: 9 of 9.

### F3: docs

- `framework/templates/codex-review-config.README.md`: new "Known limits"
  section with the three items asked for: paths containing
  `& | < > ^ % ! ( )` under a Windows `.cmd` shim are refused; pass `--base`
  explicitly because `diff_base` is read from the working tree; Copilot
  readiness proves the binary runs, not sign-in or model access.
- `CHANGELOG.md`: a "Fixed — M-0012 fix pass" block under `[3.8.0]` with a
  line for F1 (and one each for F2 and F3).

### F4: npm test

Exit 0, 549 passed, 0 failed.

| Suite | Passed | Change from first gate |
|-------|--------|------------------------|
| `mission-parser.test.js` | 49 | |
| `mission-tracker.test.js` | 92 | |
| `codex-review.test.js` | 27 | |
| `codex-review-hardening.test.js` | 43 | |
| `codex-review-providers.test.js` | 76 | +27 (F1) |
| `codex-review-loop.test.js` | 30 | |
| `codex-review-cwd-equivalence.test.js` | 9 | 1 test strengthened (F2) |
| `codex-config.test.js` | 20 | |
| `evidence-packet.test.js` | 4 | |
| `guard-forbidden-commands.test.js` | 54 | |
| `guard-main-branch.test.js` | 10 | |
| `allowed-tools-guard.test.js` | 108 | |
| `bin/cli.test.js` | 27 | |
| **Total** | **549** | +27 |

### Deviations in this pass

**FD1. A floor is kept beside the schema.** F1 says to read the constraints
from the schema file. I kept three checks that do not depend on it: the four
default top-level keys when the schema declares no `required`, `verdict` in
`accept | revise | reject`, and `findings` being an array of objects. A
project whose schema file is minimal (the cwd-equivalence fixture uses
`{"type":"object"}`) would otherwise accept anything.

**FD2. `additionalProperties` is not enforced.** The shipped schema sets it
to `false`; F1 lists five keywords and says the rest are ignored, so an
extra key in a reviewer's output is still accepted and recorded.

**FD3. Type names outside JSON Schema's seven are ignored**, like any other
unknown content, instead of failing the review.

**FD4. Docs touched beyond the item.** Besides the "Known limits" section I
rewrote the README paragraph that described the validator (it said presence
only) and the "validated more strictly" bullet in the CHANGELOG lead, and
updated the CHANGELOG's measured test count to 549.

**FD5. The test keeps its old name** ("loop on doing/ mission with empty
diff exits non-zero and emits no skipped state") although it now asserts
exit 1 exactly.

### Not done in this pass

- No second smoke run. The F1 fix was prompted by the smoke finding, but the
  real Copilot CLI was not re-run against the new validator; the evidence is
  the fake-binary tests.
- Known limit 1 of section 10 (the diff base is not trusted) is documented by
  F3, not fixed.

### CodeQL alert (js/incomplete-sanitization, codex-providers.js quoteForCmd)

- Fix: a double quote in any shell argument now refuses the spawn (added to the H2 unsafe set; `quoteForCmd` also throws on one), a run of backslashes before the closing quote is doubled, the command path is always quoted, and `codex-check.js` imports `quoteForCmd` from `codex-providers.js` instead of keeping its own copy (`codex-providers.js` is still in `package.json` `files`; the packaging tests pass; pack is still 92 files).
- Tests: 7 new in `codex-review-hardening.test.js` (43 → 50), group "H2 — quoting for cmd.exe is complete"; 6 of the 7 were red before the fix, the seventh (a shim in a directory with a space, Windows-only) already passed because paths with spaces were quoted before.
- `npm test`: 556 passed, 0 failed. Deviation: the double-quote "zero spawns" test calls `spawnBinary` directly, because no setting or Windows path can carry a double quote into the runner's arguments end to end.
