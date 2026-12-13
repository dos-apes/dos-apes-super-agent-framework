# Dos Apes Framework — Architecture v3

## Executive Summary

**What it does:** Takes a PRD → ships complete, tested product autonomously, run by the coding agent you already use: Claude Code by default (multi-agent orchestration through Agent Teams), or Gemini through Google's Antigravity CLI (`agy`).

**Core mechanism:** 15 skills, role-based agent spawning, gate-enforced task state machine, 9-level verification pyramid (L0–L8 with opt-in cross-model review), acceptance criteria verification loop, hook-enforced quality gates.

**Key shift from v2:** Added product analysis and orchestration roles. Tasks now follow a gate-enforced state machine (BACKLOG → MERGED). Every acceptance criterion must have a passing test before a task can be verified. The installer captures richer project context (product description, deployment target, testing strategy).

---

## Architecture Overview

```
                       ┌─────────────────────────┐
                       │   PRD / Idea / Mission   │
                       └────────────┬────────────┘
                                    │
                       ┌────────────▼────────────┐
                       │   /apes-build (lead)    │
                       └────────────┬────────────┘
                                    │
                       ┌────────────▼────────────┐
                       │  MISSION RESOLUTION      │
                       │  • PRD → generate todos  │
                       │  • --mission → resolve   │
                       │  • (none) → top of todo  │
                       └────────────┬────────────┘
                                    │
                       ┌────────────▼────────────┐
                       │  WORKSPACE ISOLATION     │
                       │  scripts/mission-worktree│
                       │  → .worktrees/M-NNNN/    │
                       └────────────┬────────────┘
                                    │
            ┌───────────────────────┼───────────────────────┐
            │                       │                       │
   ┌────────▼────────┐    ┌─────────▼─────────┐    ┌────────▼────────┐
   │    INGEST       │    │     PLAN          │    │    EXECUTE      │
   │ Product agent   │    │ Orchestrator      │    │ Build loop      │
   │ parses PRD →    │    │ creates tasks     │    │ per task with   │
   │ BACKLOG.md      │    │ with gates        │    │ state machine   │
   └─────────────────┘    └───────────────────┘    └────────┬────────┘
                                                            │
                       ┌───────────────────────────────────┤
                       │                                   │
            ┌──────────▼──────────┐               ┌────────▼─────────┐
            │  HOOKS (automatic)  │               │  VERIFICATION    │
            │ • guard main branch │               │ 9-level pyramid  │
            │ • TypeScript check  │               │ + acceptance     │
            │ • test on edit      │               │   criteria loop  │
            │ • structure check   │               │ + JSONL log per  │
            │ • auto-review(Stop) │               │   active mission │
            └─────────────────────┘               └────────┬─────────┘
                                                           │
                                            ┌──────────────▼─────────────┐
                                            │  EVIDENCE PACKET           │
                                            │  scripts/evidence-packet   │
                                            │  → review/M-NNNN/evidence/ │
                                            └──────────────┬─────────────┘
                                                           │
                                            ┌──────────────▼─────────────┐
                                            │  GIT WORKFLOW              │
                                            │  Branch → Commit → Tag →   │
                                            │  state mv → Merge to main  │
                                            └────────────────────────────┘
```

### Two Claude surfaces

Dos Apes spans two Claude surfaces. Claude Desktop handles **authoring** — interviewing the user, producing PRDs and mission stubs — via the skills in `framework/claude-desktop-skills/`. Claude Code handles **execution** — building from the missions — via the rest of the framework. The two surfaces are connected by mission files and PRDs as the canonical artifact: Claude Desktop writes them; Claude Code reads them and acts on them. Each surface has its own conventions (Claude Desktop skill files use `audience: claude-desktop` frontmatter; Claude Code skill files use the `name: / description:` shape) so the loaders don't conflate them.

### Runtimes

The execution surface is a **runtime**: the agent CLI that builds from missions. Two are supported, listed in `framework/scripts/runtimes.js`: `claude` (Claude Code, the default) and `agy` (Google Antigravity's CLI). The installer's `--runtime` flag takes one, a comma list, or `both`.

`framework/commands/*.md` and `framework/skills/*.md` are written for Claude Code and are the only source. Everything Antigravity needs is derived in `bin/cli.js` at install time:

| Claude Code | Antigravity | Derived by |
|-------------|-------------|------------|
| `.claude/commands/<name>.md`, `.claude/skills/<name>.md` | `.agents/skills/<name>/SKILL.md`, plus `references/part-N.md` when the file would pass 24,000 bytes | `emitAntigravitySkill` |
| `.claude/settings.json` hooks | `.agents/hooks.json` | `buildAntigravityHooksJson` |
| `CLAUDE.md` | `GEMINI.md` | `generateBrainFile` (one generator for both) |

A global install uses `~/.gemini/config/` in place of `.agents/`.

The hook scripts are shared. They speak Claude Code's contract (JSON with `tool_name` and `tool_input` on stdin, exit 2 to block). Antigravity's differs: a hook blocks only by exiting 0 and printing `{"decision":"deny"}`, the tool call arrives under other names, and the hook process starts in the directory that holds `hooks.json`. `framework/scripts/runtime-hook-adapter.js` bridges the two. It has four modes: `pre-guard` (fail closed: allow only when the guard exits 0), `post-advisory` (best effort), `session-start` and `stop-review`. It always exits 0 and prints one JSON object, and it answers before the hook's timeout, because under Antigravity a hook that times out does not block.

The agy contract was measured with `tools/agy-contract-probe.js` (repository only) on Windows with agy 1.5.25 and on macOS with agy 1.5.26. It has not been measured on Linux, and hook enforcement in the Antigravity IDE and desktop app is not verified.

A runtime is not a reviewer. In the L8 loop the runtime can be the **fixer** (`fixer` in `codex-review-config.json`: `claude` or `agy`); the reviewers stay `codex` and `copilot`. Before each agy fix the loop runs the installed PreToolUse hook on a forbidden command and continues only on a deny.

---

## Task State Machine

Every task follows this state flow. Each transition has a gate check enforced by `scripts/check-task-gates.sh`.

```
BACKLOG → READY → IN_PROGRESS → IN_REVIEW → IN_QA → VERIFIED → MERGED
```

| Transition | Gate | Enforced By |
|-----------|------|-------------|
| BACKLOG → READY | Has acceptance criteria + all blockers resolved | check-task-gates.sh |
| READY → IN_PROGRESS | Agent role assigned + branch exists | check-task-gates.sh |
| IN_PROGRESS → IN_REVIEW | L0 build + L1 types + L2 tests pass | check-task-gates.sh |
| IN_REVIEW → IN_QA | No critical review findings (confidence >= 90) | check-task-gates.sh |
| IN_QA → VERIFIED | All acceptance criteria have passing tests + coverage met | Tester agent |
| VERIFIED → MERGED | Full pyramid passes on merge branch | check-task-gates.sh |

---

## Role-Based Agent Teams

Each role loads specific skills and owns a bounded domain (see `skills/orchestration.md` for full details).

| Role | Skills Loaded | Owns |
|------|--------------|------|
| **Lead** | `product.md` + `orchestration.md` | Requirements analysis, task planning, coordination |
| **Architect** | `architecture.md` | System design, ADRs, interface contracts |
| **Builder** | `backend.md` + `frontend.md` + `devops.md` | Implementation + unit tests |
| **Tester** | `testing.md` + `browser-verification.md` + `observability.md` | Verification, coverage, E2E |
| **Reviewer** | `review.md` + `observability.md` | Code review, security audit |

**Role boundaries:** Product never writes code. Architect writes schemas and contracts, not implementation. Builder implements against Architect's contracts. Tester writes tests against Product's acceptance criteria. Reviewer reads and reports — never fixes directly.

---

## Core Components

### 1. Slash Commands (18)

Commands are the entry points. Each assembles the right team and workflow.

| Command | Team Assembled | Workflow |
|---------|---------------|----------|
| `/apes-build` | lead + architect + builder + tester + reviewer | Full PRD → product pipeline |
| `/apes-feature` | builder + tester | Plan → implement → test → commit |
| `/apes-fix` | debugger + tester | Reproduce → root cause → fix → verify |
| `/apes-refactor` | builder + reviewer | Preserve behavior → refactor → verify |
| `/apes-map` | analyst | Analyze codebase → generate context docs |
| `/apes-verify` | tester | Run 9-level verification pyramid (L0–L8) |
| `/apes-mission` | — (lead only) | Mission create / list / show / move / workpad |
| `/apes-evidence` | — (lead only) | Generate a mission's evidence packet |
| `/apes-codex-review` | reviewer | L8 cross-model review (Codex CLI or Copilot CLI, per `provider`). `--loop` for review-fix-review feedback loop |
| `/apes-test-e2e` | tester | Generate Playwright tests from stories |
| `/apes-test-visual` | tester | Screenshot comparison against baselines |
| `/apes-test-a11y` | tester | WCAG 2.1 AA compliance audit |
| `/apes-security-scan` | reviewer | npm audit + secrets + OWASP checks |
| `/apes-board` | — (lead only) | Kanban board with critical path |
| `/apes-gc` | reviewer | Codebase garbage collection sweep |
| `/apes-status` | — (lead only) | Show progress and git state |
| `/apes-metrics` | — (lead only) | Session and project metrics |
| `/apes-help` | — (lead only) | Command reference |

### 2. Skills (15)

Skills are domain knowledge files that teammates load. They replace v1's 12 agent definitions.

| Skill | File | Teaches |
|-------|------|---------|
| Architecture | `architecture.md` | System design, ADRs, ExecPlans, architecture rules |
| Backend | `backend.md` | APIs, database, auth, business logic |
| Frontend | `frontend.md` | Components, state, routing, a11y, responsive |
| Testing | `testing.md` | TDD, coverage gates, acceptance criteria verification |
| Browser | `browser-verification.md` | Playwright, visual regression, E2E gen |
| Design | `design-integration.md` | Figma MCP, design tokens, pixel validation |
| Review | `review.md` | Confidence-based code review, security audit |
| Product | `product.md` | PRD parsing, acceptance criteria, backlog structuring |
| Orchestration | `orchestration.md` | Agent roles, handoff contracts, parallel execution |
| Observability | `observability.md` | Structured logging, performance verification, health checks |
| DevOps | `devops.md` | Deployment pipelines, environments, platform config |
| Missions | `missions.md` | Mission file format, lifecycle, merge record, `codex` block, human adjudication |
| Worktrees | `worktrees.md` | Mission worktree management |
| Evidence packets | `evidence-packets.md` | Evidence packet format and review |
| Cross-model review | `cross-model-review.md` | L8 consumer protocol: triage, severity gate, terminal states |

### 3. Hook Scripts (14)

Deterministic quality enforcement. Fire regardless of agent behavior.

| Script | Hook Point | Purpose |
|--------|-----------|---------|
| `guard-main-branch.sh` | PreToolUse (Edit/Write) | Block edits on main |
| `guard-forbidden-commands.sh` | PreToolUse (Bash) | Block registry mutation, force pushes, refspec deletion and recursive-force `rm` in any spelling |
| `run-hook.js` | Launcher for the two guards above | Finds a bash that really runs (Windows: Git for Windows' own first; every candidate probed with `bash -c "echo ok"`), runs the script with stdin passed through and returns its exit code. `--blocking`: exit 0 only when the script exits 0; no working bash, a missing script, a kill or any code other than 0 → exit 2, so a guard that cannot run blocks instead of failing open. 4.1.0. |
| `hook-format-and-stage.sh` | PostToolUse (Edit/Write) | Prettier format + git add |
| `hook-typecheck.sh` | PostToolUse (Edit/Write) | TypeScript check on .ts/.tsx files |
| `check-structure.sh` | PostToolUse (Edit/Write) | Architectural boundary enforcement |
| `hook-test-related.sh` | PostToolUse (Edit/Write) | Run related tests on .test.* files |
| `track-modified-files.sh` | PostToolUse (Edit/Write) | Track files for auto-review |
| `check-task-gates.sh` | Explicit (orchestrator) | State transition enforcement |
| `check-coverage.sh` | Verify | Enforce 80% coverage |
| `check-secrets.sh` | Verify | Detect leaked secrets |
| `check-doc-drift.sh` | Verify | Warn on undocumented changes |
| `metrics-init.sh` | SessionStart | Initialize metrics JSON |
| `metrics-update.sh` | PostToolUse | Update file modification counts |

### 4. CI Workflows (3)

GitHub Actions for scheduled quality enforcement:

| Workflow | Schedule | Pipeline |
|----------|----------|----------|
| `weekly-quality.yml` | Monday 3am | Build → typecheck → lint → test (opt-in: variable `DOS_APES_WEEKLY_SWEEP`, secret `ANTHROPIC_API_KEY`; claude runtime only) |
| `dependency-audit.yml` | Biweekly | npm audit → update → test verify (opt-in: variable `DOS_APES_DEPENDENCY_AUDIT`; known not to succeed as written) |
| `post-merge-verify.yml` | On merge | Full verification pyramid |

The templates carry a placeholder where `setup-node` takes its version; the installer fills it (`.nvmrc` or `.node-version`, else `package.json` `engines.node`, else the installer's Node major) and never overwrites an existing workflow file.

---

## Mission Layer

The mission layer sits between strategic planning (roadmap phases) and tactical execution (the verification pyramid). A **mission** is the atomic unit of work — one focused outcome with its own acceptance criteria, verification requirements, and audit trail.

### Mission file as filesystem state machine

Missions live as single markdown files at `.planning/missions/<state>/M-NNNN-<slug>.md`. The five state directories — `todo`, `doing`, `review`, `done`, `canceled` — *are* the state machine. Transitions happen via `git mv`, so the audit trail is reconstructed from `git log --follow`. There is no separate state database.

```
.planning/missions/
├── todo/        ← created, not yet started
├── doing/       ← actively being implemented (one worktree per mission)
├── review/      ← evidence packet generated, awaiting human review
├── done/        ← closed with a merge record, immutable
└── canceled/    ← abandoned (record kept)
```

Each mission file has YAML frontmatter (machine-readable: id, state, dependencies, required verification levels, workspace branch) and a markdown body (`## Context`, `## Implementation notes`, `## Out of scope`, `## Workpad`). The workpad is append-only — the running log of what every agent did, with timestamped entries that survive across sessions.

### Workspace isolation via worktrees

Every `doing` mission runs in its own git worktree at `.worktrees/M-NNNN/`, on its own branch (`feat/m-nnnn-<slug>`). This unlocks parallel missions on the same repo without working-tree thrash and lets a mission survive across Claude Code sessions, machine reboots, and human takeover. Worktrees are managed by `scripts/mission-worktree.js` (zero-dep, pure Node, no shell). The script enforces git ≥ 2.20, validates mission ID format, sanitizes paths, and refuses to remove a worktree with uncommitted changes or whose mission isn't in `done`/`canceled`.

### Evidence packets — proof of work for review

When a mission is ready for review, `scripts/evidence-packet.js` assembles a single bundle at `.planning/missions/review/M-NNNN/evidence/`:

- `summary.md` — cover sheet (acceptance status, verification table, diff stats, links)
- `verification.jsonl` — full structured log of every verification run (level, outcome, duration, summary, freeform details)
- `diff-stats.txt` + `diff.patch` — what changed against the integration branch (`main` unless `.dos-apes/project-config.json` says otherwise)
- `auto-review.md` — most recent L0.5 auto-review output
- `screenshots/` — L7 visual artifacts when present

The generator **refuses** to produce a packet if any level in the mission's `verification.required_levels` lacks a passing entry. This is the validation moat: a mission cannot reach review without verifiable evidence that every required gate passed.

### Verification log — the source of truth

Since 4.3.0 a check is run through `scripts/verify-run.js <check>`: the check's level and command come from `.dos-apes/verification.json`, the output goes to `<mission dir>/verification/<level>-<check>-<stamp>.log`, and the runner appends one record with `source: "runner"`, the exit code, timings, `output_path` and `output_sha256`. The outcome comes from the exit code. Records carry a `source` (`runner`, `script`, `manual`; none means `legacy`). Only the runner verifies: `evidence-packet.js` marks a runner record verified when its output file matches its hash, and the L8 record (`script`, from `codex-review.js`) when the review file the mission records agrees with it; everything else is unverified and never sets a level's outcome. `--strict` refuses an unverified `pass` and a level whose latest verified result is `fail`. The file tools are kept off the log and the output directory by `guard-evidence-files.sh`; a shell can still write them, so L8 and a clean-clone re-run are the independent controls.

Each verification script (`check-coverage.sh`, `check-secrets.sh`, etc.) appends a JSONL record to `.planning/missions/<state>/M-NNNN/verification.jsonl` via `scripts/log-verification.js` (handed to the runner instead when the script was started by it, so one run is one record; run outside the runner the record is `manual`. The helper resolves the active mission from `.planning/active-mission` (a single-line file, set when a mission moves to `doing`) and degrades gracefully — if no active mission, it warns to stderr and exits zero so the verification pipeline never blocks on logging. The L8 entry is the exception: it is written to the mission that was reviewed (resolved by `lib/review-target.js`), not to whichever mission is active.

Schema:

```json
{
  "timestamp": "2026-04-30T15:23:01Z",
  "level": "L2",
  "level_name": "Unit Tests",
  "outcome": "pass",
  "duration_ms": 12340,
  "details": { "runner": "vitest", "count": 47 },
  "summary": "All 47 unit tests passed"
}
```

### State transition gates

| Transition           | Gate                                                                               |
|----------------------|------------------------------------------------------------------------------------|
| todo → doing         | Every `depends_on` mission is in `done/`                                           |
| doing → review       | Every level in `verification.required_levels` has a `pass` entry; evidence packet exists |
| review → done        | Evidence packet exists; reviewer has approved; a valid `merge` block is recorded (`record-merge`, enforced by `canTransition`, 4.0.0); the codex gate when `codex.required` |
| review → doing       | Allowed (rejected revision); workpad records the rejection reason                  |
| any → canceled       | Allowed except from `done`; workpad records the cancellation reason                |

Gates are enforced by the slash commands (`/apes-mission move`, `/apes-build`) and by the evidence-packet generator. Two `review → done` gates are enforced lower down, in `MissionTracker.canTransition`, so no caller can go around them: the merge record, and the codex gate for a mission with `codex.required`. A mission cannot skip `review`, and `done` is terminal.

### Integration branch and merge record

`.dos-apes/project-config.json` has one key, `integration_branch` (default `main`; the installer writes the file when it is absent). `lib/project-config.js` reads it from the root its caller passes: L8 reviews and `record-merge` pass the main checkout, so a branch cannot choose the base it is reviewed against; `mission-worktree.js` and `evidence-packet.js` pass the checkout they run in. The branch is resolved locally first, then as `origin/<branch>`. It is the base for mission worktrees and `sync`, the diff base for evidence packets and L8 reviews, and the branch a merge is verified against.

A mission records how it left review in a `merge` frontmatter block, which has two shapes and two writers:

| Command | Block |
|---------|-------|
| `mission-cli.js record-merge <id> [--commit <sha>]` | `{ merged: true, commit, branch_tip, integration_branch, merged_at }`, after verification |
| `mission-cli.js record-merge <id> --none --reason "<text>"` | `{ merged: false, reason }` |

Verification is by content, because under squash merges the branch tip is never an ancestor of the integration branch: the branch tip is replayed onto the candidate commit's first parent with `git merge-tree --write-tree` (git 2.38+) and must reproduce the candidate's tree exactly. The mission branch comes only from `workspace.branch` and the integration branch only from project config. `updateFrontmatter`, `writeMission` and `update --field merge=…` refuse to touch the block. Closeout order: merge, `record-merge`, move to `done`, then delete the branch; `record-merge` needs the branch. Details: `framework/skills/missions.md`, "Merge record".

### Mission operations (4.5.0)

Five things a mission needs around the build itself, each a small deterministic script:

- **Disk.** `lib/disk.js` reads free space with `fs.statfsSync` and compares it with `min_free_gb` (project config, default 5). `scripts/check-disk.js` exits 0 (enough, or cannot check), 3 (too little) or 1 (bad config). `mission-worktree.js create` runs the same check and refuses below the threshold unless `--force`; `list --sizes` shows what each worktree costs. A check that cannot read the number never blocks.
- **Closeout.** `lib/closeout.js` runs from `mission-cli.js move <id> done`, after the move. It removes the mission's worktree only with a merge record, a clean tree and HEAD at the recorded `branch_tip` (plain `git worktree remove`, never forced), and otherwise leaves it and says why. Then it runs the project's `cleanup_commands`, read from the copy of `project-config.json` committed on the integration branch (a fully qualified ref resolved to a commit), so a mission branch or an uncommitted edit cannot supply them. Failures are reported, never fatal. Known limit, unchanged from 4.4.0: the name of the integration branch is itself read from the checkout.
- **Resume.** `lib/resume.js` computes a brief from git, the mission file, the verification log, the packet and the delivery check: state, what is committed, pushed and uncommitted, which levels have a verified pass, and the next `/apes-build` step. `mission-cli.js resume-brief <id>` prints it; it writes nothing. `/apes-build --mission <id> --resume` starts from it.
- **Numbers.** `MissionTracker.generateNextId` takes the highest number across the checkout, every local and remote-tracking branch (`git for-each-ref`, `git ls-tree`) and every linked worktree, and reports when it could only see the checkout. Any tracker operation throws `DUPLICATE_MISSION_NUMBER`, naming both files, when two files in the checkout share a number. `mission-cli.js validate` reports the same and filename/`id` mismatches with exit 3.
- **Resubmit.** `evidence-packet.js generate` moves a packet that a rejection carried back to `doing/<id>/evidence/` into `review/<id>/evidence/attempt-<n>/` before writing the new one, so the move back to review no longer collides, and each earlier packet stays readable.

The verification runner also takes a declared retry (`"retries": 0|1|2` on a check): each attempt is its own entry and output file, and the packet names the attempt that passed.

### Installer: upgrading hooks in place (4.5.0)

`bin/hook-upgrade.js` holds the rules; `bin/hook-history.json` lists every hook shape a release shipped, generated from the release tags by `tools/build-hook-history.js` (repository only). A hook is replaced only when it equals a shipped shape. For Antigravity the unit is the whole `"dos-apes"` group of `.agents/hooks.json`, compared by a hash that ignores the adapter's path; only that group's bytes are rewritten. For Claude Code there is no framework-owned group, so the unit is one handler whose command runs a framework script; a missing handler is added only when it first shipped after the version the file records, and only the `hooks` value and the recorded version are rewritten. Edits, removals and everything unrecognised are reported and left alone. After each release that changes a hook, regenerate the history; `bin/hook-upgrade.test.js` fails when a released version is missing from it.

### Relationship to roadmap phases

Phases (`.planning/ROADMAP.md`) are *strategic*; missions are *tactical*. A mission may claim a phase via the optional `phase` frontmatter field, but standalone missions are first-class — bug fixes and quick wins don't need a phase. The phase field is informational only; execution doesn't consult it.

---

## Library Layer (`framework/lib/`)

Underneath the scripts that operate on mission state lives a small library
of pure Node modules. The library is the **canonical interface for mission
operations** — every script that reads, writes, transitions, or scaffolds
a mission goes through it. Inline `node -e` blocks in commands and ad-hoc
regex parsers in scripts have been retired in favor of one tested API.

| Module | Responsibility |
|--------|----------------|
| `mission-schema.js` | Frozen constants (`STATES`, `LEVEL_IDS`, `CURRENT_SCHEMA_VERSION`), frontmatter validation, and the migration framework. No I/O. |
| `mission-parser.js` | Frontmatter ↔ body splitting, scalar/list/nested-field accessors, acceptance-checkbox parsing, workpad-entry parsing. No I/O. |
| `mission-tracker.js` | The `MissionTracker` class — identity (ID generation, lookup), state (FSM-validated transitions, list-by-state, the `review → done` merge-record and codex gates), dependencies (unmet/cycles), workpad (timestamped append), active-mission (read/write/clear), verification-log path resolution, authoring (`createMission`), the codex block (`setCodexState`), human adjudication (`setHumanAdjudication`), and the merge record (`recordMerge`, `recordNoMerge`). |
| `project-config.js` | Reads `.dos-apes/project-config.json`. `getIntegrationBranch(root)` (default `main`; an unsafe value is refused), `resolveIntegrationRef` (local branch, then `origin/<branch>`), `resolveReviewBase` (`--base`, `integration_branch`, `diff_base` → `base_source`). 4.0.0. |
| `review-target.js` | The one workspace resolver for L8 and the verification log: which copy of the mission file (invoking worktree, then project root → `mission_source`), which head (`workspace.branch`, declared worktree root, project root, or the invoking checkout without a mission → `head_source`; a `merge` block never changes it, `merged_as` makes the runner refuse), where the fix step runs (`resolveFixCwd`), which working-tree files, and where the codex block and the verification entry are written. 4.0.0. |

**Schema versioning.** Every mission carries a `schema_version`. The
framework ships at version 2 (version 2 added the `codex` block); a
version 1 mission is migrated in memory when it is read and written back
in the new form on its next write. Bumping
`CURRENT_SCHEMA_VERSION` and appending a `{ from, to, migrate(fm) }`
record to `MIGRATIONS` is the only change required to introduce a new
schema version; `migrateFrontmatter` walks the chain automatically.

**Library principles** (documented at the top of `mission-tracker.js`):

- All filesystem operations are synchronous — the framework's hooks run
  synchronously, and the tracker must compose with them.
- Every write is validated by `mission-schema.validateFrontmatter` before
  touching disk.
- `id` is immutable once a mission exists; mutation methods reject
  attempts to change it.
- The library calls `git mv` (which stages the rename) but **never
  creates commits, branches, tags, or worktrees**. Commit boundaries
  belong to the caller.
- Zero npm dependencies. Pure Node built-ins.

**Pluggable storage backends.** The current `MissionTracker` reads and
writes mission files on the local filesystem under `.planning/missions/`.
The same API surface — `findMissionById`, `listMissionsByState`,
`moveMissionState`, `appendWorkpadEntry`, etc. — is shaped to admit
alternative backends without changing callers. A future Linear or GitHub
Issues adapter would implement the same methods against a remote source
of truth, leaving every script and command in place. No backend other
than the filesystem ships today; the section flags the intent so the
abstraction is preserved as the library grows.

**Programmatic CLI.** `framework/scripts/mission-cli.js` is a thin
wrapper that exposes every `MissionTracker` verb as a subcommand
(`list`, `show`, `next-id`, `move`, `workpad`, `update`, `deps`,
`active`, `set-active`, `clear-active`, `create`, `can-transition`,
`record-merge`, `adjudicate`, `resume-brief`, `validate`).
Every verb prints exactly one JSON object on stdout; errors prefix
`mission-cli:` to stderr. Exit codes: `0` ok, `1` invalid input, `2`
not found, `3` precondition failed. Slash-command bodies and external
tooling call this script instead of hand-rolling Node snippets.

---

## Verification Pyramid (9 Levels)

```
┌─────────────────────────────────────────────────────────────┐
│ L8: Adversarial Review │ Cross-model review (Codex/Copilot)  │
│ L7: Visual Regression  │ Screenshot diff vs baselines       │
│ L6: E2E / Browser      │ Playwright + agent-browser          │
│ L5: Security Scan      │ npm audit + gitleaks + semgrep      │
│ L4: UI Integration     │ Component used in app?              │
│ L3: Integration Tests  │ API + E2E tests                     │
│ L2.5: Coverage Gate    │ 80% threshold (configurable)        │
│ L2: Unit Tests         │ Function-level tests                │
│ L1: Static Analysis    │ TypeScript + ESLint                 │
│ L0.5: Auto Review      │ Stop hook (fires automatically)     │
│ L0: Build              │ Does it compile?                    │
└─────────────────────────────────────────────────────────────┘
```

**Enforcement tiers:**
- L0–L2.5: **Deterministic** — hooks fire on every edit
- L3–L5: **Automated** — scripts run on verify
- L6–L7: **Comprehensive** — requires Playwright MCP configured
- L8: **External** — requires a reviewer CLI (Codex or Copilot); opt-in; **fails open**, except for a mission that sets `codex.required`

### External Reviewers (L8)

L8 introduces a new pattern: a *second* model reviews the diff produced by the *first*. Two reviewer CLIs are supported, selected by the config key `provider`: OpenAI's Codex CLI (`codex`, the default) and the GitHub Copilot CLI (`copilot`). The surrounding contracts (config schema, prompt template, findings schema, consumer protocol) are model-agnostic, and each reviewer sits behind an adapter in `scripts/codex-providers.js`. Gemini through the Antigravity CLI (`agy`) has no adapter: in a headless canary run with `--sandbox` it wrote a file and ran a shell command, and a reviewer must not be able to change anything.

**Architectural properties:**

| Property              | Why                                                                                              |
|-----------------------|--------------------------------------------------------------------------------------------------|
| Opt-in                | The framework must remain fully functional without an external CLI dependency. Default off.     |
| Capability-gated      | For `codex`, `scripts/codex-check.js` runs an actual `--output-schema` round-trip; for `copilot`, the binary must answer `--version`. The result is cached for 24h, keyed on provider and model. |
| Fails open            | Any L0–L7 success must end in a green pyramid verdict regardless of L8 state (offline, disabled, rate-limited). By default L8 produces evidence, not gates. |
| Required reviews      | A mission with `codex.required: true` turns L8 into a gate: the loop may not end `skipped`; reviewer settings, prompt and schema must be tracked at the base revision or the run is refused; the diff base is the integration branch only; and `review → done` needs an `accepted` verdict or a valid `human_adjudication` record (`MissionTracker.setHumanAdjudication`; only `partial-success` is adjudicable, and the reviewer's verdict is never rewritten). |
| Trust model           | A required review guarantees that the branch under review cannot relax its own review. It does not guard against whoever can change the integration branch or the scripts on disk, and says nothing about review quality. Stated in full in `templates/codex-review-config.README.md`, "Trust model". |
| Severity-gated loop   | `scripts/codex-review-loop.js` only re-iterates on high/critical findings (configurable). Low/medium are reported but never auto-fixed. |
| Six terminal states   | `accepted`, `partial-success`, `findings-reported`, `exhausted`, `no-progress`, `skipped` — each maps to a distinct downstream action in `/apes-verify` and `/apes-build`. |
| Provider seam (3.8.0) | `scripts/codex-providers.js` holds one adapter per reviewer CLI (`codex`, `copilot`): binary names, `buildArgs`, `preparePrompt`, `readReview`, `checkReady`. `codex-review.js` selects it from the explicit config key `provider` and applies one shared validator to every provider's output. Verdicts from different providers or models are not comparable within one mission. |
| Settings from base (3.8.0) | Reviewer settings are read from the config at the merge-base (`git show <merge-base>:.dos-apes/codex-review-config.json`), falling back to the working tree only when the file is untracked there; the record's `settings_source` says which. The sandbox is forced `read-only`. |
| Contract from base (3.9.0) | The prompt template and the review schema follow the same rule, per file: read at the merge-base when tracked there, else from the working tree. `--contract working-tree` forces the working tree and is refused (exit 1) when the mission declares `codex.required` true or non-boolean; the record's `contract_source` says `base`, `working-tree` or `mixed`. |
| Classified failures (3.8.0) | A failed review exits 1 with a machine-readable `kind` and the observed duration. `timeout` means `ETIMEDOUT` only; a signal without it is `terminated`. |
| Cross-platform stdin  | The prompt always goes on the reviewer's stdin via spawnSync `input` (3.8.0; earlier releases passed it positionally under ~7KB), which has no argv ceiling and keeps diff text out of cmd.exe — uniform across PowerShell/cmd/bash. |

**Files involved:**

- `scripts/codex-check.js` — prerequisite verifier
- `scripts/codex-review.js` — single-shot review primitive
- `scripts/codex-providers.js` — reviewer-CLI adapters (`codex`, `copilot`)
- `scripts/codex-review-loop.js` — review-fix-review loop driver
- `framework/skills/cross-model-review.md` — consumer protocol (triage / fix / terminal states)
- `framework/commands/apes-codex-review.md` — slash command (single-shot, `--loop`, `--enable`/`--disable`/`--status`)
- `.dos-apes/codex-review-{config.json,prompt.md,schema.json}` — runtime artifacts (per-project, BOM-free)
- `.dos-apes/codex-capabilities.json` — readiness cache (24h TTL, keyed on provider + model)

The mission verification log (`log-verification.js`) recognizes `L8` as `Adversarial Review` so L8 results land in `verification.jsonl` alongside the other levels — the evidence-packet generator's required-levels check sees it like any other.

**Mission-native review state (3.4.0).** L8 review state is surfaced in mission frontmatter via the `codex` block (schema v2). The single-shot script and the loop driver both write `last_verdict`, `last_review_path`, `unresolved_findings`, and `last_run_at` through `MissionTracker.setCodexState` — no direct frontmatter writes anywhere in the L8 stack. `/apes-build` reads `codex.last_verdict` from the mission file (rather than parsing loop stdout) to decide its post-L8 branch; `/apes-status` renders the verdict and unresolved-finding count for missions in `doing/` and `review/`. Setting `codex.required: true` on a mission makes `skipped` a hard error: the loop exits non-zero and `/apes-build` refuses to advance the mission to review when the reviewer was unavailable. It also gates `review → done` (see "Required reviews" above). See `framework/skills/missions.md` "Codex review state" and `framework/skills/cross-model-review.md` "Mission state surface".

---

## Git Workflow

### Branch Strategy

```
main (protected by guard-main-branch.sh)
  ├── feat/phase-1-foundation    → squash merge
  ├── feat/phase-2-core          → squash merge
  └── feat/phase-3-polish        → squash merge
```

### Task-Level Tags

After each verified task:
```
git tag phase-1/task-1-complete
git tag phase-1/task-2-complete
```

Enables precise rollback: `git reset --hard phase-1/task-2-complete`

### Approval Gates

Tasks prefixed with `[APPROVAL]` block downstream work until human confirms in chat. Used for architecture decisions, design reviews, and deployment authorization.

---

## State Management

### .planning/ Directory

| File | Purpose | Update Frequency |
|------|---------|------------------|
| PROJECT.md | Vision, target users, success criteria | Once at init |
| ROADMAP.md | Phase breakdown, status | Per phase |
| BACKLOG.md | Structured requirements with acceptance criteria | Once at ingest |
| MEMORY.md | Cross-session learnings, capability gaps | Continuously |
| ARCHITECTURE_RULES.md | Dependency direction + boundary walls | Per architecture change |

### Tasks API (Native)

Claude Code's Tasks API replaces v1's manual STATE.md and PLAN.md:
- Task creation with dependencies and acceptance criteria
- Gate-enforced state transitions (BACKLOG → MERGED)
- Dependency resolution for parallel execution

---

## Separation of Concerns

| Layer | What | How |
|-------|------|-----|
| **Skills** | Teach | Domain knowledge, patterns, anti-patterns |
| **Commands** | Assemble | Team composition, workflow sequencing |
| **Hooks** | Enforce | Deterministic quality checks on every action |
| **Scripts** | Implement | The actual verification and gate logic |
| **CI** | Schedule | Automated maintenance and quality sweeps |
| **Templates** | Scaffold | PRDs, ADRs, ExecPlans, architecture rules, CLAUDE.md |

---

## File Inventory (114 shipped files)

```
framework/
├── settings.json                    # Hooks, permissions, MCP, env
├── settings.README.md               # Permission policy rationale (installed beside settings.json)
├── lib/                             # Library layer — canonical mission API
│   ├── mission-schema.js            # Frozen constants + validation + migration
│   ├── mission-parser.js            # Frontmatter / body / acceptance / workpad parsing
│   ├── mission-tracker.js           # MissionTracker — identity, state, deps, workpad, authoring, merge record
│   ├── project-config.js            # .dos-apes/project-config.json — integration branch (4.0.0)
│   ├── review-target.js             # Mission file + review head resolver for L8 and the verification log (4.0.0)
│   ├── disk.js                      # Free-space check and worktree sizes (4.5.0)
│   ├── closeout.js                  # Worktree removal and cleanup commands at move-to-done (4.5.0)
│   └── resume.js                    # The resume brief (4.5.0)
├── commands/                        # 18 slash commands
│   ├── apes-build.md                # Mission-aware build (now invokes L8 loop pre-packet)
│   ├── apes-feature.md
│   ├── apes-fix.md
│   ├── apes-refactor.md
│   ├── apes-map.md
│   ├── apes-mission.md              # Mission CRUD + state transitions
│   ├── apes-evidence.md             # Generate evidence packets
│   ├── apes-verify.md               # 9-level pyramid (L8 single-shot, fails open)
│   ├── apes-test-e2e.md
│   ├── apes-test-visual.md
│   ├── apes-test-a11y.md
│   ├── apes-security-scan.md
│   ├── apes-codex-review.md         # L8 — single-shot / --loop / --enable / --disable / --status
│   ├── apes-board.md
│   ├── apes-gc.md
│   ├── apes-status.md               # Mission-aware status dashboard
│   ├── apes-metrics.md
│   └── apes-help.md
├── skills/                          # 15 domain skills + README
│   ├── architecture.md
│   ├── backend.md
│   ├── frontend.md
│   ├── testing.md                   # Verification log schema + 4 enforcement tiers
│   ├── browser-verification.md
│   ├── design-integration.md
│   ├── review.md
│   ├── product.md
│   ├── orchestration.md
│   ├── observability.md
│   ├── devops.md
│   ├── missions.md                  # Mission file format and lifecycle
│   ├── worktrees.md                 # Worktree management for missions
│   ├── evidence-packets.md          # Evidence packet format
│   ├── cross-model-review.md        # L8 consumer protocol
│   └── README.md
├── scripts/                         # 31 shipped hook + helper scripts (tests and fixtures do not ship)
│   ├── guard-main-branch.sh
│   ├── guard-forbidden-commands.sh  # PreToolUse (Bash) deny backstop
│   ├── run-hook.js                  # Runs a guard with a bash that works; --blocking exits 2 when none does (4.1.0)
│   ├── hook-format-and-stage.sh
│   ├── hook-typecheck.sh
│   ├── hook-test-related.sh
│   ├── track-modified-files.sh
│   ├── check-coverage.sh            # Logs to active mission's verification.jsonl
│   ├── check-secrets.sh             # Logs to active mission's verification.jsonl
│   ├── check-doc-drift.sh           # Logs to active mission's verification.jsonl
│   ├── check-task-gates.sh
│   ├── check-structure.sh
│   ├── metrics-init.sh
│   ├── metrics-update.sh
│   ├── metrics-summary.js           # Renders the /apes-metrics session block
│   ├── mission-cli.js               # Thin CLI wrapper around MissionTracker (JSON I/O); record-merge
│   ├── mission-next.js              # Next unblocked mission in todo/
│   ├── mission-filter.js            # Filter the mission list by phase / label
│   ├── mission-dashboard.js         # /apes-status dashboard
│   ├── json-field.js                # Print one field of a JSON document
│   ├── mission-worktree.js          # Worktree create/sync/remove/list (Node, zero-dep)
│   ├── verify-run.js                # Runs a named check; output file + one "runner" log entry
│   ├── guard-evidence-files.sh      # PreToolUse: file tools off verification.jsonl / verification/
│   ├── log-verification.js          # Recognizes L0–L8; graceful when no active mission
│   ├── evidence-packet.js           # Generate the proof-of-work bundle
│   ├── codex-check.js               # L8 — prerequisite check + capability cache
│   ├── codex-config.js              # L8 — shared config loader
│   ├── codex-envelope.js            # L8 — result classifier for /apes-verify
│   ├── codex-review.js              # L8 — single-shot review primitive
│   ├── codex-providers.js           # L8 — reviewer-CLI adapters (codex, copilot)
│   ├── codex-review-loop.js         # L8 — review-fix-review loop driver; fixer claude or agy (4.2.0)
│   ├── runtimes.js                  # Runtime registry: claude, agy (4.2.0)
│   └── runtime-hook-adapter.js      # Hook scripts under Antigravity's hook contract (4.2.0)
├── ci/                              # 3 CI workflows
│   ├── weekly-quality.yml
│   ├── dependency-audit.yml
│   └── post-merge-verify.yml
├── templates/                       # 14 templates
│   ├── CLAUDE-TEMPLATE.md
│   ├── PRD-TEMPLATE.md
│   ├── ROADMAP-TEMPLATE.md          # Phases + auto-tracked missions
│   ├── mission-template.md          # Canonical mission file format
│   ├── adr-template.md
│   ├── execplan-template.md
│   ├── architecture-rules-template.md
│   ├── pipeline-test-scenario.md
│   ├── multi-repo-config.json
│   ├── project-config.json          # integration_branch (copied to .dos-apes/ on init)
│   ├── codex-review-config.json     # L8 config template (copied to .dos-apes/ on init)
│   ├── codex-review-config.README.md
│   ├── codex-review-prompt.md       # Reviewer prompt template (placeholders)
│   └── codex-review-schema.json     # JSON schema for the reviewer's structured output
└── claude-desktop-skills/           # 4 authoring skills (Claude Desktop side)
    ├── dos-apes-authoring.md        # Parent router skill
    ├── authoring-prd-missions.md    # Greenfield PRD workflow
    ├── authoring-feature-missions.md# Brownfield feature workflow
    └── authoring-bugfix-missions.md # Bugfix workflow
```

Plus: `bin/cli.js`, `package.json`, `assets/banner.txt`, `README.md`, `LICENSE`

---

## v2 → v3 Migration

| v2 | v3 | Rationale |
|----|-----|-----------|
| 7 skill files | 11 skills (+ product, orchestration, observability, devops) | Agents need product analysis, coordination patterns, runtime diagnosis, and deployment knowledge |
| Ad-hoc task tracking | Gate-enforced state machine (BACKLOG → MERGED) | Mechanical enforcement over documentation |
| Verification at end of phase | Verification at every state transition | Catch issues early, not at merge time |
| 13 slash commands | 15 commands (+ /apes-board, /apes-gc) | Kanban visibility and periodic codebase cleanup |
| 10 hook scripts | 12 scripts (+ check-task-gates.sh, check-structure.sh) | Gate enforcement and architectural boundary checking |
| 3-question installer | 6-question installer with project context | Product description, deployment target, testing strategy flow into generated files |
| No acceptance criteria loop | Every criterion must have a passing test | Closes the gap from product intent to verified implementation |
| 4 templates | 7 templates (+ execplan, architecture rules, pipeline test) | Richer scaffolding for builder handoffs and boundary enforcement |

---

## Version History

| Version | Date | Changes |
|---------|------|---------|
| 4.5.0 | 2026-12 | Mission operations (M-0021). `check-disk.js` and a free-space check before a worktree is created (`min_free_gb`); the move to done removes a merged, clean worktree and runs the project's committed `cleanup_commands`; `mission-cli.js resume-brief` and `/apes-build --mission <id> --resume`; mission numbers taken across every branch and worktree, duplicates stop the tracker, `mission-cli.js validate`; a rejected mission can be resubmitted and earlier packets are kept under `evidence/attempt-<n>/`; a re-install upgrades framework hooks in `.agents/hooks.json` and `.claude/settings.json` (`--dry-run` previews); a check may declare up to two retries. M-0020 closed out. |
| 4.4.0 | 2026-12 | Review policy, escalation rules and delivery gate (M-0020). Findings stay visible and the prompt has a blocking bar; `.dos-apes/review-policy.json` (read at the merge-base) sets escalation, owner or delegate adjudication, the delivery gate and evidence caps; `escalation-check.js`, `adjudicate-delegate.js`, `check-delivery.js`, `stop-delivery-gate.js`; `language` in `project-config.json`. |
| 4.3.0 | 2026-12 | Evidence integrity and CI templates (M-0019). `verify-run.js <check>` runs the checks named in `.dos-apes/verification.json`, keeps each run's output and writes one log entry whose outcome is the exit code; entries carry a `source`; `evidence-packet.js --strict` refuses an unverified `pass` and `/apes-build` uses it before review; `guard-evidence-files.sh` keeps the file tools off the log. L8 reviews are stored per mission and copied into the packet. Workflow templates take their Node version at install, `weekly-quality.yml` is opt-in and claude-only, existing workflow files are never overwritten. `--yes` asks nothing; a prompt at end of input exits 1. M-0018 closed out. |
| 4.2.1 | 2026-12 | Hotfix (M-0018). Published packages 3.0.0, 3.3.0, 3.4.0 and 3.6.0 through 4.2.0 contain CRLF line endings, shell scripts included; bash on macOS and Linux cannot run them. `.gitattributes` (`* text=auto eol=lf`), a test over the exact npm pack file set, a `prepublishOnly` gate (`tools/check-pack-eol.js`, repository only) and an installer that writes `*.sh` with LF. The installer's "Next steps" text follows `--runtime`. M-0017 closed out. |
| 4.2.0 | 2026-12 | Antigravity (`agy`) as a second runtime (M-0017). `--runtime claude\|agy\|both` in the installer; an agy install writes `.agents/skills/<name>/SKILL.md` (split under `references/` past 24,000 bytes), `.agents/hooks.json` and `GEMINI.md`. `runtimes.js` is the registry; `runtime-hook-adapter.js` runs the hook scripts under Antigravity's contract and fails closed for guards. The L8 loop's fixer is configurable (`fixer`, `fixer_model`) with a live guard check before each agy fix; reviewers are unchanged. `mission-cli.js adjudicate` records a human adjudication. agy evidence is for Windows, agy 1.5.25; macOS, the IDE and the desktop app are unverified. A Claude Code install gains two scripts and is otherwise unchanged. M-0016 closed out. |
| 4.1.1 | 2026-12 | Documentation only (M-0016). README rewritten as a guide to the current release; stale counts and statements corrected here and in `framework/skills/README.md`. No code change. M-0015 closed out. |
| 4.1.0 | 2026-12 | Hook runner and repository CI (M-0015). The two PreToolUse guards are launched as `node scripts/run-hook.js --blocking scripts/<guard>.sh` instead of `bash scripts/<guard>.sh`: a `bash` on PATH that cannot run anything (the WSL launcher with no usable distribution) made the hook exit 1, which Claude Code does not treat as a block, so the guards failed open. `run-hook.js` picks a bash that passes `bash -c "echo ok"` (Windows: `CLAUDE_CODE_GIT_BASH_PATH`, then Git for Windows' bash derived from git's location, then PATH) and exits 2 when there is none. Existing installs keep their old hook lines; the CHANGELOG gives the two lines to paste. The other hooks are unchanged. This repository gets its own CI, `.github/workflows/test.yml` (`npm test` on pull requests and pushes to `main`; ubuntu-latest and windows-latest; Node 22 and 24; not shipped) (M-0010). M-0014 closed out with the first real `record-merge`. |
| 4.0.0 | 2026-12 | Merge provenance, integration branch, one review-target resolver (M-0014). **Breaking:** `review → done` needs a valid `merge` block, written only by `mission-cli.js record-merge <id> [--commit <sha>]` (verified by content: `git merge-tree --write-tree` of the branch tip onto the candidate's first parent must reproduce the candidate's tree) or `record-merge <id> --none --reason`; a mission in review at upgrade needs one of the two before it can close. `.dos-apes/project-config.json` names the `integration_branch` (`lib/project-config.js`), used for worktree bases, sync, evidence diffs and the review base (`base_source`). `lib/review-target.js` resolves the mission file (invoking worktree, then project root) and the review head (`workspace.branch`, declared worktree root, project root; the invoking checkout's HEAD without a mission; a merged mission is not reviewable) for `codex-review.js`, `codex-review-loop.js` and `log-verification.js`; records carry `mission_source` and `head_source`; the L8 log entry goes to the reviewed mission, not the active one; a worktree can tighten its review but not relax it; a `codex.required` review takes settings, prompt and schema from the base revision or is refused, and is diffed against the integration branch only; the loop's fix step runs in the checkout under review (`fix_cwd_source`); shipped commands no longer pin `--base main`. M-0013 closed out. |
| 3.9.0 | 2026-12 | Review contract from the base revision (M-0013). `codex-review.js` reads the prompt template and the review schema from the merge-base when they are tracked there, else from the working tree, each file on its own; `--contract working-tree` forces the working tree and is refused for a mission with `codex.required`; every review record carries `contract_source` (`base`, `working-tree` or `mixed`). M-0012 closed out. The planned `agy` (Antigravity CLI) provider was not built: in a headless canary run with `--sandbox` and no permission flags, agy 1.5.24 wrote a file and ran a shell command, so it cannot be used as a read-only reviewer. |
| 3.8.0 | 2026-12 | L8 runner hardening and provider seam (M-0012). The prompt always goes on the reviewer's stdin; `provider`, `model`, `reasoning_effort` and `sandbox` must be plain tokens and shell-unsafe arguments are refused; failures are classified into six kinds (`launch_failed`, `timeout`, `terminated`, `input_too_large`, `nonzero_exit`, `invalid_output`) with the observed duration; the effort-downgrade retry fires only on a genuine rejection and never for a `codex.required` mission; reviewer settings are read from the base revision and the sandbox is forced `read-only`. The reviewer CLI sits behind an adapter interface (`codex-providers.js`) with a GitHub Copilot CLI adapter beside Codex, one shared output validator, per-provider readiness, and provenance fields on every review record. |
| 3.7.0 | 2026-12 | Governance and dogfood-fix release (M-0007, M-0008, M-0011). M-0007 made `codex.required` a completion gate: a mission that declares it cannot move `review → done` without an `accepted` L8 verdict or a valid human adjudication. M-0008 moved the L8 default reviewer to `gpt-6.1-sol` at `high` reasoning. M-0011 fixed defects found by dogfooding 3.6.0: evidence packets no longer embed their own earlier packets, the L8 prompt fills each placeholder once in a single pass, the frontmatter parser strips inline comments and a non-boolean `codex.required` fails closed, `codex-review.js` exits 2 on an unresolvable `--mission` or an empty diff for a non-terminal mission, and a `git mv` state move stages the rewritten mission file. |
| 3.6.0 | 2026-08 | Permission-hardening release (M-0001 through M-0004), shipping on the beta channel with `latest` pinned at 3.0.0. M-0001 replaced the inverted v1 permission template with a least-privilege deny→ask→allow policy plus a PreToolUse guard hook. M-0002 scoped `allowed-tools` frontmatter across all 18 commands and 15 skills and added the L1 drift-guard (`allowed-tools-guard.test.js`). M-0003 rewrote the bodies underneath: a shipped deny-collision fixed, 18 inline `node -e` segments replaced by six named helper scripts, 11 `git checkout` sites migrated to `git switch`, bare-form and env-prefix sweeps across 9 sites. M-0004 fixed the main-branch guard to resolve state from the target path's worktree rather than the session cwd, hardened `mission-cli move` for untracked companion files, and added a reverse packaging assertion. |
| 3.5.1 | 2026-05 | L8 hardening patch. Five defects in the Codex cross-model review pipeline plus two YAML-authoring papercuts. Notably: the OpenAI structured-output schema was rejected with HTTP 400 because `required` must be a superset of `properties` keys (optionality is a `["T","null"]` union), which had blocked 100% of L8 reviews; and `PROJECT_ROOT` derived from `process.cwd()` resolved `.dos-apes/` against the worktree rather than the main checkout, now resolved via `git rev-parse --git-common-dir`. No API changes. |
| 3.5.0 | 2026-05 | Added Claude Desktop authoring skills (parent + PRD + feature + bugfix workflows) under `framework/claude-desktop-skills/`. CLI installer copies them to `claude-desktop-skills/` at the project root; users drop the four `.md` files into their Claude Desktop project to enable the full authoring → execution loop. Closes the gap between Claude Desktop planning and Claude Code execution. |
| 3.4.0 | 2026-05 | L8 Codex review state is now mission-native via the `codex` frontmatter block (schema v2). Visible on `/apes-status`. Single-shot and loop both write through `MissionTracker.setCodexState`; `/apes-build` reads verdict from frontmatter rather than parsing loop stdout. `codex.required: true` blocks `skipped` termination. v1 missions auto-migrate to v2 on first read. |
| 3.3.0 | 2026-05 | Refactor: extracted MissionTracker to `framework/lib/`. No behavior changes. Schema versioning introduced (`schema_version: 1`, migration framework in place but no migrations needed yet). All five mission-touching scripts and four mission-touching commands now route through the library. New `mission-cli.js` thin wrapper for JSON-shaped programmatic access. |
| 3.2.0 | 2026-05 | Added L8 Adversarial Review via Codex CLI (gpt-5.5) with feedback loop. Opt-in, fails open. New skill (cross-model-review), new command (/apes-codex-review), three new scripts (codex-check / codex-review / codex-review-loop), four new templates. log-verification.js recognizes L8. /apes-verify and /apes-build invoke L8 when enabled. |
| 3.1.0 | 2026-05 | Mission layer: filesystem state machine, isolated worktrees per mission, structured verification log (JSONL), evidence packets, /apes-mission, /apes-evidence, mission-aware /apes-build and /apes-status |
| 3.0.0 | 2026-02 | Product/orchestration roles, gate-enforced state machine, acceptance criteria verification, 4 new skills, /apes-board, /apes-gc, ExecPlans, architecture boundary enforcement, enhanced installer |
| 2.0.0 | 2025-02 | Agent Teams rebuild, skills architecture, 8-level pyramid, hooks |
| 1.0.0 | 2025-02 | Initial release with 12 agents, 5-level verification |
