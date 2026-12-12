# M-0020 gate report: review policy, escalation rules and delivery gate (4.4.0)

Branch `feat/m-0020-review-policy-escalation-delivery-gate`, from
`origin/main` at `a241335`. Not merged, not tagged, not published.

## Commits

| Part | Commit | Subject |
|---|---|---|
| K + Step 1 | `d511a32` | Close out M-0019 and file M-0020 |
| G0 | `79d0793` | Probe agy for Stop continue, PostToolUse and approval decisions |
| A | `d50dcca` | Keep review findings visible and add a blocking bar to the prompt |
| B | `b546db8` | Add review policy, escalation check and delegated adjudication |
| B (hardening) | `1250d52` | Harden Part B: guard review records and rulings, keep the ruling count |
| B (hardening) | `5816259` | Keep a copy of the delegate ruling count in the git directory |
| C | `1bcc4e7` | Add the delivery check, the done gate and the Stop gate |
| D | `e99c0bf` | Document how to allow the two mission commands in agy |
| E | `1b9fd8e` | Copy an evidence file once per sha256 and cap packet size |
| F | `0a6b73f` | Add the language setting to project config and new brain files |
| F (fix) | `5156b26` | Write the language line in agy-only installs |
| P + addendum | `0eaf76d` | Document 4.4.0, describe both runtimes and bump the version |
| C (test fix) | `f014494` | List the delivery Stop gate in the pinned hook commands |
| C (fix) | `02c3074` | Count the delivery wait from the end of the first check |
| P (fix) | `cc773b8` | Grant the cross-model-review skill the delegate command it runs |
| P (fix) | `264920f` | Expect cross-model-review among the split agy skills |
| P | `bf726bf` | Move M-0020 to review and file the gate report |
| B (fix, after the first push) | `ebba5f3` | Refuse a merge-base that is the head of an unmerged mission |
| B (fix, after the first push) | `bbf2a81` | Lift the base rule only for the head the merge record names |
| P | (this commit) | Update the gate report after the first CI run |

The brief says one commit per part. Part B has three, Part F has two and
Parts C and P have later fixes; see "Flagged", items 1, 2 and 17.

## G0: what agy does (measured, with limits)

Probe: `tools/agy-g0-probe.js`. Results: `_planning/M-0020-agy-g0-probe-win32.json`.
Verdicts come from sentinel files and hook logs, not from what the model said.

| Question | Result | Evidence |
|---|---|---|
| Does agy honor a Stop hook that answers `continue`? | Yes | The session ran a second turn and wrote the sentinel; two Stop events were logged |
| Is `continuationActive` true on the Stop after a `continue`? | No | It was `false` on the second Stop |
| Does a PostToolUse hook fire? | Yes | Logged for `write_file` and `run_command` |
| Does a hook's `allow`, `auto_approve` or `ask` change whether a command runs headless? | No difference | The command ran in all four cases, including with no hook |
| Does a deny win over an allow on the same call? | Yes | The command did not run with deny+allow or deny+auto_approve, in either order |

Limits:

- One machine: Windows 11 on arm64, agy 1.5.25, Node 24. Not measured on
  macOS or Linux in this mission.
- Headless only (`agy -p`). One attempt per case.
- A headless run never asks for approval, with or without a hook (also
  checked by hand with `--output-format stream-json`: no permission event).
  So approval prompts cannot be produced, and cannot be measured, this way.
  This contradicts the comment in `scripts/runtimes.js` that describes
  headless agy as prompting; I did not change that comment. See "Flagged",
  item 9.
- The interactive agy session, the IDE and the desktop app were not
  measured.

Consequences for the build:

- C4 ships for agy as well as Claude Code, because `continue` is honored.
- The gate keeps its own count per mission and does not read
  `continuationActive`, because that field was false after a continue.
- D ships as documentation only.

## Red-first evidence

| Part | Test file | First run (before the code) | Final |
|---|---|---|---|
| A | `framework/scripts/codex-review-findings.test.js` | Failed: the loop payload had no severity counts and the prompt had no "Blocking bar" section | 36 passed |
| B | `framework/scripts/review-policy.test.js` | `Cannot find module '../lib/review-policy.js'` | 61 passed |
| B (hardening) | same, plus `guard-evidence-files.test.js` | "deleting the ruling files does not give the budget back" failed; the guard suite was 48 passed, 6 failed | 61 passed; 54 passed |
| C | `framework/scripts/check-delivery.test.js` | 22 passed, 22 failed with the library written and the two scripts, the gate and the hook wiring absent | 44 passed |
| D | none | No code changed | n/a |
| E | `framework/scripts/evidence-size.test.js` | Did not run a test: requiring `evidence-packet.js` executed its `main()` and exited with the usage text, and `planEvidenceCopies` did not exist | 10 passed |
| F | `bin/cli.test.js` | 132 passed, 5 failed (the template, the three line cases, the install case) | 138 passed (137 before the agy-only test was added) |

Three places where the order was not strictly test-first:

- Part A: `lib/review-findings.js` was written before its tests.
- Part C: `lib/delivery.js` was written before `check-delivery.test.js`. The
  red run above is for the scripts, the done gate and the hook wiring.
- Part F: three of the five red failures were a missing `require` in the
  test group (`cli is not defined`), not the missing feature. After the
  feature was written those three still failed for that reason, and passed
  once the `require` was added. The agy-only fix (`5156b26`) was found by an
  install in a scratch directory, and its test was added with the fix.

## Tests on the final code

`npm test` on `264920f`: exit 0, 32 suites, no failures (the fifth attempt;
see "Flagged", item 17). Windows 11, Node 24.

| Suite | Result |
|---|---|
| mission-parser | 49 passed |
| mission-tracker | 92 passed |
| merge-provenance | 75 passed |
| integration-branch | 39 passed |
| review-target | 104 passed |
| codex-review | 27 passed |
| codex-review-hardening | 50 passed |
| codex-review-providers | 76 passed |
| codex-review-contract | 27 passed |
| codex-review-loop | 43 passed |
| codex-review-paths | 22 passed |
| codex-review-findings (new, A) | 36 passed |
| review-policy (new, B) | 61 passed |
| check-delivery (new, C) | 44 passed |
| codex-review-cwd-equivalence | 9 passed |
| codex-config | 20 passed |
| evidence-packet | 47 passed |
| evidence-size (new, E) | 10 passed |
| verify-run | 20 passed |
| guard-evidence-files | 54 passed |
| run-hook | 48 passed |
| runtimes | 10 passed |
| runtime-hook-adapter | 42 passed |
| guard-forbidden-commands | 54 passed |
| guard-main-branch | 10 passed |
| allowed-tools-guard | 108 passed |
| claude-md-rules | 4 passed |
| repo-ci | 10 passed |
| mission-closeout | 14 passed |
| mission-cli-adjudicate | 23 passed |
| check-pack-eol | 7 passed |
| bin/cli.test.js | 138 passed |

Tarball: `npm pack` at `264920f` built `dos-apes-super-agent-4.4.0.tgz`
with 108 files. Read from the archive: the eight new shipped files are
present (`lib/review-findings.js`, `lib/review-policy.js`, `lib/delivery.js`,
`scripts/escalation-check.js`, `scripts/adjudicate-delegate.js`,
`scripts/check-delivery.js`, `scripts/stop-delivery-gate.js`,
`templates/review-policy.json`); no test file or fixture; nothing under
`_planning/` or `tools/`; no file contains a CR byte; `package.json` says
4.4.0. `git ls-files --eol` shows no `w/crlf`. The tarball was deleted.

Not tested here: live agy with the new Stop gate; `check-delivery.js`
against live GitHub (the tests use a stubbed `gh` and a local bare remote);
a delegate run against a real model (the tests use the fake reviewer);
macOS and Linux (CI covers ubuntu).

## The always-escalate path list, and how it is derived

A mission must be seen by a person when its diff touches any of these,
whatever `review-policy.json` says:

1. Fixed in `lib/review-policy.js` (`FIXED_CONTROL_PATHS`):
   `.dos-apes/`, `.agents/hooks.json`, `.claude/settings.json`,
   `.claude/settings.local.json`.
2. Every file the installer wrote under `scripts/` and `lib/`. The installer
   writes that list to `.dos-apes/framework-files.json` on every install
   (`frameworkFileManifest` in `bin/cli.js`, which walks the same
   directories the installer copies). The check reads the copy committed at
   the merge-base. When there is none, it falls back to the `scripts/` and
   `lib/` files installed beside the running script.

An install from this checkout lists 93 files. That count includes the test
files and fixtures under `framework/scripts/`, which a checkout has and the
published package does not (`.npmignore`); an install from the package
lists fewer.

Then the policy's own `escalation.always_escalate_paths` is added:
`package.json`, `package-lock.json`, `.github/workflows/` by default.

Not in the list: `.claude/commands/`, `.claude/skills/`, `.agents/skills/`,
`CLAUDE.md`, `GEMINI.md`. See "Flagged", item 4.

## The Stop gate's exact trigger

Implemented once, in `lib/delivery.js` (`stopGate`), and called by
`scripts/stop-delivery-gate.js` (Claude Code) and by the `stop-review` mode
of `scripts/runtime-hook-adapter.js` (agy).

It holds a stop back only when all of these are true:

1. The checkout the session is in is on a named branch B (not a detached
   head).
2. A mission file in that checkout's `.planning/missions/review/` has
   `workspace.branch` equal to B and has no merge record.
3. The policy at that mission's merge-base was read from a file (not the
   built-in default) and sets `delivery.require_pushed` or
   `delivery.require_ci_green`.
4. The live check answers `not-pushed`, `ci-pending` or `ci-failed`.
5. It has asked fewer than 3 times for this mission.

It does not fire for a mission in `doing/`, `todo/`, `done/` or `canceled/`,
on the integration branch, for `delivered`, `no-remote` or `cannot-verify`,
or in a project with no policy file. On agy it is asked only when the turn
ended normally.

The cap: the count is kept in `<git-common-dir>/dos-apes/delivery-stop/<id>.json`,
outside the work tree. After the third ask the next stop goes through once
with "needs the owner" (a `systemMessage` and stderr under Claude Code;
stderr under agy), and later stops are silent. The count is removed when
the mission is delivered.

Limits: on agy the handler's deadline is 8 seconds in an existing
`hooks.json` (48 in a new one), and the gate lets the stop through when the
check does not answer in time. Any error lets the stop through. The gate
was tested with a stubbed `gh` and a local bare remote, not against live
agy or live GitHub.

## Part E finding: how one recording ends up in the tree several times

Traced with a scratch project (one 5,000-byte file saved under both
`screenshots/` and `verification/`):

1. The packet generator copied every file under `<state>/<id>/screenshots/`
   and `<state>/<id>/verification/` into `review/<id>/evidence/`. The
   original and the copy are both committed, so each recording is in the
   tree twice. Before this mission the copy was made for every file,
   identical or not.
2. The mission move carries the whole companion directory, packet included.
   When a mission goes back from `review` to `doing`, the packet moves to
   `doing/<id>/evidence/`. The next `generate` writes a new packet under
   `review/<id>/evidence/`, and the old one stays. The recording is then in
   the tree three or more times.
3. Two captures with the same bytes (a retry, or one recording saved in both
   directories) were each copied again.

git stores identical file content once, so these copies cost checkout and
packet size more than repository size. History grows when a re-run produces
different bytes under a new name: `verify-run.js` names each output
`<level>-<check>-<UTC stamp>.log`, so every run adds a file, and each one
used to be copied into the packet too.

What changed: cause 3 is removed (one copy per sha256), and the two caps
bound cause 1. Cause 2 is not changed. I also found that after step 2 the
move back to `review` is refused ("companion entry collides with
pre-existing destination ... evidence"). That is existing behavior on
`main`; see "Flagged", item 12.

## Schema version

No bump. `schema_version` stays 2. Every new field is optional:
`codex.findings_critical`, `findings_high`, `findings_medium`,
`findings_low`, `advisory_findings`; the top-level `delegated_adjudication`
block; the top-level `delegate_rulings` count. A mission file written by
4.3.0 validates unchanged.

## Upgrade notes

The full text is in `CHANGELOG.md`, "[4.4.0]", "Upgrading from 4.3.0". In short:

- A re-run of the installer adds the new `scripts/` and `lib/` files, the
  refreshed commands and skills, `.dos-apes/review-policy.json` if absent,
  and `.dos-apes/framework-files.json`.
- It leaves alone the brain files, `.claude/settings.json`,
  `.agents/hooks.json`, `project-config.json`, the reviewer config, prompt
  and schema, `verification.json`, `.planning/` and workflow files.
- By hand: paste the "Blocking bar" section into an existing prompt; add
  the Stop hook, the allow rules and the deny rules to an existing
  `.claude/settings.json`; optionally add `language`.
- The installed policy turns the delivery gate on (`require_pushed` and
  `require_ci_green` are `true`, as the brief's JSON has them). Once it is
  merged to the integration branch, `review -> done` needs a pushed branch,
  a pull request, green CI and a signed-in `gh`. The notes say this first.
- Delegate mode: set `adjudication.mode` to `"delegate"` and fill in
  `authorized_by` and `authorized_on`, on the integration branch.

## Addendum: runtime-neutral description

Requested by the maintainer during the run; folded into the Part P commit.

- README opening paragraph replaced with the given text, keeping the em
  dash. Both links answer 200: `docs.anthropic.com/en/docs/claude-code`
  redirects to `code.claude.com/docs/en/overview`, and
  `antigravity.google/docs` redirects to
  `antigravity.google/docs/getting-started/`.
- `package.json` description and ARCHITECTURE.md "What it does" now say the
  same. Keywords gained `gemini`, `antigravity`, `agy`.
- Nothing new is claimed for agy. The measured-surfaces paragraph is
  unchanged.

README sentences that said "Claude" where the runtime is meant:

| Where | Sentence | Action |
|---|---|---|
| How It Works | "It provides Claude Code with:" | Changed to "the agent runtime" |
| How It Works | "The platform (Claude Code Agent Teams + Tasks API) handles orchestration." | Changed: the platform handles orchestration, with Agent Teams and the Tasks API named as Claude Code's |
| Cross-Model Review | "the first model (Claude)" | Changed to "the one your runtime runs" |
| CLAUDE.md section | "Log mistakes so Claude doesn't repeat them" | Changed to "the agent" |
| Philosophy, Verify Everything | "Claude must prove its work ... If Claude can't verify it" | Changed to "the agent" |
| Quick Start, Build Something | "# Start Claude Code" | Left: the agy commands follow in the same section |
| Claude Desktop authoring workflow | "PRDs ... that Claude Code then executes against" | Left: wrong for an agy install, but the section is about Claude Desktop and I did not want to reword it without a ruling |
| Credits | "Claude Code Agent Teams" | Left: a credit, not a runtime claim |
| Hook Scripts, Windows, CI workflows, Troubleshooting | several "Claude Code ..." sentences | Left: each describes Claude Code's own behavior and is correct |

## Flagged rather than reconciled

1. **Part B is three commits, not one.** Two automated security reviews ran
   after the first commit. Each fix is its own commit.
2. **Part F is two commits.** The second fixes the agy-only install.
3. **A1 names `codex.findings_by_severity`.** The mission frontmatter
   serializer supports one level of nesting, and `codex` is already nested.
   The counts are stored as flat fields (`codex.findings_critical` and so
   on). The loop's JSON payload does carry `findings_by_severity`.
4. **Always-escalate paths differ from the brief's list.** Added:
   `.claude/settings.local.json` and the installed `lib/` files. Not added:
   commands, skills and brain files, which also steer agents but are not in
   the brief's enumeration.
5. **`privacy` category.** Added to the template schema and prompt so the
   default `finding_categories` can match. An existing project's schema
   does not have it until the owner adds it.
6. **No policy file means no delivery gate and owner mode**, so an
   upgraded project behaves as 4.3.0 until it commits a policy. The
   evidence caps apply to everyone (10 and 50 MB), policy file or not.
7. **Delegate rules I had to decide.** `accept` is recorded only for a
   `partial-success` review. Any disagreement about severity, in either
   direction, goes to the owner. `authorized_on` must be `YYYY-MM-DD`. A
   `delegate_rulings` field and a third copy of the count in the git
   directory were added after the security reviews; a count that cannot be
   read is treated as spent. The ruling file must be committed with the
   mission, or the done gate refuses on another machine.
8. **Delegated adjudication is not tamper-proof.** The file tools are
   denied on review records and ruling files. An agent with a shell can
   still write them. The docs say so. A fourth automated security review
   asked for the done gate to verify the ruling file's content, not only
   that it exists. Not done: the gate already re-checks the mode,
   `authorized_by`, the policy sha256 and the escalation rules; a forged
   record needs a shell to write the mission frontmatter and the ruling
   file, and the same shell could write any content the gate looked for.
   The count kept in the git directory cannot be required at the gate,
   because another clone does not have it.
9. **Headless agy never prompts**, which contradicts a comment in
   `scripts/runtimes.js`. Not changed.
10. **Loop behavior changes in Part A.** The accepted payload's
    `findings_count` is now the total of the final review (it was 0), and a
    workpad entry is written when an accepted review has follow-ups.
11. **Delivery check decisions.** "No pull request" is reported as
    `not-pushed`, not as a seventh result. `cannot-verify` exits 4. A pull
    request with no checks at all counts as delivered after a short grace
    period, with the reason stated. A merged pull request at the branch tip
    counts as pushed after the remote branch is deleted.
12. **A third security review flagged the delivery check** (after Part C):
    - The branch and the recorded tip come from the mission file. A forged
      `workspace.branch` could point the check at another branch. The
      recorded tip must now be a full SHA (`0a6b73f`). Beyond that the
      mission record is trusted here as it is by the merge gate.
    - "No remote" passes, as the brief rules. An agent that removes the
      remote passes the gate. Not changed; it is the brief's ruling.
    - `DOS_APES_GH` names the `gh` binary, as the reviewer seam does for its
      CLIs. Whoever controls the environment controls `PATH` as well, so I
      left it.
13. **Rejected missions cannot be resubmitted with a regenerated packet.**
    After `review -> doing`, a new packet and a move back to `review` is
    refused because `review/<id>/evidence` already exists. Existing
    behavior, found while tracing Part E. Not fixed: out of scope.
14. **The agy Stop handler's timeout** is 60 seconds in a new `hooks.json`
    (it was 10). The brief did not ask for this; the gate needs it.
15. **`gh` was added to the allowed-tools guard's executable list**, so the
    new `gh pr view` and `gh pr create` grants in `apes-build` have body
    evidence. `git push -u origin HEAD` is granted in the command's
    frontmatter; `settings.json` still has `Bash(git push *)` under `ask`.
16. **Full `npm test` ran on `264920f`**, not on the final commit. The final
    commit changes only files under `_planning/`. CI runs the suite on the
    final head. The tarball was built and inspected at `264920f` as well.
17. **Four full `npm test` attempts failed before one passed.** `npm test`
    is a chain that stops at the first failing suite, so each attempt showed
    one failure. All four were mine, and three come from committing a part
    without running every suite it could affect.
    - On `0eaf76d`: `run-hook.test.js`, "every other hook command is
      unchanged". It pins every hook command in `settings.json`, and the new
      Stop command was not in its list. Fixed in `f014494` (the test's list).
    - On `f014494`: `check-delivery.test.js`, "--wait stops at its cap and
      reports CI pending" ("it did not poll"). The same test had passed in
      four earlier runs. Cause: `waitForDelivery` set its deadline before
      the first check, and with the machine under load the first check took
      longer than the 1-second wait, so nothing was polled. A defect in the
      code, not only in the test. Fixed in `02c3074`: the wait is counted
      from the end of the first check. The suite then passed three times in
      a row.
    - On `02c3074`: `allowed-tools-guard.test.js`. The cross-model-review
      skill's new text tells the agent to run `adjudicate-delegate.js`, and
      the skill's frontmatter did not grant it. Fixed in `cc773b8` (the
      grant).
    - On `cc773b8` (suites run one by one, not as a chain):
      `bin/cli.test.js`, "a skill is split exactly when ...". It pins the
      list of split agy skills; `cross-model-review` is now split, as the
      brief expected. Fixed in `264920f` (the pinned list and a comment).

## After the first push

The branch was pushed and pull request #38 opened at the mission-move
commit. Two things came back, and both changed code.

**1. A real hole in the base pinning (fifth automated security review).**
The integration branch's name is read from `.dos-apes/project-config.json`
in the checkout. A mission branch that named itself there got a merge-base
equal to its own head: an empty diff, and the policy read from its own
copy. I reproduced it in a scratch project before changing anything:

| Case | `escalation-check.js` before the fix |
|---|---|
| Branch turns delegate mode on in its own policy | exit 3, must escalate (correct) |
| Same, plus `integration_branch` set to the branch, not committed | exit 0, no escalation |
| Same, committed | exit 0, no escalation |

Fixed in `ebba5f3`: a merge-base that is the mission head is refused unless
the mission has recorded its merge. The policy is then "unresolved", which
means owner mode, the strict defaults and "must escalate". Red first: the
two new tests in `review-policy.test.js` failed (61 passed, 2 failed), then
63 passed.

A sixth review then pointed out that my fix took "has recorded its merge"
from the mission file alone. Tightened in `bbf2a81`: the rule is lifted only
when the branch tip named in the merge record is the very head being judged.
(`bbf2a81` also carries an earlier draft of this section of the report; it
was staged when I committed. Nothing else is mixed in.)

What this does not close: an agent with a shell can create another ref
behind its head and name that as the integration branch. That is the same
limit stated for the rest of this mission (a control against drift, not
against a hostile agent with a shell), and the same setting the required
L8 review has trusted since 4.1.0. Whether the integration branch's name
should be pinned somewhere a branch cannot write is a decision for the
maintainer.

A side effect to know about: a mission branch with no commit of its own
now reports "must escalate" (its base cannot be told apart from its head).
It has nothing to adjudicate or deliver at that point.

The same review repeated two findings already listed under "Flagged"
(items 8 and 12): the review file and the delegated record are read from
the work tree and can be forged from a shell. Not changed.

**2. CodeQL failed on the pull request: one high alert.**
`js/incomplete-multi-character-sanitization` at `lib/review-policy.js`, the
line that strips the placeholder HTML comment from the blocking bar. The
text goes into a prompt for a model, not into HTML, so it is not an
injection. A nested comment could still survive one pass, so comments are
now removed until none is left. Fixed in `ebba5f3`, with a test. That test
was written with the fix, not before it.

**CI on the first push** (the mission-move commit): `npm test` passed on
ubuntu-latest and windows-latest, Node 22 and 24. "Analyze (actions)" and
"Analyze (javascript-typescript)" passed. The "CodeQL" check failed with
the alert above.

**After the fix:** `npm test` on `bbf2a81`: exit 0, 32 suites, no failures (the
review-policy suite is now 64 passed; every other count is as in the table
above). An earlier run on `ebba5f3` was stopped by me before it finished,
so that I would not edit files under it. The tarball was rebuilt and read
at `bbf2a81`: 108 files, the eight new shipped files present, no test file
or fixture, nothing under `_planning/` or `tools/`, no CR byte, version
4.4.0; deleted afterwards. This supersedes "Flagged" item 16: the last
commit that changes code is `bbf2a81`, and the commit after it changes only
`_planning/`. CI on the final head is reported in the pull request.
