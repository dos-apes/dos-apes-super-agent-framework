---
name: missions
description: Mission file format, lifecycle, and state-transition protocol. Load when creating, reading, transitioning, or reviewing mission files under .planning/missions/.
allowed-tools: Read, Grep, Glob, Bash(node scripts/mission-cli.js:*)
---

# Missions Skill

## Overview

A **mission** is the atomic unit of work in the Dos Apes framework. One mission = one focused outcome a team can finish, verify, and merge.

Missions replace:

- **Ad-hoc TODOs** scattered through code, chat, and issue trackers — there is now exactly one place a unit of work lives.
- **Manual phase tracking** in spreadsheets or whiteboards — phase membership is encoded in the mission's `phase` field; the filesystem is the source of truth.
- **In-conversation task lists** that vanish when the session ends — missions persist across sessions, agents, and humans.

Each mission is a single markdown file with YAML frontmatter (machine-readable metadata) and a markdown body (human-readable narrative). The file's _location on disk_ encodes its lifecycle state. Transitions are `git mv` operations, so the audit trail is the git history of the file path.

A mission is small enough to be held in one head and finished in a bounded number of agent iterations. If a mission grows past that, split it.

## File format

Missions follow the canonical template at `framework/templates/mission-template.md`. Copy that file when creating a new mission — do not hand-author the frontmatter from memory.

Frontmatter summary (full spec lives in the template):

| Field                          | Required | Notes                                                                                                                                                                                     |
| ------------------------------ | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                           | yes      | `M-NNNN`, zero-padded, never reused                                                                                                                                                       |
| `schema_version`               | no       | Frontmatter shape version. Defaults to `1` for missions written before versioning; the library auto-migrates on read. New missions ship at the current version (see `mission-schema.js`). |
| `title`                        | yes      | One-line imperative summary                                                                                                                                                               |
| `state`                        | yes      | `todo` \| `doing` \| `review` \| `done` \| `canceled`                                                                                                                                     |
| `priority`                     | no       | 1–5, default 3                                                                                                                                                                            |
| `created`                      | yes      | ISO 8601 date                                                                                                                                                                             |
| `updated`                      | yes      | ISO 8601 date — bump on every material edit                                                                                                                                               |
| `phase`                        | no       | Phase ID from `ROADMAP.md`, or omitted for standalone                                                                                                                                     |
| `depends_on`                   | no       | Array of mission IDs                                                                                                                                                                      |
| `labels`                       | no       | Free-form tags                                                                                                                                                                            |
| `acceptance`                   | no       | Array of testable criteria                                                                                                                                                                |
| `verification.required_levels` | no       | Pyramid levels that must pass                                                                                                                                                             |
| `verification.optional_levels` | no       | Pyramid levels that are nice-to-have                                                                                                                                                      |
| `workspace.branch`             | no       | Defaults to `feat/m-nnnn-<slug>`                                                                                                                                                          |
| `workspace.worktree`           | no       | Defaults to `.worktrees/M-NNNN`                                                                                                                                                           |
| `max_iterations`               | no       | Default 50                                                                                                                                                                                |
| `codex`                        | no       | L8 cross-model review state (added by L8 on first run, or up-front for opt-in). See [Codex review state](#codex-review-state).                                                            |

Body sections (in order, all four required):

1. `## Context` — why this mission exists, prior art, constraints.
2. `## Implementation notes` — tech choices, libraries, patterns.
3. `## Out of scope` — explicit non-goals.
4. `## Workpad` — append-only execution log (see [Workpad protocol](#workpad-protocol)).

Do not invent extra top-level sections. If you need more structure, add subheadings under one of the four canonical sections.

## Directory structure

```
.planning/
└── missions/
    ├── todo/        ← created, not yet started
    ├── doing/       ← actively being implemented
    ├── review/      ← implementation done, awaiting verification + sign-off
    ├── done/        ← merged, verified, immutable
    └── canceled/    ← abandoned (record kept for audit)
```

A mission's `state` frontmatter field MUST equal the name of its parent directory. The two are kept in sync by the transition protocol; an out-of-sync mission is a bug.

To list missions in a state, glob the directory:

```bash
ls .planning/missions/doing/
```

To find a mission by ID regardless of state:

```bash
find .planning/missions -name 'M-0042-*.md'
```

## State machine

```
                  ┌─────────┐
                  │  todo   │
                  └────┬────┘
                       │ start (deps satisfied)
                       ▼
                  ┌─────────┐
        ┌─────────│  doing  │◄──────┐
        │         └────┬────┘       │
   any  │              │ submit     │ rejected
   →    │              ▼            │ revision
canceled│         ┌─────────┐       │
        │         │ review  │───────┘
        │         └────┬────┘
        │              │ approve
        │              ▼
        │         ┌─────────┐
        │         │  done   │
        │         └─────────┘
        ▼
   ┌──────────┐
   │ canceled │
   └──────────┘
```

Allowed transitions and their preconditions:

### `todo` → `doing` (start)

- Every mission ID in `depends_on` is present in `.planning/missions/done/`.
- A workspace exists (branch + worktree per `workspace.*` fields). See `worktrees.md`.
- The mission's frontmatter `state` is updated to `doing` and `updated` is bumped in the same commit as the `git mv`.

### `doing` → `review` (submit)

- Implementation work is committed on the mission's branch.
- An evidence packet has been produced (see `evidence-packets.md`) demonstrating that all `verification.required_levels` pass.
- All items in `acceptance` are claimed met in the `## Workpad` section (with the format in [Acceptance criteria](#acceptance-criteria)).

### `review` → `done` (approve)

- A reviewer (human or agent in reviewer role) has confirmed every acceptance criterion against the evidence packet.
- All `verification.required_levels` are green; `verification.optional_levels` are reported (pass or fail) but do not block.
- The mission's branch has been merged to the integration branch, **and the mission records it** (see [Merge record](#merge-record)). The tracker refuses the move without a valid `merge` block.

- When `.dos-apes/review-policy.json` at the merge-base sets `delivery.require_pushed` or `delivery.require_ci_green`, the work is delivered: the tracker runs the live check (`node scripts/check-delivery.js M-NNNN`) and refuses the move when the branch is not pushed, has no pull request, or CI is pending or failed. A repository with no remote passes, with the reason stated. When the check cannot be made (`gh` missing or not signed in) the move is refused: sign in with `gh auth login`, or the owner changes the policy on the integration branch.
- Residual review findings were accepted by someone entitled to: a person (`human_adjudication`), or, when the policy's `adjudication.mode` is `"delegate"`, the delegate (`delegated_adjudication`, written only by `scripts/adjudicate-delegate.js`). See `cross-model-review.md`, "Findings stay visible; who accepts what is left".

**Delivery before review ends.** A mission moved to `review` is pushed and gets a pull request in the same step (`/apes-build` Step 5). If a session stops with that half done, the Stop hook asks for it to be finished, at most 3 times per mission, then lets the session stop and prints "needs the owner". It never fires for a mission in `doing/`.

**Evidence size.** `evidence-packet.js` copies a file once per sha256 and stops at `evidence.max_file_mb` (default 10) per file and `evidence.max_total_mb` (default 50) per packet. Files it does not copy are listed in the packet with name, size, sha256 and original path. Do not work around the caps by committing recordings elsewhere.

**Language.** `.dos-apes/project-config.json` has a `language` key (`"en-US"` on a new install). Write missions, workpad entries and docs in that language.

**Closeout order.** Four steps, in this order:

1. **Merge** the mission's pull request into the integration branch (and update your local copy of that branch).
2. **`record-merge`** — `node scripts/mission-cli.js record-merge M-NNNN [--commit <sha>]`. It verifies the merge against git and writes the `merge` block.
3. **Move the mission to `done`** — `node scripts/mission-cli.js move M-NNNN done`.
4. **Delete the branch** — only now, and only if you want to. `record-merge` needs the branch: it replays the branch tip to prove the merge, so a branch deleted before step 2 cannot be recorded as merged.

A mission that closes without a merge (superseded, documentation filed elsewhere, abandoned after review) replaces step 2 with `record-merge M-NNNN --none --reason "<text>"`.

### Merge record

How a mission left review is recorded in a `merge` frontmatter block. It has exactly two shapes:

```yaml
merge:
  merged: true
  commit: 4f1c…            # the commit on the integration branch (full id)
  branch_tip: 9ab2…        # the mission branch's tip when it was recorded (full id)
  integration_branch: main
  merged_at: 2026-12-05T10:00:00.000Z
```

```yaml
merge:
  merged: false
  reason: superseded by M-0042
```

The block is validated on every write, and it has two writers only:

| Command | Writes |
|---|---|
| `mission-cli.js record-merge <id> [--commit <sha>]` | `merged: true`, after verification |
| `mission-cli.js record-merge <id> --none --reason "<text>"` | `merged: false` with the reason (required, non-empty) |

`mission-cli.js update --field merge=…`, `MissionTracker.updateFrontmatter()` and `writeMission()` refuse to add, change or remove it.

**What `record-merge` verifies.** The mission branch is taken only from the mission's `workspace.branch` and the integration branch only from `.dos-apes/project-config.json`; no flag supplies either. The candidate commit is `--commit`, or the integration branch's tip. The merge is recorded only when all of these hold:

1. the declared branch resolves;
2. the candidate is contained in the integration branch, and its tree differs from its first parent's (an empty commit merges nothing);
3. the branch carries a tree change from its fork point;
4. replaying the branch tip onto the candidate's first parent (`git merge-tree --write-tree`, git 2.38+) changes that parent's tree and reproduces the candidate's tree exactly;
5. no other mission already records that commit.

If the replay cannot be run, the merge is refused. The check is by content: a squash merge gives the branch's work a new commit id, so whether the branch tip is reachable from the integration branch says nothing, and it is never asked. Consequences worth knowing:

- Record the merge **before** more commits land on the mission branch and before the branch is deleted.
- When other work has landed on the integration branch since, name the merge commit with `--commit <sha>`.
- A merge that was edited by hand while merging, or that took only part of the branch, does not reproduce and is refused. Close such a mission with `--none --reason` and say what happened.
- The integration branch is resolved locally first, then as `origin/<branch>`: pull it after merging on the host. A refusal says so when `origin/<branch>` is ahead of the local branch.
- Review precedes merge: once the merge is recorded the mission can no longer be given an L8 review (the runner exits 2, "already merged as <sha>").

**The `review → done` gate.** `MissionTracker.canTransition()` refuses `review → done` without a valid `merge` block, and its message gives both commands. The codex gate ([below](#the-required-true-completion-gate)) still applies; both must pass.

### `review` → `doing` (rejected revision)

- The reviewer rejects one or more acceptance criteria or finds a verification gap.
- The rejection is recorded as a workpad entry with the specific failure(s).
- The file moves back to `doing/`; no other state is allowed as a rejection target.
- **Resubmitting.** Fix, re-verify, then `node scripts/evidence-packet.js generate <id> --strict` and move to `review` as usual. The rejection carried the earlier packet to `doing/<id>/evidence/`; `generate` moves it, whole and unchanged, to `review/<id>/evidence/attempt-<n>/` and writes the new packet beside it. The new `summary.md` names its attempt and links each earlier one. Never delete or edit an `attempt-<n>/` directory.

### Any state → `canceled` (abandon)

- A workpad entry MUST record the reason for cancellation and the date.
- Canceled missions are never reopened — if work resumes, allocate a new mission ID and reference the canceled one in `depends_on` only if the prior work is genuinely a prerequisite.

No other transitions exist. In particular: there is no `done` → anything, and no `todo` → `review`.

### What the move to `done` cleans up

`node scripts/mission-cli.js move <id> done` runs a closeout after the move and reports it in a `closeout` key (and in plain text on stderr):

- **Worktree.** Removed only when the mission has a merge record, the worktree is clean (no uncommitted, no untracked files) and its HEAD is the recorded `branch_tip`. Otherwise it is kept, and the report gives the reason and the command (`node scripts/mission-worktree.js remove <id>`). Never remove a kept worktree without reading the reason: it holds work the merge record does not cover.
- **`cleanup_commands`** from `.dos-apes/project-config.json`, as committed on the integration branch, run from the project root after the worktree step. A failing command is reported; nothing here fails the move.

### Mission numbers

A mission number belongs to one file, across every branch and worktree.

- Take the number from `node scripts/mission-cli.js create --title "<title>"` (`/apes-mission new`). It reads the highest number in this checkout, every local branch, every remote-tracking branch and every linked worktree. If it could not look everywhere, its output has `"complete": false` and a `note`: fetch, or check by hand, before relying on the number.
- `node scripts/mission-cli.js validate` exits 3 and names both files when two share a number, or when a file's frontmatter `id` differs from its filename. Run it before committing a mission file you did not get from `create`.
- With a duplicate in the checkout every tracker operation fails, naming both files. Renumber one (filename, frontmatter `id`, and its companion directory), then run `validate`.

### Resuming an interrupted mission

`node scripts/mission-cli.js resume-brief <id>` prints, read-only, where a mission in `doing` or `review` stands: worktree, branch, commits ahead and unpushed, uncommitted and untracked files, the last five workpad entries, verified and lacking levels, L8 state, packet, delivery, disk, and the next `/apes-build` step with its reason. JSON on stdout, a summary on stderr; exit 2 unknown mission, 3 wrong state. `/apes-build --mission <id> --resume` starts from it. When you pick up a mission you did not start in this session, run it before anything else, and hold to four rules: never discard, stash or reset uncommitted work; never re-create a worktree that exists; re-run any check whose result predates the uncommitted changes; and when the brief and the tree disagree in a way these rules do not cover, stop and report.

## Naming conventions

Filename format: `M-NNNN-kebab-case-summary.md`

- `M-NNNN` matches the `id` frontmatter field exactly.
- The slug is derived from `title`: lowercase, ASCII only, words joined with `-`, max ~60 characters, no trailing hyphen.
- The slug is stable for the life of the mission. If `title` changes substantively, update both the file name (`git mv`) and the slug — but `id` never changes.

Rules:

- **IDs are sequential and never reused.** To allocate a new ID, take `max(existing) + 1`. Never re-use the ID of a canceled mission.
- **One mission per file.** Do not bundle multiple missions into one document.
- **Filename and `id` always agree.** A linter or hook should fail a commit where they diverge.

Examples:

| `id`     | `title`                               | Filename                                          |
| -------- | ------------------------------------- | ------------------------------------------------- |
| `M-0001` | Add POST /todos endpoint              | `M-0001-add-post-todos-endpoint.md`               |
| `M-0042` | Fix race condition in session refresh | `M-0042-fix-race-condition-in-session-refresh.md` |

## Dependency resolution

The `depends_on` array lists mission IDs that must be in `done` before this mission can transition out of `todo`.

Resolution algorithm (used by tooling and reviewers):

1. For each `dep_id` in `depends_on`, search `.planning/missions/done/` for a file matching `<dep_id>-*.md`.
2. If any dependency is not found in `done/`, the mission is **blocked** and may not start.
3. Cycles are forbidden: if A depends on B and B (transitively) depends on A, the dependency graph is invalid and tooling should reject it.
4. Dependencies on `canceled` missions are an error — clean them up rather than ignoring them.

Forward references are allowed: a mission may declare a dependency on an ID that does not yet exist. The mission stays in `todo` until the dependency is created and completed.

Dependencies are advisory at the _implementation_ layer — they describe ordering, not access control. A mission that touches files outside its scope is a separate problem (review catches it).

## Phase relationship

Missions optionally belong to a roadmap phase via the `phase` frontmatter field. The value must match a phase ID declared in `ROADMAP.md`.

- **Standalone missions** omit `phase` entirely. These are bug fixes, quick wins, urgent ops work, or anything not part of a planned phase. Standalone missions are first-class — there is no quality penalty for skipping the phase field.
- **Phase missions** set `phase: <phase-id>`. The phase is **informational only**: it groups missions for reporting and progress views. Execution does not consult the phase field.
- A phase is "complete" when every mission claiming it is in `done` (or `canceled` with a justification). There is no separate phase-completion artifact.
- Re-assigning a mission to a different phase is allowed; bump `updated` and record the reason in the workpad.

The roadmap defines _intent_; missions define _execution_. The two are deliberately decoupled so a roadmap shuffle does not disturb in-flight work.

## Workpad protocol

The `## Workpad` section is an append-only execution log. It survives across agent sessions and provides continuity when a mission is paused, handed off, or resumed.

Rules:

1. **Append only.** Never delete, rewrite, or reorder prior entries. If a previous note is wrong, append a correction below it.
2. **Timestamp every entry.** Use the heading format `### YYYY-MM-DD HH:MM — <agent-role>` (24-hour UTC).
3. **One entry per work session.** Don't slice a single session into a dozen micro-entries.
4. **Be terse.** What was tried, what worked, what's blocked, what's next. No essays.
5. **Record decisions and their reasons.** A future agent should be able to reconstruct _why_ the implementation looks the way it does.

Example:

```markdown
## Workpad

<!-- Updated by agent during execution. Append timestamped entries; do not delete prior entries. -->

### 2026-05-01 14:22 — builder

- Scaffolded route in `src/routes/todos.ts`; followed thin-handler pattern from `backend.md`.
- Validation schema in `src/schemas/todo.ts` using Zod (matches existing convention).
- Blocked: existing test fixture loader doesn't support POST bodies. Patched it; will discuss in review.

### 2026-05-01 16:10 — tester

- Added 6 unit tests for the route (happy + 5 validation cases). All green.
- L0/L1/L2/L2.5 pass locally. Evidence packet at `.planning/evidence/M-0001/`.
```

The workpad is also where acceptance criteria are checked off — see the next section.

## Acceptance criteria

Each item in the `acceptance` frontmatter array must be verified before a mission can transition `doing` → `review`. Verification means: there is concrete evidence (test output, screenshot, log, executed command) that the criterion holds.

To mark criteria as met, append a checklist to the workpad in the entry that submits the mission for review:

```markdown
### 2026-05-01 16:10 — tester

- [x] "Endpoint POST /todos returns 201 with created todo body" — verified by `todos.test.ts:42`
- [x] "Validation error returns 400 with field-level error messages" — verified by `todos.test.ts:71`
- [x] "New unit tests cover happy path and validation failure" — coverage report in evidence packet
```

Conventions:

- Use `- [x]` for met, `- [ ]` for not yet met. A submission entry must have all `[x]`.
- Quote the criterion text verbatim — copy from frontmatter, do not paraphrase.
- Cite the evidence: a file:line reference, a screenshot path, an evidence-packet entry. Unsubstantiated checks are grounds for review rejection.
- If a criterion turns out to be wrong (typo, ambiguity, no longer applicable), do **not** silently delete it. Append a workpad note proposing the change, then update the frontmatter `acceptance` array, then bump `updated`.

A reviewer reading the workpad alongside the evidence packet should be able to verify every claim without re-running the tests themselves.

## Codex review state

Missions optionally carry a `codex` block in frontmatter that records
the state of the L8 cross-model adversarial review. The block is added
**automatically** the first time L8 runs against a mission — you do
not need to declare it by hand. Add it explicitly only when you want
to opt the mission into adversarial review up front (`required: true`)
or override the global per-mission iteration cap (`max_rounds`).

### Block fields

| Field                 | Type    | Default | Meaning                                                                                                                                                                                                                                          |
| --------------------- | ------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `required`            | boolean | `false` | When `true`, an adversarial review must actually happen: the loop refuses to terminate with `skipped` (it exits non-zero instead), and `review → done` is gated. See [The `required: true` completion gate](#the-required-true-completion-gate). |
| `max_rounds`          | integer | `3`     | Per-mission override of the global `max_iterations` config.                                                                                                                                                                                      |
| `last_verdict`        | enum    | `none`  | Most recent loop terminal state — see table below.                                                                                                                                                                                               |
| `last_review_path`    | string  | (unset) | Repo-relative path to the most recent `review.json` for quick lookup.                                                                                                                                                                            |
| `unresolved_findings` | integer | `0`     | Count of high/critical findings still open (for `partial-success`, the count of low/medium findings).                                                                                                                                            |
| `last_run_at`         | string  | (unset) | ISO 8601 datetime of the most recent L8 run. Bumped at each iteration start AND on terminal.                                                                                                                                                     |

### The `required: true` completion gate

`codex.required: true` means **an adversarial review must actually happen**. It
gates two different things, and they are easy to conflate:

| Transition       | What `required: true` does                                                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `doing → review` | The loop refuses to terminate `skipped` and exits non-zero; the build flow catches that and does not advance the mission. See `cross-model-review.md`. |
| `review → done`  | Enforced by `MissionTracker.canTransition()` (and therefore `moveMissionState()`). Passes on **either** of the two conditions below.                   |

**`review → done` passes when either holds:**

1. `codex.last_verdict === 'accepted'` — the reviewer signed off; or
2. a valid top-level **`human_adjudication`** record is present — a human
   explicitly accepted the disclosed residual findings.

**Route 2 exists because otherwise there is no honest way out.** When the review
budget is exhausted, all critical/high findings are resolved, and only disclosed
low/medium caveats remain, the reviewer's verdict is `partial-success` — and the
only ways to reach `done` were to rewrite the verdict, re-run the review until
the wording improved, or bypass the transition. All three falsify the record. A
gate whose only escapes are falsification is defective, not strict.

**The adjudication never rewrites the reviewer verdict.** It is a **top-level
sibling of `codex`**, not a field inside it, because `codex` holds what the
machine reviewer reported and human authority is a different fact.
`last_verdict` stays exactly what the reviewer said, forever.

```yaml
codex:
  required: true
  last_verdict: partial-success # unchanged, and stays unchanged
  unresolved_findings: 4
human_adjudication:
  actor: allen
  at: 2026-08-24T04:00:00Z
  adjudicated_verdict: partial-success # must equal codex.last_verdict
  no_critical_or_high_remaining: true
  remaining_findings: 4 # must equal codex.unresolved_findings
  remaining_low: 3 # severity distribution; low + medium
  remaining_medium: 1 # must equal remaining_findings
  accepted_obligations:
    - per-runtime execution-surface inventories before qualification
    - network-side observation before a provider may claim network denial
  rationale_ref: .planning/missions/review/M-0004/adversarial-review-findings.md
```

Write it with the `adjudicate` verb, never by hand:

```
node scripts/mission-cli.js adjudicate <M-NNNN>   --actor "<name>"   --low <int>   --medium <int>   --obligation "<text>" [--obligation "<text>" ...]   --rationale "<path-or-ref>"   [--at "<iso-8601-datetime>"]
```

- `--actor` is the human who decides. `--low` and `--medium` are the number
  of low and medium findings still open; together they must equal
  `codex.unresolved_findings`. Each `--obligation` names one thing being
  accepted or deferred; at least one is required. `--rationale` points at the
  written reasoning (a file path or another reference). `--at` defaults to now.
- The verb always records `adjudicated_verdict: partial-success` and
  `no_critical_or_high_remaining: true`. There is no flag for either, and none
  for the verdict or the reviewer's counts.
- It prints one JSON object, `{ id, path, human_adjudication }`, and exits `0`.
  Exit `1`: a missing or invalid flag, or a bad mission id. Exit `2`: no such
  mission. Exit `3`: the review cannot be adjudicated (the verdict is not
  `partial-success`, the counts do not add up to `codex.unresolved_findings`,
  or `codex.last_run_at` / `codex.last_review_path` is missing).
- **This is a human's decision.** An agent runs the verb only when a human has
  given it the actor, the counts, the obligations and the rationale for this
  mission. It is never a way for an agent to get a mission past the gate.

The verb is a thin wrapper over `MissionTracker.setHumanAdjudication(id,
record)`. That method refuses to touch any reviewer-reported field, refuses a
verdict that does not match what the reviewer actually returned, and refuses to
adjudicate a review that never ran or that was already `accepted`.
`mission-cli.js update` refuses `--field human_adjudication=…` and
`--field codex=…` (exit `1`): the first has this verb, the second is
written only by the L8 scripts.

**Invariants, all enforced in the schema.** They are checked by
`validateFrontmatter`, which runs on every write **and** is re-run by the
`review → done` gate — so a hand-edited file cannot bypass them. The setter is a
convenience, not the enforcement boundary.

- **Only `partial-success` is adjudicable.** That verdict means the review _ran
  to completion_ and left only low/medium findings. Every other non-accepted
  terminal means the review is **unfinished** — `exhausted` hit the budget with
  critical/high still open, `no-progress` stalled, `skipped` never ran,
  `findings-reported` resolved nothing — and unfinished is not the same as
  finished-with-acceptable-residue.
- **`adjudicated_verdict` must equal the current `codex.last_verdict`**, and
  **`remaining_findings` must equal the current `codex.unresolved_findings`.**
  This is the **staleness** guard: if the review is re-run and comes back
  different, the existing adjudication stops validating and stops unblocking
  completion, instead of silently outliving the state it was written for. The
  remedy is to re-adjudicate against the current review — **never** to edit the
  verdict to match the adjudication.
- **A completed review must exist.** `codex.last_run_at` and
  `codex.last_review_path` are both required: adjudication presupposes a review
  that ran, and the findings being accepted must be locatable.
- **The severity distribution is required and must balance.** `remaining_low +
remaining_medium` must equal `remaining_findings`. Since the total is itself
  cross-checked against the reviewer's own count, a critical or high finding
  would leave the distribution unable to balance — which is what makes
  `no_critical_or_high_remaining` mechanical rather than a self-assertion.
- `no_critical_or_high_remaining` must be exactly `true`.
- `accepted_obligations` must be non-empty. Accepting residual risk requires
  naming what is being accepted.
- **The residual findings stay in the evidence packet.** Adjudication accepts
  risk; it does not delete it.
- This is a **human authority record**. Treat it the way a governed approval is
  treated — not as a field to set because a gate is inconvenient.

### `last_verdict` values

The verdict reflects the loop's terminal state from the most recent
run. Single-shot reviews (`codex-review.js`) only produce three;
loop runs (`codex-review-loop.js`) can produce all six.

| Value               | Meaning                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `none`              | No L8 run has occurred yet.                                                                                                                            |
| `accepted`          | Reviewer signed off (single-shot `accept` or loop converged on `accept`).                                                                              |
| `partial-success`   | Loop terminated with only low/medium findings (none loop-eligible).                                                                                    |
| `findings-reported` | Findings reported without a fix attempt — single-shot `revise`/`reject`, or loop with `--no-fix`.                                                      |
| `exhausted`         | Loop hit `max_rounds` with high/critical findings still open.                                                                                          |
| `no-progress`       | Loop fix step ran but HEAD did not advance — Claude couldn't make a fix.                                                                               |
| `skipped`           | Codex was unavailable, disabled, the diff was empty, or the config was missing or defective (`config-absent`, `config-unparseable`, `config-invalid`). |

The full enum is exported as `CODEX_VERDICTS` from
`framework/lib/mission-schema.js`. Any value not on that list will be
rejected by frontmatter validation.

### Reading and writing the block

Always go through `MissionTracker` — never edit the codex block by
hand or via `mission-cli update --field codex.X=Y`. The block has
schema-validated invariants (`unresolved_findings ≥ 0`, valid
verdict enum, ISO datetime format) that the tracker enforces on
every write.

```js
const t = new MissionTracker({ root: ".planning/missions" });

t.getCodexState("M-0042");           // → { required, max_rounds, ... } | null
t.setCodexState("M-0042", { ... });  // shallow merge into existing block; creates if absent
t.clearCodexState("M-0042");         // removes the block entirely
```

Or via the CLI:

```bash
node scripts/mission-cli.js show M-0042 \
  | node scripts/json-field.js frontmatter.codex null
```

### Where the block surfaces

- **`/apes-status`** renders `codex.last_verdict` and
  `codex.unresolved_findings` for missions in `doing/` and `review/`.
- **`/apes-build`** reads `codex.last_verdict` after the L8 loop and
  branches its post-loop flow on it (Step 4.5 in `apes-build.md`).
- **`framework/scripts/codex-review.js`** writes `last_verdict`,
  `last_review_path`, `unresolved_findings`, `last_run_at` after every
  successful single-shot review.
- **`framework/scripts/codex-review-loop.js`** maintains the block
  across iterations and persists the terminal state when the loop
  ends.

See `cross-model-review.md` "Mission state surface" for the
end-to-end flow and which writer is responsible for which field.

## Anti-patterns

These are forbidden. CI hooks, reviewers, and skills should refuse to participate when they appear.

- **Editing missions in `done/`.** Done missions are immutable. If new information arrives, write a follow-up mission that references the done one in `depends_on`.
- **Skipping the `review` state.** Never `git mv` a file directly from `doing/` to `done/`. Review is where acceptance criteria are checked against evidence.
- **Modifying `id` after creation.** The ID is the mission's permanent name. Changing it breaks dependency lookups, branch naming, evidence packets, and the audit trail.
- **Creating a mission without acceptance criteria.** A mission with no `acceptance` is unverifiable, which means it is unfinishable. If the work is genuinely too small for criteria, it is too small for a mission — fold it into another mission's workpad.
- **Deleting a mission file.** Use the `canceled` state instead. The file and its history are part of the project's record.
- **Bundling unrelated work into one mission.** If two acceptance criteria do not share a single coherent outcome, they belong to two missions.
- **Editing prior workpad entries.** Append a correction below; do not rewrite history in place.
- **Using `done` as a holding pen for "almost done" work.** A mission in `done/` has merged, verified work behind it. "Almost done" stays in `review/`.
- **Re-using a canceled mission's ID.** IDs are sequential and never reused — even when canceled.

## Cross-references

- **`framework/skills/worktrees.md`** — How `workspace.branch` and `workspace.worktree` are materialized into an isolated git worktree for execution.
- **`framework/skills/evidence-packets.md`** — How verification output (test logs, coverage reports, screenshots) is captured and attached to a mission for review.
- **`framework/skills/testing.md`** — The verification pyramid (L0–L7) referenced by `verification.required_levels` and `verification.optional_levels`.
- **`framework/templates/mission-template.md`** — Canonical mission file template; copy when creating a new mission.
- **`ROADMAP.md`** (in the consuming project) — Source of phase IDs used in the optional `phase` field.

## Programmatic API

Every rule in this skill — ID format, FSM transitions, dependency resolution, workpad append format, frontmatter validation — is **enforced by a library**. Scripts and slash commands MUST go through that library; do not hand-roll parsing or `git mv` against mission files.

| Layer   | File                               | Purpose                                                                                                                                                                                                                                                                                                                                       |
| ------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Library | `framework/lib/mission-tracker.js` | `MissionTracker` class — identity, state, deps, workpad, active-mission, authoring. The canonical Node API.                                                                                                                                                                                                                                   |
| Library | `framework/lib/mission-parser.js`  | Frontmatter ↔ body splitting, scalar / list / nested-field accessors, acceptance-checkbox parsing, workpad-entry parsing.                                                                                                                                                                                                                     |
| Library | `framework/lib/mission-schema.js`  | Frozen `STATES`, `LEVEL_IDS`, `CURRENT_SCHEMA_VERSION`; `validateFrontmatter`, `migrateFrontmatter`.                                                                                                                                                                                                                                          |
| CLI     | `framework/scripts/mission-cli.js` | Thin shell-friendly wrapper. Every verb (`list`, `show`, `move`, `workpad`, `update`, `deps`, `active`, `set-active`, `clear-active`, `create`, `next-id`, `can-transition`) prints exactly one JSON object to stdout. Errors prefix `mission-cli:` to stderr. Exit codes: `0` ok, `1` invalid input, `2` not found, `3` precondition failed. |

**Use the library, not direct file manipulation.** Reading frontmatter with a one-off regex, computing the next mission ID by listing a directory, hand-writing a workpad block — every shape that previously appeared inline in scripts and slash commands now has a tested method on `MissionTracker`. Reaching past the library to `fs.readFileSync` a mission file is an anti-pattern: it bypasses validation, schema migration, and the FSM.

**Schema versioning.** Every mission carries an implicit `schema_version` (defaults to `1` for missions written before versioning). The library exports `CURRENT_SCHEMA_VERSION` and a `migrateFrontmatter` function that walks any older version forward to the current one. There are no migrations to apply today — the framework ships at v1 — but adding a new field shape later is a matter of bumping the constant and appending a `{ from, to, migrate(fm) }` record. Callers never need to special-case version numbers; `MissionTracker` migrates on read.

**Library boundary.** The library mutates the working tree (file writes, `git mv`) but never creates commits, branches, tags, or worktrees. Commit boundaries belong to the caller. This is documented at the top of `mission-tracker.js`.

Example (Node, in-process):

```js
const { MissionTracker } = require("./framework/lib/mission-tracker.js");
const t = new MissionTracker({ root: ".planning/missions" });

const id = t.generateNextId(); // → "M-0042"
t.createMission({ id, title: "Add POST /todos endpoint" });
t.appendWorkpadEntry(id, "scaffolded route");
const blockers = t.resolveUnmetDependencies(id); // → []
```

Example (shell, JSON-shaped):

```bash
node scripts/mission-cli.js list --state doing
node scripts/mission-cli.js show M-0042
node scripts/mission-cli.js move M-0042 review
node scripts/mission-cli.js workpad M-0042 "evidence packet generated"
```

If a future operation isn't expressible through the library, that is a library gap to fix — not a license to bypass.
