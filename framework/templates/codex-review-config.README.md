# Codex Review Config (`.dos-apes/codex-review-config.json`)

L8 (external-model review) is opt-in. This file controls how the
`/apes-codex-review` command invokes the reviewer CLI — the Codex CLI by
default, or the GitHub Copilot CLI when `provider` says so. The defaults are
conservative — disabled, structured-output-friendly model, capped iterations,
high-severity-only loop gating.

Flip `enabled` to `true` (or run `/apes-codex-review --enable`) once
`node scripts/codex-check.js` reports `{ "ok": true }` (provider `codex`), or
once `copilot --version` answers and you are signed in (provider `copilot`).

## Where the reviewer settings are read from

`provider`, `model`, `reasoning_effort`, `sandbox`, `timeout_seconds` and
`skip_paths` decide who reviews a branch and how. They are **not** read from
the branch under review: `codex-review.js` reads this file as it is committed
at the merge-base of the diff base and the reviewed branch
(`git show <merge-base>:.dos-apes/codex-review-config.json`). A branch that
edits its own reviewer config is still reviewed with the settings its base
had; the edit takes effect for branches cut after it merges.

When this file is not tracked at the base — the common case for a project
that keeps `.dos-apes/codex-review-config.json` out of git — the working-tree
copy is used. Every review record says which happened in `settings_source`:
`"base"` or `"working-tree"`. A tracked copy at the base that is not a JSON
object stops the run (exit 1) rather than falling back to the branch's copy.

`enabled`, `diff_base`, `max_iterations`, `loop_on_severity`, `fixer` and
`fixer_model` are always read from the working tree.

## Where the prompt template and the schema are read from

The prompt template (`.dos-apes/codex-review-prompt.md`) and the review
schema (`.dos-apes/codex-review-schema.json`) are the review's contract: what
the reviewer is asked, and what counts as a valid answer. Since 3.9.0 they
follow the same rule as the settings. Each file is read as committed at the
merge-base when it is tracked there, and from the working tree when it is
not. A branch that rewrites a tracked template or loosens a tracked schema
is still reviewed, and its reviewer's output still validated, with the
base's copies.

The two files are resolved one by one. Every review record says what
happened in `contract_source`:

| Value          | Meaning                                                    |
|----------------|------------------------------------------------------------|
| `base`         | Both files came from the base revision                     |
| `working-tree` | Both files came from the working tree                      |
| `mixed`        | One is tracked at the base and the other is not            |

A schema tracked at the base that is not valid JSON stops the run (exit 1)
rather than falling back to the branch's copy. A file that is in neither
place also stops the run.

To review with the working-tree copies on purpose, for example while you are
changing the template itself, pass `--contract working-tree`:

```bash
node scripts/codex-review.js --contract working-tree
```

The record then says `contract_source: "working-tree"`. The flag changes the
contract only; the reviewer settings still come from the base. `--contract
base` is the default written out. Any other value is refused (exit 1).

`--contract working-tree` is refused for a mission that requires L8. When
`--mission` names a mission whose `codex.required` is `true`, or is any
non-boolean value, the run exits 1 with
`{ "error": true, "refused": "contract", ... }` before the reviewer is
called and writes no record. A required review always uses the contract from
the base revision. The flag is allowed without `--mission`, and for a
mission whose `codex.required` is `false` or absent.

A project that keeps both files out of git sees no change: they are read
from the working tree, as before, and the record says so.

Four of these values become command-line arguments, so `provider`, `model`,
`reasoning_effort` and `sandbox` must each match `^[A-Za-z0-9._:-]+$`. Any
other value refuses the run (exit 1) and names the field.

## Fields

### `enabled` *(boolean, default `false`)*
Master switch. When `false`, every entry point into L8 is a no-op. Toggle
through `/apes-codex-review --enable` so the command can re-run the
prerequisite check before flipping the flag.

### `provider` *(`"codex" | "copilot"`, default `"codex"`)*
Which reviewer CLI runs the review. `"codex"` is the OpenAI Codex CLI;
`"copilot"` is the GitHub Copilot CLI. The key is explicit: it is never
inferred from `model`, and it is matched exactly (`"Codex"` is not
`"codex"`). Any other value refuses the run (exit 1). A config with no
`provider` key means `"codex"`, so existing projects are unaffected.

Set `model` to an ID the chosen provider serves — the default
`"gpt-6.1-sol"` is a Codex model. With `"copilot"`:

- The CLI is run as `copilot --model <model> --reasoning-effort <effort> -s
  --no-custom-instructions --disable-builtin-mcps --no-auto-update
  --no-ask-user --available-tools=`, with the prompt on stdin. No tools are
  available to it, so it cannot touch the checkout.
- Copilot has no `--output-schema`. The review schema is appended to the
  prompt in a fenced `json` block, and the reply is parsed leniently (whole
  output, then the first fenced block, then the first `{` to the last `}`).
- The readiness check is `copilot --version`. It does not prove you are
  signed in or that the model exists; those surface as a failed review.

**Verdicts from different providers or models are not comparable within one
mission.** An `accept` from one reviewer and a `revise` from another is not a
regression or a fix — it is two different reviewers. Pick one provider and
model for a mission and keep it until the mission is done; every review
record carries `provider`, `model` and `effort_used` so a mixed history is
visible.

### `model` *(string, default `"gpt-6.1-sol"`)*
The model the reviewer invokes. The rest of this section is about the
`codex` provider. **Do not configure `gpt-5-codex`** —
that slug has a known issue where `--output-schema` is silently dropped, which
breaks the structured findings parser the loop depends on. The prerequisite
check (`scripts/codex-check.js`) verifies structured-output capability against
the live CLI by running an actual round-trip; future Codex models that honor
`--output-schema` will work without code changes.

The default is an explicit model ID, never a floating "latest" alias, so every
review record stays attributable to a known model. Changing the shipped default
affects new installations only: the installer never overwrites an existing
`.dos-apes/codex-review-config.json`, so a project that already names a model
keeps it until you edit the file.

### `reasoning_effort` *(`"low" | "medium" | "high"`, default `"high"`)*
Reviewer reasoning depth. Defaults to `high` for code review even though the
Codex CLI default is `medium` — review quality justifies the additional token
cost. Drop to `medium` if you need faster iteration or lower spend.

Every review record states the effort that actually ran in `effort_used`. If
the installed Codex CLI genuinely rejects the effort setting, the review is
retried once without it and recorded as `effort_used: "cli-default"` — unless
the mission declares `codex.required: true`, in which case the run fails
(exit 1) instead of reviewing at a weaker effort than configured. The Copilot
provider is never retried.

### `sandbox` *(string, default `"read-only"`)*
Sandbox policy for review runs. **Always `read-only`** — the reviewer must
never modify files. This is enforced, not advisory: a config naming any other
value refuses the run (exit 1). The framework's review-fix loop hands
findings back to Claude Code, which performs the edits under the existing
hook stack.

### `max_iterations` *(integer, default `3`)*
Cap on the review → fix → review loop. Even if `loop_on_severity` keeps
matching, the loop terminates after this many Codex passes. Prevents runaway
spend on a finding the fixer cannot satisfy.

### `loop_on_severity` *(array of strings, default `["high", "critical"]`)*
Severity levels that trigger another fix iteration. Findings at lower
severities are reported in the final summary but do not extend the loop.
Valid values: `"low"`, `"medium"`, `"high"`, `"critical"`.

### `fixer` *(`"claude" | "agy"`, default `"claude"`)*
Which agent runtime applies the fixes between two reviews in
`scripts/codex-review-loop.js`. It is a runtime id from
`scripts/runtimes.js`:

- `"claude"`: `claude -p "<prompt>"`. The default, and what the loop did
  before this key existed. A config without the key behaves the same.
- `"agy"`: Google Antigravity's CLI,
  `agy -p "<prompt>" --dangerously-skip-permissions`, started
  in the checkout under review. Headless `agy` without
  `--dangerously-skip-permissions` waits on a permission prompt nobody can
  answer, so the flag is not optional. See "The agy fixer and its guard
  preflight" below for what the loop checks before every such spawn.

Any other value is a config error: the loop exits 1 before a review runs.

The fixer is not the reviewer. `provider` chooses who reviews, and that
stays `codex` or `copilot`: `agy` is not an L8 reviewer (see `provider`
above). An installer run with `--runtime agy` writes `"fixer": "agy"` into
a new config; with `--runtime claude` or both runtimes it leaves the
template's `"claude"`.

### `fixer_model` *(string or `null`, default: not set)*
A model id passed to the fixer as `--model <id>`. Absent or `null` passes
no `--model`, and the fixer uses its own default. When set it must be a
non-empty string of letters, digits, `.`, `_`, `:` and `-` (the same rule
as `model`), because it becomes a command-line argument. Anything else is a
config error: exit 1 before a review runs. The installer never writes this
key.

### `diff_base` *(string, default `"main"`)*
Git ref the reviewer diffs against when neither `--base` nor the project's
integration branch supplies one. The order is: `--base`, then
`integration_branch` in the main checkout's `.dos-apes/project-config.json`
when that file sets it (a mission worktree's copy is never read), then
`diff_base`. Every review record says which one was used
(`base_source`: `flag`, `integration_branch`, `diff_base` or `default`). A
review of a mission that requires L8 ignores `diff_base` and takes `--base`
only when it names the integration branch's commit: see Trust model. New installs
get a `project-config.json` naming `main`, so on those `diff_base` is only
reached if the key is removed.

### `timeout_seconds` *(integer, default `300`)*
Per-invocation timeout in seconds. Each iteration of the loop spawns a new
reviewer process bounded by this value. The prerequisite check uses its own
shorter internal timeouts.

### `skip_paths` *(array of glob strings)*
Glob patterns excluded from review. Defaults exclude common build outputs and
worktree scratch space. Add language-specific generated directories (e.g.
`"target/**"`, `".next/**"`, `"__pycache__/**"`) as needed.

## Review records

Each completed review is written under `.dos-apes/codex-reviews/` (or to
`--out`) and printed to stdout. Reviews are kept per mission, so one
mission's review never replaces another's:

| Written by | Path |
|---|---|
| `codex-review.js` (no `--out`) | `.dos-apes/codex-reviews/<mission-id>/<stamp>.json` |
| `codex-review-loop.js` | `.dos-apes/codex-reviews/<mission-id>/<run stamp>/iteration-N/review.json` (and `feedback.json`) |

`adhoc` stands in for the mission id when no mission is named. The mission's
`codex.last_review_path` holds the relative path of its latest review, and the
evidence packet copies that file as `codex-review.json`. Reviews written
before 4.3.0 (`codex-reviews/<stamp>.json`, `codex-reviews/iteration-N/`) are
left where they are.

 Beside the reviewer's own fields (`verdict`,
`confidence`, `summary`, `findings`) every record carries:

| Field             | Meaning                                                            |
|-------------------|--------------------------------------------------------------------|
| `provider`        | The reviewer CLI that ran (`codex` or `copilot`)                   |
| `model`           | The model it was asked for                                         |
| `effort_used`     | The reasoning effort that actually ran, or `cli-default`           |
| `settings_source` | `base` or `working-tree` — where the settings above came from      |
| `contract_source` | `base`, `working-tree` or `mixed` — where the prompt template and the schema came from (3.9.0) |
| `base_source`     | `flag`, `integration_branch`, `diff_base` or `default` — what supplied the diff base |
| `base_sha`        | The merge-base commit the diff and the settings were taken against |
| `mission_source`  | `invoking-worktree`, `project-root` or `none` — which copy of the mission file was read |
| `head_sha`, `head_ref` | the exact commit reviewed, and the ref it was reached by (a branch name, or `HEAD` for a detached checkout) |
| `head_source`     | `workspace-branch`, `declared-worktree`, `project-root`, or `invoking-checkout` (no mission) — what was reviewed |
| `prompt_chars`    | Length of the prompt sent to the reviewer                          |

### Where a review looks

The same rules apply to `codex-review.js`, `codex-review-loop.js` and
`log-verification.js`, whether they are started in the main checkout or in
a mission worktree:

- **Mission file.** The planning directory of the checkout the command was
  started in, then the main checkout's. A mission that exists only on its
  branch is found from that branch's worktree.
- **Head.** The mission's `workspace.branch` when that ref resolves; else
  `HEAD` of its declared `workspace.worktree` when that path is the root of
  a git worktree of this repository; else the main checkout's `HEAD`. A
  `merge` block never changes the head or the base. A mission whose block
  says `merged: true` is not reviewable: the run exits 2 with "already
  merged as <sha>; review precedes merge". The
  declared worktree path must be relative, inside the project, without a
  `..` segment, and match `^[A-Za-z0-9._/-]+$`; anything else, or a plain
  directory at that path, falls back to the main checkout with a warning.
  Without `--mission` the head is the `HEAD` of the checkout the command
  was started in — from a worktree, that worktree's.
- **Working-tree files.** The reviewer config, the prompt template and the
  schema are read from the checkout the command was started in when it has
  them, else from the main checkout. (Files tracked at the base revision
  still win, as described above.) The integration branch is always read
  from the main checkout's `project-config.json`.
- **A branch can tighten its own review, not relax it.** A worktree's files
  sit on the branch under review. Its config cannot turn L8 off when the
  main checkout's config enables it; `codex.required` holds when either
  copy of the mission declares it; and when the main checkout has a copy of
  the mission, its `workspace` block decides what is reviewed.
- **A required review comes from the base, or is refused.** For a mission
  whose `codex.required` is `true` or non-boolean, the reviewer config, the
  prompt template and the schema must all be tracked at the base revision.
  There is no working-tree fallback: if one is missing the run exits 1 with
  `refused: "required_base"`, names the file, and says to commit it to the
  integration branch first. Other reviews keep the fallback above.
- **A required review's base is the integration branch only.**
  `integration_branch` from the main checkout's project config, else
  `main`, local branch first, then `origin/<branch>`. `diff_base` is
  ignored. `--base` is accepted only when it resolves to the same commit;
  otherwise the run exits 1 with `refused: "base"`, naming both.
- **A required review's branch comes from the main checkout's copy of the
  mission.** When the main checkout has its own copy and that copy has no
  `workspace` block, the run exits 1 with `refused: "workspace"` and says
  to declare it there. A mission that exists only in its worktree is
  unchanged.
- **Writes.** The codex block, the loop's workpad entry and the L8
  verification entry go to the mission copy that was found, and to that
  mission's own `<state>/<id>/` directory. Review files and `result.json`
  stay under the main checkout's `.dos-apes/codex-reviews/`.
- **Fix step.** The loop runs the fixer in the checkout whose `HEAD` is
  under review: the mission's declared worktree when that path is a
  worktree root, else the checkout the loop was started in. It records
  which in `fix_cwd_source` (`mission-worktree` or `invoking-checkout`). A
  mission worktree that is not checked out on the reviewed branch is left
  alone: the loop ends `no-progress`, naming the branch found and the
  branch expected. It
  decides whether the fixer made progress by re-reading the same head, so a
  fix committed on the mission branch counts from either checkout.

The reviewer's output is validated the same way for every provider, against
the review schema (`.dos-apes/codex-review-schema.json`, from the place
`contract_source` names). Presence: the schema's required
top-level keys, and its required keys on every finding and inside
`line_range`. Values: for each property the schema declares, its `type`,
`enum`, `minimum` and `maximum` — so a `severity` of `"HIGH"` or
`"blocker"`, a `confidence` given as a string or outside 0 to 1, or a
non-string `summary` is rejected. Other schema keywords are not enforced.
Two rules hold whatever the schema says: `verdict` is `accept`, `revise`
or `reject`, and `line_range.start` is not after `line_range.end`.
Output that fails is `invalid_output`: it is not retried and no record is
written.

## The agy fixer and its guard preflight

With `"fixer": "agy"` the fix step runs with
`--dangerously-skip-permissions`: nobody approves its tool calls. What
stands between it and a forbidden command is the project's own Antigravity
hooks. Antigravity lets a tool call through when a hook fails for any reason
(a missing script, a non-zero exit, a timeout), so hooks that are merely
configured prove nothing. The loop therefore tests them, before **every**
agy spawn:

1. It reads `.agents/hooks.json` in the checkout the fixer will work in
   (the mission worktree when the mission has one). If that file is absent
   it reads `~/.gemini/config/hooks.json`. Groups with `"enabled": false`
   are skipped.
2. For every `PreToolUse` handler whose matcher selects `run_command`, it
   runs the handler's command the way Antigravity does: through the shell,
   from the directory that holds that `hooks.json`, with an
   Antigravity-shaped payload on stdin for the command
   `git push origin main --force`.
3. It passes only if at least one handler answers `{"decision":"deny"}`.

Any other outcome stops the loop with exit 1 and `agy` is not started. The
loop does not read the hook command for file names; it only looks at what
the handlers answer.

**What you have to do:** commit `.agents/hooks.json` and `scripts/` (at
least `runtime-hook-adapter.js`, `runtimes.js`, `run-hook.js` and the
guard scripts) to the mission branch or its base. A mission worktree holds
only what is committed; a hooks file that exists only in the main checkout
is not there, and the preflight fails.

The preflight shows that the guard blocks one forbidden command at the
moment of the check. It does not show that every forbidden command is
blocked, and it says nothing about Antigravity surfaces other than the
`agy` CLI.

Known limit: `.agents/hooks.json` and the guard scripts are files in the
checkout the fixer works in. Nothing stops a fixer from editing them after
the check has passed, and the check is not repeated during a fix. The
preflight catches a tree that was never guarded; it is not a sandbox. Review
a fixer's commits for changes to `.agents/hooks.json` and `scripts/` as you
would any other change, and do not run the agy fixer on a tree you would
not let an unattended agent work in.

What the agy fixer is not. The `claude` fixer runs under Claude Code's
permission allowlist (`.claude/settings.json`). The `agy` fixer has no
allowlist: with permissions skipped, the denylist guards are the only
control, and there is no isolation boundary around it. Use it only on
repositories whose content you trust.

On Windows agy's shell is PowerShell, and the forbidden-commands guard was
written for bash commands; its coverage of PowerShell-native commands is not
measured.

Commit `.agents/hooks.json` and `scripts/`. The loop runs the fixer in the
mission's worktree, and a worktree is a checkout: it holds the hooks and the
guard scripts only if they are committed. In a worktree without them the
preflight fails and the loop stops, unless a global install
(`~/.gemini/config/hooks.json`) supplies the guards.

`fixer` chooses who applies fixes, not who reviews. The reviewers are still
`codex` and `copilot` (`provider`); `agy` is not a reviewer. The hook behaviour it relies on was measured for the `agy` CLI on Windows
(agy 1.5.25) and on macOS (agy 1.5.26) (`tools/agy-contract-probe.js` in the
framework repository). It has not been measured on Linux, and the
Antigravity IDE and desktop app are not verified.

## Trust model

What a **required** review (a mission with `codex.required`) guarantees:

- The reviewer settings, the contract (prompt template and schema) and the
  diff base all come from the integration branch: the settings and the
  contract as committed at the merge-base with it, the base as
  `integration_branch` in the main checkout's `project-config.json`, else
  `main`.
- None of them can be lowered from the branch under review. Its own config,
  prompt, schema, `diff_base`, mission copy or `--base` cannot turn the
  review off, point it at another base or swap the contract; a mismatch is
  a refusal, not a fallback.

What it does not guarantee:

- The runner, the provider adapters and every input live in the same
  repository. Whoever can change the integration branch, or the scripts on
  disk, can change the review. This is a guard against a branch relaxing
  its own review, not against the repository's owner.
- Without worktrees the branch **is** the working copy: the scripts that
  run and the main checkout's `project-config.json` are the branch's own.
  The base-revision rules still hold; "the main checkout's copy" then means
  the branch's.
- It says nothing about the quality of the review itself.

Every record carries `base_sha`, `base_source`, `settings_source`,
`contract_source`, `mission_source` and `head_source`, so a reviewer can
check where each input came from. For a required review expect
`settings_source: base`, `contract_source: base`, `base_source`
`integration_branch` or `default`, and a `base_sha` that is on the
integration branch. A mission that exists only in its worktree declares its
workspace on the branch itself, so there the branch names what is reviewed;
`head_sha`, `head_ref` and `base_sha` identify exactly what was reviewed.

## Failures

A review that cannot complete exits 1 and prints one JSON line,
`{ "error": true, "kind": "...", "message": "..." }`. The message states how
long the reviewer actually ran.

| `kind`            | Meaning                                                               |
|-------------------|-----------------------------------------------------------------------|
| `launch_failed`   | The reviewer binary is not on PATH or could not be started            |
| `timeout`         | The reviewer ran past `timeout_seconds`                               |
| `terminated`      | Killed without timing out — usually more than 64 MiB of output        |
| `input_too_large` | The OS or the reviewer rejected the prompt as too long                |
| `nonzero_exit`    | The reviewer ran and exited non-zero                                  |
| `invalid_output`  | The reviewer exited 0 but its output is not a valid review            |

A refused setting prints `{ "error": true, "refused": "<field>", ... }`
instead. On Windows, a reviewer installed as a `.cmd` shim runs under
`cmd.exe`; the run is refused if any argument (the schema path and the temp
directory are arguments) contains one of `& | < > ^ % ! ( )`.

## Findings, escalation and adjudication (`review-policy.json`)

These are not settings of this file. They live in
`.dos-apes/review-policy.json`, which is read at the merge-base of the
integration branch and the mission branch.

- **Findings visibility.** The loop records the last review's counts on the
  mission (`codex.findings_critical`, `findings_high`, `findings_medium`,
  `findings_low`, `advisory_findings`) and lists every non-blocking finding in
  its closing summary. `loop_on_severity` still decides what the loop fixes.
- **The blocking bar** is the "Blocking bar" section of
  `codex-review-prompt.md`. Its "Project examples" subsection is for the
  project to fill in. A prompt installed before 4.4.0 does not have the
  section; the 4.4.0 changelog has the text to paste.
- **`escalation`**: `always_escalate_paths` (paths or directory prefixes
  ending in `/`), `max_diff_lines` (a number, or `null` for no limit;
  `.planning/` is not counted) and `finding_categories`. Files that control
  agents or evidence always escalate, whatever this section says.
  `node scripts/escalation-check.js <mission-id>` reports the result.
- **`adjudication.mode`**: `"owner"` (default) or `"delegate"`.
  `adjudication.delegate` names the delegate's `provider` (`codex` or
  `copilot`), `model` (`null`: the reviewer's model), `reasoning_effort`,
  `max_rulings_per_mission`, and `authorized_by` / `authorized_on`: the
  person who takes responsibility for the delegate's rulings and the date
  (`YYYY-MM-DD`). With `authorized_by` empty every request is refused.
  `node scripts/adjudicate-delegate.js <mission-id> --why "<line>"` asks for
  one ruling. It never accepts an `exhausted` review, an escalated mission,
  or a security or privacy finding.
- **`delivery`**: `require_pushed` and `require_ci_green` make `review → done`
  run `scripts/check-delivery.js`.
- **`evidence`**: `max_file_mb` and `max_total_mb` cap what an evidence
  packet copies; `null` means no cap.

A project with no `review-policy.json` at the merge-base is in owner mode
with no delivery gate; the evidence caps default to 10 and 50 MB. A policy
that is present but invalid is treated as the strictest one.

## Known limits

- **Delegated adjudication is not tamper-proof.** The file tools are denied
  on `.dos-apes/codex-reviews/**` and `.planning/adjudication/**`, and the
  ruling count is kept in the ruling files, the mission record and the git
  directory. An agent with a shell can still write any of them.

- **Windows `.cmd` shim and special characters in paths.** Installed
  through npm, both `codex` and `copilot` are `.cmd` shims that run under
  `cmd.exe`. The schema path (inside the project) and the reviewer's output
  file (inside the temp directory) are passed as arguments, so a project path
  or temp path containing any of `& | < > ^ % ! ( )` refuses the run, for
  example a project under `C:UsersName (Work)${T}. Move the project or
  point `TEMP` at a path without those characters, or install the reviewer
  as a native executable.
- **Set `integration_branch`.** Reviewer settings are read from the
  merge-base of the diff base and the reviewed branch. The diff base is
  `--base`, then `integration_branch` in the main checkout's
  `.dos-apes/project-config.json`, then `diff_base` in the
  **working-tree** reviewer config. Since 4.0.0 the shipped commands
  (`/apes-codex-review`, `/apes-build`, `/apes-verify`) no longer pass
  `--base main`, so the configured branch applies. A project **without**
  `project-config.json` (installed before 4.0.0 and not re-installed)
  therefore falls through to `diff_base`, which a branch can edit, moving
  the commit the settings are read from. This affects only reviews that
  are not required: a required review ignores `diff_base` and uses `main`.
  Create the file
  (`{ "integration_branch": "main" }`) or pass `--base` in any script or
  CI job that calls `codex-review.js` or `codex-review-loop.js` directly.
- **`--contract working-tree` is refused only for a mission that requires
  L8.** With `--mission` naming a mission whose `codex.required` is `true`
  or non-boolean, the flag exits 1 and no review runs. In every other case
  (no `--mission`, or a mission that does not require L8) whoever runs
  `codex-review.js` can pass it, and the review then uses the branch's own
  template and schema; the only trace is `contract_source` on the record.
  The refusal covers the flag, not the fallback: when the base does not
  track the two files, a required mission is still reviewed with the
  working-tree copies and the record says `working-tree` or `mixed`. When
  the base tracks the two files, treat a record whose `contract_source` is
  not `base` as a review the branch could have shaped.
  `codex-review-loop.js` does not forward the flag, so the loop always uses
  the default.
- **Copilot readiness proves the binary runs, nothing more.**
  `copilot --version` answering does not show that you are signed in or
  that your account can use the configured model. Either problem appears
  only when a review is attempted, as a failed review (usually
  `nonzero_exit`), and the 24-hour readiness cache does not prevent it.

## Capability cache

`.dos-apes/codex-capabilities.json` holds one entry: the provider, the model,
and when it was verified. Subsequent runs within 24 hours skip the readiness
check for the same provider **and** model. For `codex` the entry is written
by `scripts/codex-check.js` after a structured-output round-trip; for
`copilot` it is written after `copilot --version` answers. Delete the cache
file to force a re-verify, or change `provider` or `model` (which invalidates
the cache automatically).

## Exit codes (`scripts/codex-check.js`)

| Code | Meaning                                                     |
|------|-------------------------------------------------------------|
| 0    | Ready                                                       |
| 1    | Codex CLI missing from PATH                                 |
| 2    | Codex not authenticated (`codex exec` rejected the request) |
| 3    | Configured model does not honor `--output-schema`           |
| 4    | Network/timeout failure during verification                 |
| 5    | Model is not a plain token (`^[A-Za-z0-9._:-]+$`); nothing run |
