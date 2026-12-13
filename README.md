# Dos Apes Super Agent Framework

```
                       .:+*-.                                         .:+*-.
                      .*@@@@@%*:                                  ..+%@@@@@%:
                      +@@@@@@@@@%+.                             .-#@@@@@@@@@%.
                    .=%@@@@@@@@@@@@+.                         .-%@@@@@@@@@@@@#.
                   .*@@@@@@@@@@@@@@@@=.                     .:%@@@@@@@@@@@@@@@@-
                  .-:=*%%%#*-..=%@@@@@%:.                  .*@@@@@@*...+*#%%#+:-.
                 ..-%=....:-+=..:%@@@@@@@%+:..        ..-%@@@@@@@@#..-+-:....-#*..
             ..=@@%.=@#-+%@@-  .:@@@@@@@@@@@@%:.   ..#@@@@@@@@@@@@#.  .@@%*-*%%.+@@*..
           .-@@@@@@@-*=.:=.   .*@@@@@@@@@@@@@@@#. .+@@@@@@@@@@@@@@@%:.  .:=.:*.*@@@@@@*.
          .%@@@@@@@=.......  :#%@@@@@@@@@@@@@@@@%.-@@@@@@@@@@@@@@@@@%=. .......:@@@@@@@@=
         .%@@@@@@@%:.          .%@@@@@@@@@@@@@@@%:#@@@@@@@@@@@@@@@@-          ..%@@@@@@@@:
         =@@@@@@@@#::::=###*-..-@@@@@@@@@@@@@@@@%:*@@@@@@@@@@@@@@@@*. :*###*-:::-@@@@@@@@%.
         *@@@@@@@@@#.        .=%@@@@@@@@@@@@@@@@#.-@@@@@@@@@@@@@@@@@#.        .=@@@@@@@@@%:
        .%@@@@@@@@@@%+.    .+%@*%@@@@@@@@@@@@@@%: .#@@@@@@@@@@@@@@%*%@*..  ..-%@@@@@@@@@@@=
        .%@@@@@@@@@@@@@@@@@@@%:%@@@@@@@@@@@@@@@= ...%@@@@@@@@@@@@@@@*#@@@@@@@@@@@@@@@@@@@@=
        .%@@@@@@@@@@@@@@@@@@@-@@@@@@@@@@@@@@@@*..#=.-%@@@@@@@@@@@@@@@=+@@@@@@@@@@@@@@@@@@@=
         #@@@@@@@@@@@@@@@@@%.#@@@@@@@@@@@@@@@# .#@%-.=@@@@@@@@@@@@@@@@=*@@@@@@@@@@@@@@@@@@-
         +@@@@@@@@@@@@@@@@@-*@@@@@@@@@@@@@@@%:.*@@@@-.+@@@@@@@@@@@@@@@%.*@@@@@@@@@@@@@@@@%:
         =@@@@@@@@@@@@@@@@=:%@@@@@@@@@@@@@@%:.*@@@@@%..#@@@@@@@@@@@@@@@+:@@@@@@@@@@@@@@@@%.
         :%@@@@@@@@@@@@@@#.=@@@@@@@@@@@@@@@=.=@@@@@@@@:.#@@@@@@@@@@@@@@@.-@@@@@@@@@@@@@@@+
         .%@@@@@@@@@@@@@@-.%@@@@@@@@@@@@@@=.=@@@@@@@@@#.:@@@@@@@@@@@@@@@=.#@@@@@@@@@@@@@@:
          =@@@@@@@@@@@@@+ -@@@@@@@@@@@@@@*.-%@@@@@@@@@@%.:%@@@@@@@@@@@@@*.:@@@@@@@@@@@@@#.
          .%@@@@@@@@@@@%..#@@@@@@@@@@@@@+..%@@@@@@@@@@@@=.:@@@@@@@@@@@@@%..-@@@@@@@@@@@@=
           +@@@@@@@@@@@. .#@@@@@@@@@@@@#. :@@@@@@@@@@@@@*. -%@@@@@@@@@@@@: .#@@@@@@@@@@@.
           :%@@@@@@@@@=  :%@@@@@@@@@@@*.  .*@@@@@@@@@@@%-  .:%@@@@@@@@@@@+. .%@@@@@@@@@=
           .+@@@@@@@@%.  :%@@@@@@@@@@+.    .*@@@@@@@@@%:     :%@@@@@@@@@@#.  -@@@@@@@@#.
            .#@@@@@@@=.  :@@@@@@@@@@+.      .*@@@@@@@@-       .%@@@@@@@@@#. .:%@@@@@@@=.
             =@@@@@@@@@=.:%@@@@@@@@@#.       :@@@@@@@*.      .+@@@@@@@@@@#.:%@@@@@@@@#.
             .:#%@@@@@@@-.:#@@@@@@@@@-       .%@@@@@@-       .%@@@@@@@@%+ .%@@@@@@@%+.
```

## We ain't monkeying around with code!

**Feed it a PRD. Walk away. Come back to a shipped product.**

Dos Apes is a software engineering framework that turns ideas into production-ready applications, run by the coding agent you already use: [Claude Code](https://docs.anthropic.com/en/docs/claude-code) by default, or Gemini through Google's [Antigravity CLI](https://antigravity.google/docs) (`agy`). It uses multi-agent orchestration (Agent Teams under Claude Code), a 9-level verification pyramid for quality enforcement (including opt-in cross-model review by a second model), and automated hooks for deterministic code review — so you can focus on product decisions while the agent handles the engineering.

```bash
npx dos-apes-super-agent
```

---

## Quick Start

### Prerequisites

- An agent runtime, installed and signed in: the [Claude Code CLI](https://docs.anthropic.com/en/docs/claude-code/getting-started) (the default) or the Antigravity CLI (`agy`). See [Antigravity (agy) runtime](#antigravity-agy-runtime)
- Node.js 18+
- Git. Mission worktrees need 2.20 or newer; recording a merge (`record-merge`) needs 2.38 or newer
- On Windows: [Git for Windows](https://git-scm.com/download/win). The hooks are bash scripts and run under Git Bash; see [Windows](#windows)
- On macOS and Linux: nothing extra, bash is already there. Under `agy`, enforcement is measured on Windows and macOS only

#### Optional: a reviewer CLI (for L8 Adversarial Review)

L8 is a review of your diff by a second model, run through an external CLI. It is **opt-in and disabled by default**; the framework runs end to end without it. Two reviewer CLIs are supported, chosen with the `provider` key in `.dos-apes/codex-review-config.json`:

| `provider` | CLI | Ready when |
|------------|-----|------------|
| `"codex"` (default) | OpenAI Codex CLI | `node scripts/codex-check.js` prints `{ "ok": true }` |
| `"copilot"` | GitHub Copilot CLI | `copilot --version` answers, and you are signed in |

For Codex, install the CLI and sign in once per machine (auth is your ChatGPT account, no API key):

```bash
npm install -g @openai/codex
codex login
```

The default reviewer model for a new installation is **`gpt-6.1-sol`** with `reasoning_effort: high`: an explicit model ID, never a floating "latest" alias, so a review stays attributable to a known model. The installer never overwrites an existing `.dos-apes/codex-review-config.json`, so a project that already names a model keeps it. Don't configure `gpt-5-codex`: that slug silently drops `--output-schema`, which breaks the structured-findings parser. The prerequisite check (`scripts/codex-check.js`) verifies that the configured model honors structured outputs before a review runs.

Gemini through the Antigravity CLI (`agy`) is **not supported as a reviewer**. See [Cross-Model Review (L8)](#cross-model-review-l8) for the reason. `agy` is supported as a runtime: see [Antigravity (agy) runtime](#antigravity-agy-runtime).

### Install

```bash
# Navigate to your project (or create one)
mkdir my-app && cd my-app && git init

# Install the framework
npx dos-apes-super-agent
```

The installer will ask you:
1. **Install location** — This project (recommended) or global
1. **Agent runtime** — Claude Code (default), Antigravity (`agy`), or both
2. **Project type** — Greenfield (new) or brownfield (existing)
3. **Product description** — What you're building (flows into PROJECT.md)
4. **Tech stack** — Preset or custom (generates a tailored CLAUDE.md)
5. **Deployment target** — Vercel, Railway, Docker, AWS, GCP, Azure, etc.
6. **Testing strategy** — Local dev, preview deploys, staging, CI-only

### Build Something

```bash
# Start Claude Code
claude

# Build from a PRD
/apes-build --prd requirements.md --ralph

# Or describe what you want
/apes-build --idea "Build a task management app with team collaboration"
```

With Antigravity, install for `agy` and start `agy` in the project. The `/apes-*` commands are the same:

```bash
# Install for the Antigravity CLI
npx dos-apes-super-agent --runtime agy

# Start agy in the project
agy

# Same commands
/apes-build --prd requirements.md --ralph
```

The `agy` CLI is the measured surface. The Antigravity IDE and the Antigravity desktop app are unverified. Read [Antigravity (agy) runtime](#antigravity-agy-runtime) before the first mission.

### Add to an Existing Project

```bash
claude

/apes-map                                    # Analyze your codebase
/apes-feature "Add real-time notifications"  # Add a feature (single-phase)
/apes-fix "Login fails with special chars"   # Fix a bug
/apes-refactor "Extract API client layer"    # Refactor safely

# For multi-phase features with a PRD, use build (works for brownfield too)
/apes-build --prd feature-prd.md --ralph
```

With Antigravity, the same in an existing project:

```bash
npx dos-apes-super-agent --runtime agy --brownfield
agy

/apes-map                                    # Same commands as above
```

As above, the `agy` CLI is the measured surface and the Antigravity IDE and desktop app are unverified. See [Antigravity (agy) runtime](#antigravity-agy-runtime).

---

## Claude Desktop authoring workflow

Dos Apes can be used end-to-end, including the planning step in Claude Desktop. After install, the framework drops a `claude-desktop-skills/` directory at your project root. Copy those `.md` files into your Claude Desktop project's project files to enable the full authoring → execution workflow:

```bash
# After running npx dos-apes-super-agent in your project,
# copy these files into your Claude Desktop project's project files:
./claude-desktop-skills/dos-apes-authoring.md
./claude-desktop-skills/authoring-prd-missions.md
./claude-desktop-skills/authoring-feature-missions.md
./claude-desktop-skills/authoring-bugfix-missions.md
```

With these files loaded, Claude Desktop will guide you through structured interviews to produce well-formed PRDs, feature missions, and bug reports that the build agent (Claude Code or Antigravity's `agy`, whichever runtime the project is installed for) then executes against. The parent skill (`dos-apes-authoring.md`) routes each conversation to the right workflow guide; the three sub-guides handle greenfield PRDs, brownfield feature missions, and bugfix missions respectively.

---

## How It Works

Dos Apes is a **playbook, not a runtime**. It provides the agent runtime with:

- **Slash commands** that assemble agent teams for specific workflows
- **Skills** that teach teammates domain expertise (architecture, testing, frontend, etc.)
- **Hook scripts** that enforce quality gates automatically on every file edit
- **CI workflows** that run scheduled quality sweeps

The platform handles orchestration (under Claude Code: Agent Teams and the Tasks API). Dos Apes defines *how to build software properly*.

### Build Flow

```
/apes-build --prd requirements.md --ralph
       │
       ▼
   INGEST ─── Parse PRD → PROJECT.md, ROADMAP.md
       │
       ▼
   PLAN ───── Break into phases → Create tasks via Tasks API
       │
       ▼
   TEAM ───── Assemble teammates: architect, builder, tester, reviewer
       │
       ▼
   BUILD ──── Each task: implement → verify → commit → tag
       │         │
       │         └─ Hooks fire on every edit:
       │              • TypeScript check on .ts files
       │              • Tests run on test file changes
       │              • Main branch protection
       │              • File tracking for auto-review
       │
       ▼
   VERIFY ─── 9-level pyramid (build → types → lint → tests →
       │       coverage → security → E2E → visual regression)
       │
       ▼
   BROWSER ── UI smoke test gate (Playwright or MCP fallback)
       │
       ▼
   MERGE ──── Squash merge to main, tag phase complete
       │
       ▼
   ITERATE ── More phases? Loop back to PLAN
       │
       ▼
   SHIP ───── PRODUCT_COMPLETE 🦍🦍
```

---

## Missions

A **mission** is the atomic unit of work — one focused outcome a team finishes, verifies, and merges. Each mission lives as a single markdown file under `.planning/missions/<state>/M-NNNN-<slug>.md`, where `<state>` is one of `todo`, `doing`, `review`, `done`, or `canceled`. The file's location on disk *is* its lifecycle state; transitions happen via `git mv`, so the audit trail is the file's git history.

### Why missions?

Missions are atomic; **roadmap phases** are strategic. A phase says "where we're going next quarter"; a mission says "this specific change, with these acceptance criteria, verified by these levels, finished and merged." Multiple missions can claim a phase via the optional `phase` frontmatter field, but missions also stand alone — bug fixes and quick wins don't need a phase. Missions replace ad-hoc TODOs scattered through chat, issue trackers, and code: there is now exactly one place a unit of work lives, and one filesystem-driven state machine governs how it moves.

### Lifecycle

```bash
# 1. Create a mission in .planning/missions/todo/
/apes-mission new "Add POST /todos endpoint" --priority 2 --label backend

# 2. Build it — moves to doing/, creates an isolated worktree, runs verification
/apes-build --mission M-0001

# 3. Generate the evidence packet (verification log + diff + auto-review + screenshots)
/apes-evidence M-0001

# 4. Submit for review (move into review/), reviewer reads the packet
/apes-mission move M-0001 review

# 5. After the PR is merged: record the merge, then close
node scripts/mission-cli.js record-merge M-0001
/apes-mission move M-0001 done
```

Or chain through several at once:

```bash
/apes-build --prd requirements.md --ralph    # PRD generates missions, then builds them in priority order
```

`/apes-status` summarizes everything — what's in flight, what's blocked, what's done this week.

### State machine

```
todo ──▶ doing ──▶ review ──▶ done
                      │
                      └──▶ doing  (rejected revision)

any state ──▶ canceled  (except done; done is terminal)
```

Every transition has preconditions:

| Transition | Precondition | Checked by |
|------------|--------------|------------|
| `todo → doing` | Every `depends_on` mission is in `done/` | `/apes-mission move` |
| `doing → review` | Every level in `verification.required_levels` has a passing entry in the verification log | `scripts/evidence-packet.js`, which refuses to generate a packet otherwise |
| `review → done` | An evidence packet exists | `/apes-mission move` |
| `review → done` | A valid `merge` block is recorded (see [Closing a mission](#closing-a-mission)) | `mission-cli.js move`: refused without one |
| `review → done` | When the mission sets `codex.required: true`: an `accepted` L8 verdict or a valid human adjudication (see [Required reviews](#required-reviews-and-human-adjudication)) | `mission-cli.js move`: refused without one |

The last two are enforced in the mission library itself, so no command or script can move a mission to `done` around them.

### Closing a mission

A mission cannot move to `done` until it records how it left review. Four steps, in this order:

1. **Merge** the mission's pull request into the integration branch, and pull that branch locally.
2. **Record the merge:**

   ```bash
   node scripts/mission-cli.js record-merge M-0001                 # the integration branch's tip is the merge
   node scripts/mission-cli.js record-merge M-0001 --commit <sha>  # other work has landed since
   ```

3. **Move the mission to done:** `/apes-mission move M-0001 done`.
4. **Delete the branch**, if you want to, and only now.

`record-merge` does not take your word for it. It replays the mission branch onto the parent of the commit you name (`git merge-tree --write-tree`) and records the merge only when that reproduces the commit's tree exactly. This works for squash merges, merge commits and fast-forwards. It needs the mission branch to still exist, which is why deleting the branch comes last. The branch is taken from the mission's `workspace.branch` and the integration branch from project config; no flag supplies either. If it refuses right after you merged on the host, the usual cause is a local integration branch that has not been pulled, and the message says so.

**Closing without a merge.** A mission that was superseded, abandoned after review, or whose merge cannot be reproduced (the branch changed after merging, was merged only in part, or is already deleted) records that instead. The reason is required:

```bash
node scripts/mission-cli.js record-merge M-0001 --none --reason "superseded by M-0042"
/apes-mission move M-0001 done
```

Either command writes a `merge` block into the mission's frontmatter. Nothing else can write that block. Run any L8 review before recording the merge: a mission recorded as merged is no longer reviewable.

**What the move to done cleans up.** `mission-cli.js move <id> done` (which `/apes-mission move` runs) then does two things and prints what it did:

1. **The mission's worktree.** It is removed only when all three hold: the mission has a merge record, the worktree has no uncommitted or untracked files, and its HEAD is the `branch_tip` the merge record names. Otherwise it is left where it is, and the output says why and gives the command to remove it by hand (`node scripts/mission-worktree.js remove <id>`). A worktree with uncommitted or unmerged work is never deleted, and nothing is forced.
2. **The project's cleanup commands**, if it declares any (next section).

Neither step can fail the move: the mission is in `done` either way.

### Disk space and cleanup commands

A mission worktree is a full checkout, and platform builds (iOS, Android, containers) fill a disk fast. Three controls:

```bash
node scripts/check-disk.js                 # free space, the threshold, and the size of each mission worktree
node scripts/mission-worktree.js list --sizes
```

- **Before a worktree is created.** `/apes-build` runs `check-disk.js` before it creates a mission worktree, and `mission-worktree.js create` makes the same check itself. Below the threshold both refuse (exit 3) with the same message: the free space, the threshold, and the worktrees that could be removed. `mission-worktree.js create <id> --force` creates it anyway and says that it did. Exit codes of `check-disk.js`: 0 enough space or cannot check, 3 too little, 1 a bad config value.
- **The threshold** is `min_free_gb` in `.dos-apes/project-config.json` (default 5).
- **Where free space cannot be read** (a Node without `fs.statfsSync`, a filesystem that does not answer) the check prints "cannot check" and exits 0. It never blocks on a number it does not have.
- **`cleanup_commands`** in `.dos-apes/project-config.json`: a list of shell commands run at closeout, after the worktree step, from the project root, with their output shown. A command that fails is reported and the rest still run; none of it is fatal. The framework ships none. The typical use is clearing a platform build cache that outlives the worktree:

  ```json
  {
    "integration_branch": "main",
    "min_free_gb": 10,
    "cleanup_commands": ["git clean -fdX ios/build android/app/build"]
  }
  ```

  Only the list **committed on the integration branch** is run. A list that exists only in the working copy, or only on a mission branch, is reported and not run, so a mission cannot give itself commands to run at its own closeout. `.dos-apes/project-config.json` is also an always-escalate path under the review policy: a mission that changes it goes to a person.

### Resuming an interrupted mission

A session that died mid-mission (context limit, crash, a closed laptop) is picked up again with:

```
/apes-build --mission M-0001 --resume
```

The command starts from a brief that is computed, not remembered:

```bash
node scripts/mission-cli.js resume-brief M-0001
```

`resume-brief` is read-only and deterministic. It prints one JSON object on stdout and a readable summary on stderr: the mission's state, its worktree and branch (ahead, behind, unpushed commits), uncommitted and untracked files, the last five workpad entries, which required verification levels have a verified pass and which lack one, whether those passes predate uncommitted changes, the L8 review state, the evidence packet, the delivery check, free disk space, and the next step of `/apes-build` with the reason. Exit 2 when the mission does not exist, 3 when it is not in `doing` or `review`.

`--resume` shows that summary, continues at the step the brief names, and holds to four rules, which are in the command text:

1. Never discard, stash away or reset uncommitted work. The uncommitted and untracked files are the interrupted session's work: they are read, continued from, and committed once coherent.
2. Never re-create a worktree that exists. It is entered as it is.
3. Re-run a check instead of trusting a result that predates the uncommitted changes. A level passes only on a verified run of the tree as it now is.
4. If the brief and the tree disagree in a way the rules do not cover (the worktree is on another branch, the branch is behind its upstream, files changed in a mission already in review), stop and report. The agent does not pick a side.

### Mission numbers

Two mission files must never share a number. Three things enforce it:

- **`mission-cli.js create` (and `/apes-mission new`) looks everywhere.** The next number is one more than the highest in this checkout, in every local branch, in every remote-tracking branch and in every linked worktree, read through git. Outside a git repository it falls back to this checkout alone and says so (`"complete": false` and a `note` in the output).
- **A duplicate stops everything.** If two files do share a number, every tracker operation (list, show, move, create, the lot) fails and names both files, until one is renumbered.
- **`node scripts/mission-cli.js validate`** checks the checkout: exit 0 clean, exit 3 naming both files of each shared number and any file whose frontmatter `id` is not the number in its filename. Run it before committing a mission file written by hand. The post-merge CI template runs it when the script is present.

Take the number from `create`. A hand-written file with a number chosen by eye is how two branches end up with the same `M-0007`.

### Resubmitting after a rejection

A mission sent back from review (`review → doing`) is fixed and submitted again the usual way: fix, verify, `evidence-packet.js generate <id> --strict`, move to review. The packet of the earlier submission is kept, whole and unchanged, in `review/<id>/evidence/attempt-1/` (then `attempt-2/`, and so on); the new packet is written beside it. The new `summary.md` says which attempt it is and links each earlier one. The file tools are denied on `evidence/attempt-<n>/` by `scripts/guard-evidence-files.sh` on both runtimes; like the other evidence guards this stops hand-edits, not a shell, and the committed packet in git history is the record to compare against.

### Delivering a mission

A mission in review that exists only on one machine is not delivered. `/apes-build` Step 5, after the move-to-review commit, pushes the mission branch, opens a pull request if there is none, and waits for CI:

```bash
node scripts/check-delivery.js M-0042 --wait 900
```

`check-delivery.js` is a live check. It asks git, the remote and GitHub (through the `gh` CLI) every time, and writes no log entry. It prints one JSON object whose `result` is one of:

| `result` | Exit | Meaning |
|----------|------|---------|
| `delivered` | 0 | Clean work tree, branch pushed, a pull request, every CI check on the tip green |
| `no-remote` | 0 | The repository has no remote; delivery does not apply |
| `not-pushed` | 3 | Uncommitted work, unpushed commits, or no pull request |
| `ci-pending` | 3 | A check has not finished (`--wait <seconds>` polls up to a cap) |
| `ci-failed` | 3 | A check failed, was cancelled or timed out |
| `cannot-verify` | 4 | The remote is unreachable, or `gh` is missing or not signed in |

**The done gate.** When the policy at the merge-base sets `delivery.require_pushed` or `delivery.require_ci_green`, `review → done` runs the same live check. "No remote" passes and says so. "Cannot verify" refuses: install `gh` and run `gh auth login`, or have the owner change the policy on the integration branch.

**The Stop gate.** When a session ends with delivery half done, the Stop hook asks the agent to finish it. It fires only when all of these hold: the checkout is on a branch; a mission file in that checkout's `.planning/missions/review/` names that branch as `workspace.branch` and has no merge record; the policy at the merge-base asks for delivery; and the live check says not pushed, CI pending or CI failed. It never fires for a mission in `doing/`. It asks at most 3 times per mission, then lets the session stop and prints "needs the owner". It runs under both runtimes: `node scripts/stop-delivery-gate.js` in `.claude/settings.json`, and the `stop-review` handler in `.agents/hooks.json`.

**Evidence size.** The evidence packet copies each file once per sha256: a later file with the same content is listed as a duplicate, not copied. A file over `evidence.max_file_mb`, or any file once `evidence.max_total_mb` of copies is reached, is not copied either. Every file that is not copied is listed in `summary.md` ("Files not copied") and `files-not-copied.json` with its name, size, sha256 and original path, so the evidence is still identified.

### Integration branch

The integration branch is the branch mission branches are cut from and merged back into. It is set in `.dos-apes/project-config.json`:

```json
{
  "integration_branch": "main",
  "language": "en-US"
}
```

The installer creates this file naming `main` when it is absent. If the file or the key is missing, the default is `main`. Change the value if your team integrates on another branch (`develop`, `trunk`). It is used for:

- the base a mission worktree is cut from, and what `mission-worktree.js sync` rebases on;
- the diff in an evidence packet;
- the base an L8 review is diffed against;
- the branch `record-merge` checks the merge commit against.

Everywhere, the local branch is tried first, then `origin/<branch>`. The value must be a plain branch name (letters, digits, `.`, `_`, `/`, `-`, not starting with `-`); anything else is refused. For L8 reviews and for `record-merge` the file is read from the main checkout, never from a mission worktree, so a branch cannot choose the base it is reviewed against. `mission-worktree.js` and `evidence-packet.js` read it from the checkout they run in.

---

## Commands

### Build

| Command | Purpose |
|---------|---------|
| `/apes-build` | Full autonomous build from PRD, idea, or specific mission |
| `/apes-build --mission M-NNNN` | Build a single mission end-to-end (todo → review) |

### Missions

| Command | Purpose |
|---------|---------|
| `/apes-mission new "<title>"` | Create a mission in `todo/` with auto-incremented ID |
| `/apes-mission list` | List missions, filterable by state, phase, or label |
| `/apes-mission show <M-NNNN>` | Display a mission's full file and per-mission directory |
| `/apes-mission move <M-NNNN> <state>` | Transition a mission via `git mv` with precondition checks |
| `/apes-mission workpad <M-NNNN> "<note>"` | Append a timestamped workpad entry |
| `/apes-evidence <M-NNNN>` | Generate the evidence packet (proof-of-work bundle for review) |

Two closeout steps are run as scripts, not slash commands:

| Script | Purpose |
|--------|---------|
| `node scripts/mission-cli.js record-merge <M-NNNN> [--commit <sha>]` | Verify and record the merge of the mission branch |
| `node scripts/mission-cli.js record-merge <M-NNNN> --none --reason "<text>"` | Record that the mission closed without a merge |

### Brownfield

| Command | Purpose |
|---------|---------|
| `/apes-map` | Analyze existing codebase |
| `/apes-feature "desc"` | Add a single-phase feature (for multi-phase PRDs, use `/apes-build`) |
| `/apes-fix "desc"` | Test-first bug fix |
| `/apes-refactor "desc"` | Behavior-preserving refactor |

### Quality

| Command | Purpose |
|---------|---------|
| `/apes-verify` | Run 9-level verification pyramid |
| `/apes-test-e2e` | Generate and run E2E tests from user stories |
| `/apes-test-visual` | Visual regression screenshot testing |
| `/apes-test-a11y` | WCAG 2.1 AA accessibility audit |
| `/apes-security-scan` | Full security pipeline (npm audit, secrets, OWASP) |
| `/apes-codex-review` | L8: cross-model review by the configured reviewer CLI (opt-in). `--loop` for the review-fix-review feedback loop; `--mission <M-NNNN>` to review one mission; `--enable` / `--disable` / `--status` for config management |

### Maintenance

| Command | Purpose |
|---------|---------|
| `/apes-gc` | Codebase garbage collection (stale docs, dead code, drift) |
| `/apes-gc --fix` | GC with auto-fix for safe issues |

### Info

| Command | Purpose |
|---------|---------|
| `/apes-board` | Kanban board with critical path and phase progress |
| `/apes-status` | Show current position and progress |
| `/apes-metrics` | Session and project metrics dashboard |
| `/apes-help` | All commands with examples |

### Flags

| Flag | Effect |
|------|--------|
| `--mission <M-NNNN>` | Build a specific mission (mutually exclusive with `--prd`/`--idea`) |
| `--prd [file]` | Generate missions from a PRD; combine with `--ralph` to build them |
| `--idea "[text]"` | Generate missions from a one-line idea; combine with `--ralph` to build |
| `--ralph` | Autonomous iteration loop until `todo/` is drained |
| `--max-iterations N` | Per-mission iteration cap (default: 50) |

---

## Verification Pyramid

Every task must pass before commit. Hooks enforce L0–L2.5 automatically.

```
L8  Adversarial Review   ← Cross-model review by a second model (opt-in, fails open)
L7  Visual Regression    ← Screenshot diff against baselines
L6  E2E / Browser        ← Playwright + agent-browser
L5  Security Scan        ← npm audit + gitleaks + semgrep
L4  UI Integration       ← Component actually used in app?
L3  Integration Tests    ← API and E2E tests
L2.5 Coverage Gate       ← 80% threshold enforced
L2  Unit Tests           ← Function-level tests
L1  Static Analysis      ← TypeScript + ESLint
L0.5 Auto Code Review    ← Fires on every Stop (automatic)
L0  Build                ← Does it compile?
```

**L0–L2.5** are deterministic — hooks fire on every file edit regardless of agent behavior. **L3–L5** are automated via scripts. **L6–L7** run automatically when `playwright.config.ts/js` exists in your project. When Playwright isn't configured, the tester uses Playwright MCP tools as a fallback — opening the app, navigating routes, and taking screenshots for evidence. Either way, browser verification is part of every build and feature flow. **L8** is in its own "External" tier: it needs a reviewer CLI (Codex or Copilot), runs only when explicitly enabled in `.dos-apes/codex-review-config.json`, and **fails open**: a reviewer that is offline, unauthenticated or disabled never fails the pyramid. Findings surface to the user as input to a separate fix loop. The one exception is a mission that sets `codex.required: true`, where a review that did not run is an error; see [Required reviews](#required-reviews-and-human-adjudication).

---

## Architecture

### Role-Based Agent Teams

Each `/apes-build` run assembles a role-based team. 15 skill files provide domain expertise:

| Skill | Domain |
|-------|--------|
| `product.md` | PRD parsing, acceptance criteria, backlog structuring |
| `orchestration.md` | Agent roles, handoff contracts, parallel execution |
| `architecture.md` | System design, ADRs, ExecPlans, architecture rules |
| `backend.md` | APIs, database, auth, business logic |
| `frontend.md` | Components, state, routing, accessibility |
| `testing.md` | TDD, coverage gates, acceptance criteria verification |
| `browser-verification.md` | Playwright, visual regression, E2E |
| `design-integration.md` | Figma MCP, design tokens, pixel validation |
| `review.md` | Confidence-based code review, security audit |
| `observability.md` | Structured logging, performance verification, health checks |
| `devops.md` | Deployment pipelines, environments, platform config |
| `missions.md` | Mission file format, lifecycle, merge record, the `codex` block and human adjudication |
| `worktrees.md` | Mission worktree management |
| `evidence-packets.md` | Evidence packet format and review |
| `cross-model-review.md` | L8 consumer protocol: triage reviewer findings, address by severity gate, terminal states for the review-fix-review loop |

Commands assemble the right team. `/apes-build` spawns lead + architect + builder + tester + reviewer. `/apes-fix` spawns a focused debugger + tester pair. Each role has defined handoff gates — work doesn't proceed until the gate passes.

### Cross-Model Review (L8)

L8 is opt-in cross-model review. A second model reads the diff produced by the first model (the one your runtime runs) and returns structured findings against a JSON schema. Two different models catching each other's blind spots is more robust than one model reviewing its own work.

**The basics:**

- **Opt-in.** Disabled by default. Turn it on with `/apes-codex-review --enable` or by setting `"enabled": true` in `.dos-apes/codex-review-config.json`.
- **Read-only.** The reviewer never changes files. `sandbox` must be `read-only`; a config naming anything else refuses the run. Fixes are made by the loop's fixer under the hooks: Claude Code by default, or `agy` when `fixer` says so.
- **Fails open.** A reviewer that is missing, unauthenticated or not ready is reported as `skipped` and the surrounding command continues. A review that starts and then fails exits 1 with a JSON line naming the kind of failure (`launch_failed`, `timeout`, `terminated`, `input_too_large`, `nonzero_exit`, `invalid_output`).
- **Severity-gated loop.** `/apes-codex-review --loop` addresses only `high` and `critical` findings (`loop_on_severity`), for at most `max_iterations` passes (default 3). `low` and `medium` findings are reported, never auto-fixed.
- **Recorded.** Each review is written to `.dos-apes/codex-reviews/<mission-id>/` (`adhoc/` with no mission), so one mission's review never replaces another's; the evidence packet copies the latest as `codex-review.json`, and the latest verdict and unresolved-finding count go into the mission's `codex` frontmatter block, which `/apes-status` shows.

#### Choosing the reviewer

`provider` in `.dos-apes/codex-review-config.json` selects the reviewer CLI. It is explicit and matched exactly, never inferred from the model name; an unknown value refuses the run.

| `provider` | Reviewer | Notes |
|------------|----------|-------|
| `"codex"` | OpenAI Codex CLI | The default, also when the key is absent. `scripts/codex-check.js` runs a real `--output-schema` round-trip against the configured model and caches the result for 24 hours |
| `"copilot"` | GitHub Copilot CLI | Run with no tools available. It has no schema flag, so the schema is appended to the prompt and the reply is validated afterwards. Readiness is `copilot --version`, which does not prove you are signed in or that the model exists |

Set `model` to an ID the chosen provider serves; the default `gpt-6.1-sol` is a Codex model. Every review record names the `provider`, `model` and `effort_used` that produced it. **Verdicts from different providers or models are not comparable within one mission**: pick one and keep it until the mission is done.

**Gemini via `agy` is not supported as a reviewer.** A reviewer must not be able to change anything. In a canary run the Antigravity CLI (agy 1.5.24), started headless with `--sandbox` and without any permission-skipping flag, wrote a file and ran a shell command when the prompt asked it to. There is no way to run it that cannot write, so there is no reviewer adapter. The providers are `codex` and `copilot`. This is about reviewing only: `agy` can be the runtime that builds, and the fixer in the loop. See [Antigravity (agy) runtime](#antigravity-agy-runtime).

#### Where a review's inputs come from

A branch under review should not be able to choose its own reviewer or rewrite what the reviewer is asked. So `codex-review.js` reads its inputs from the **base revision** (the merge-base of the diff base and the reviewed branch), not from the branch:

| Input | File | Read from |
|-------|------|-----------|
| Reviewer settings: `provider`, `model`, `reasoning_effort`, `sandbox`, `timeout_seconds`, `skip_paths` | `.dos-apes/codex-review-config.json` | The base revision when the file is tracked there, else the working tree |
| Review contract: the prompt template and the output schema | `.dos-apes/codex-review-prompt.md`, `.dos-apes/codex-review-schema.json` | The base revision, each file on its own, when tracked there; else the working tree |
| `enabled`, `diff_base`, `max_iterations`, `loop_on_severity` | `.dos-apes/codex-review-config.json` | Always the working tree |
| Diff base | `--base`, then `integration_branch` in `.dos-apes/project-config.json`, then `diff_base` | See [Integration branch](#integration-branch) |

An edit to any of the tracked files takes effect for branches cut after it merges. A project that keeps these files out of git sees no difference: they are read from the working tree. Every record says what happened in `settings_source`, `contract_source` (`base`, `working-tree` or `mixed`) and `base_source`.

To review with the working-tree prompt and schema on purpose, for example while you are changing the template itself:

```bash
node scripts/codex-review.js --contract working-tree
```

`--contract base` is the default. The flag changes the contract only; the settings still come from the base. `codex-review-loop.js` does not forward it.

#### Required reviews and human adjudication

Set `codex.required: true` in a mission's frontmatter when the mission must not merge without an adversarial review. It changes four things:

- **The loop may not end `skipped`.** If the reviewer is unavailable the loop exits non-zero and `/apes-build` does not advance the mission to review.
- **The inputs must come from the integration branch.** The reviewer config, the prompt template and the schema must all be tracked at the base revision; if one is not, the run is refused and names the file. The diff base is the integration branch only: `diff_base` is ignored and a `--base` naming another commit is refused. `--contract working-tree` is refused.
- **No weaker review.** If the Codex CLI rejects the configured reasoning effort the run fails; it is not retried at the CLI's default.
- **`review → done` is gated.** The mission cannot move to `done` unless the reviewer's verdict is `accepted`, or a human has recorded an adjudication.

A value of `codex.required` that is not a boolean is treated as required and refuses the move to `done` until it is corrected.

**Human adjudication** is the governed way out when a review ran to completion, every critical and high finding is resolved, and only disclosed low or medium findings remain (verdict `partial-success`). A human records, in a top-level `human_adjudication` block, who accepted the residual findings, when, how many remain by severity, and which obligations were accepted. It is written with `node scripts/mission-cli.js adjudicate`, not by hand:

```bash
node scripts/mission-cli.js adjudicate M-0042 \
  --actor "allen" --low 3 --medium 1 \
  --obligation "per-runtime inventories before qualification" \
  --rationale ".planning/missions/review/M-0042/findings.md"
```

`--low` and `--medium` are the open findings by severity and must add up to the reviewer's count. `--obligation` can be repeated; `--at` sets the time (default: now). The verb always records the verdict `partial-success` and never writes the reviewer's fields. It exits 1 on a missing or invalid flag, 2 when the mission does not exist, and 3 when the review cannot be adjudicated. `mission-cli.js update` refuses `--field human_adjudication=...` and `--field codex=...`. There is no slash command for it: it is a human decision, and an agent runs the verb only with the values a human gave it. The rules:

- Only `partial-success` can be adjudicated. Every other non-accepted verdict means the review is unfinished.
- The reviewer's verdict is never rewritten. `codex.last_verdict` stays what the reviewer said; the adjudication sits beside it.
- It goes stale on purpose. If the review is run again and the verdict or the finding count changes, the adjudication stops validating and stops unblocking `done`.

See `.claude/skills/missions.md`, "The `required: true` completion gate", for the field reference.

#### Findings, the blocking bar and who decides

**Every finding stays visible.** A review that passes can still carry medium and low findings. They are not dropped: the mission record keeps the counts of the last review by severity (`codex.findings_critical`, `findings_high`, `findings_medium`, `findings_low`, and `advisory_findings`, which is medium plus low), the loop's closing summary lists each non-blocking finding on its own line, and the evidence packet's `summary.md` has a "Follow-ups (non-blocking findings)" section. A review with findings is never reported as having none.

**The blocking bar.** Only `high` and `critical` findings block. The prompt template (`.dos-apes/codex-review-prompt.md`, section "Blocking bar") tells the reviewer what earns those ratings: a reachable failure in normal use with a named user impact, or an unmet acceptance criterion. Rare or theoretical cases, tooling gaps and missing tests for working behavior are `medium` at most: follow-ups, not fix rounds. Any reachable exposure of user data, credentials or secrets is `high` or `critical` even when uncommon. The "Project examples" subsection is yours to fill in with your product's own customer-visible failures.

**`.dos-apes/review-policy.json`** says when a person must look, who may accept residual findings, and what "delivered" means:

```json
{
  "escalation": {
    "always_escalate_paths": ["package.json", "package-lock.json", ".github/workflows/"],
    "max_diff_lines": null,
    "finding_categories": ["security", "privacy"]
  },
  "adjudication": {
    "mode": "owner",
    "delegate": {
      "provider": "codex", "model": null, "reasoning_effort": "high",
      "max_rulings_per_mission": 2, "authorized_by": "", "authorized_on": ""
    }
  },
  "delivery": { "require_pushed": true, "require_ci_green": true },
  "evidence": { "max_file_mb": 10, "max_total_mb": 50 }
}
```

It is read as committed at the merge-base of the integration branch and the mission branch, never from the branch's own copy, so a mission cannot relax its own policy. A policy that cannot be read is treated as the strictest one. A project with no policy file is in owner mode with no delivery gate; the evidence caps (10 and 50 MB) still apply.

**The escalation check** is a script, not a model: `node scripts/escalation-check.js <mission-id>` prints `{ "id", "must_escalate", "reasons" }` and exits 0 (no) or 3 (yes). A person must see the mission when its diff touches a file that controls agents or evidence (`.dos-apes/`, `.agents/hooks.json`, `.claude/settings.json`, `.claude/settings.local.json`, the installed `scripts/` and `lib/` files listed in `.dos-apes/framework-files.json`) or a path in `always_escalate_paths`; when the diff is larger than `max_diff_lines`; when the latest review has a finding in one of `finding_categories`; when the latest verdict is `exhausted`; or when the policy or its base cannot be resolved.

**Delegated adjudication** is off unless the owner turns it on. In `owner` mode (the default) nothing changes: a `partial-success` review needs the human adjudication described above. In `delegate` mode a second model may rule on the residual findings of a `partial-success` review, inside fixed limits:

```bash
node scripts/adjudicate-delegate.js M-0042 --why "two medium follow-ups left after round 2"
```

To turn it on, the owner sets `adjudication.mode` to `"delegate"`, fills in `authorized_by` (the name of the person who takes responsibility for the delegate's rulings; an empty value refuses every request) and `authorized_on` (the date, `YYYY-MM-DD`), and merges that change to the integration branch. A mission branch cannot turn it on for itself.

The script writes a packet to `.planning/adjudication/` (the mission, its criteria, every finding, the diff summary, the bar), runs the delegate read-only through the reviewer seam, and appends the ruling: `accept`, `fix`, `targeted-test` or `refer-to-owner`. An `accept` is recorded on the mission as `delegated_adjudication` by the script; nobody types it, and `mission-cli.js update` refuses the field. Commit the ruling file with the mission. The limits:

- It refuses, with "needs the owner" (exit 3), when the escalation check says a person must look, when the verdict is `exhausted`, when no finished review is recorded, or after `max_rulings_per_mission` rulings.
- The delegate may not change acceptance criteria or accepted risk, extend the review budget, rewrite the reviewer's verdict, or accept a security or privacy finding as a follow-up.
- Any disagreement with the reviewer about what blocks goes to the owner, and still counts as a ruling.
- The done gate checks the record again: the mode, `authorized_by`, the policy's sha256, the ruling file and the escalation check must all still hold.
- The evidence packet says who accepted the residual findings: a person, or the delegate and who authorized it.
- This is a control against drift, not against a hostile agent. The file tools are denied on review records and ruling files, and the ruling count is kept in three places, but an agent with a shell can still write files.

#### Trust model

A required review guarantees one thing: the branch under review cannot relax its own review. The reviewer settings, the prompt, the schema and the diff base all come from the integration branch, and a mismatch is a refusal, not a fallback. It does not guard against the repository's owner. The runner, the adapters and every input live in the same repository, so whoever can change the integration branch, or the scripts on disk, can change the review. Without worktrees the branch is the working copy, so the scripts that run are the branch's own. And it says nothing about the quality of the review itself. Each record carries `base_sha`, `base_source`, `settings_source`, `contract_source`, `mission_source`, `head_source`, `head_sha` and `head_ref`, so a human can check where each input came from and exactly what was reviewed. A review that is not required keeps its working-tree fallbacks and makes no such guarantee. The full statement is in `.dos-apes/codex-review-config.README.md`, "Trust model" and "Known limits".

The prompt template, schema and config all live in `.dos-apes/` so they can be customized per project. The consumer protocol (how to read findings, prioritize fixes, and decide when to stop the loop) lives in `cross-model-review.md`.

> **⚠️ Windows users:** the JSON files at `.dos-apes/codex-review-config.json`, `.dos-apes/codex-review-schema.json`, and the Markdown at `.dos-apes/codex-review-prompt.md` must be written **without a UTF-8 byte-order mark**. PowerShell's default `Out-File -Encoding utf8` writes a BOM that breaks the Codex CLI's JSON parsing. Edit these files in your IDE (VS Code's default UTF-8 is BOM-free), or if you must script changes use `[System.IO.File]::WriteAllText($path, $content, [System.Text.UTF8Encoding]::new($false))`. The framework's installer and the `node` scripts always write BOM-free.

### Running a check: the verification runner

A check that has a command is run through `scripts/verify-run.js`, by name:

```bash
node scripts/verify-run.js --list     # the checks this project defines
node scripts/verify-run.js test       # run one
```

The runner takes a check name and never a command. The commands live in `.dos-apes/verification.json`, which the installer writes when the file is absent and never overwrites:

```json
{
  "checks": {
    "build":     { "level": "L0", "command": "npm run build" },
    "typecheck": { "level": "L1", "command": "npm run typecheck" },
    "lint":      { "level": "L1", "command": "npm run lint" },
    "test":      { "level": "L2", "command": "npm test" }
  }
}
```

The default file defines `build`, `typecheck`, `lint`, `doc-drift`, `test`, `coverage`, `integration`, `audit`, `secrets`, `e2e` and `visual`, with commands for the package manager the installer detects. Edit it to match your project; it is yours.

For each run the runner streams the output to the console and to `<mission dir>/verification/<level>-<check>-<UTC stamp>.log` (never overwritten), appends one entry to the mission's `verification.jsonl`, and exits with the command's exit code. The outcome is `pass` only when the command exits 0. The entry carries `source: "runner"`, the check name, the command, `exit_code`, start and end times, `duration_ms`, `output_path` and `output_sha256`. With no active mission the command still runs; the runner warns and writes no entry.

**Entry sources.** Every entry in `verification.jsonl` has a `source`:

| Source | Written by | In the evidence packet |
|---|---|---|
| `runner` | `verify-run.js` | verified, when the output file is present and its hash matches |
| `script` | the L8 reviewer (`codex-review.js`) | verified only when the review file the mission records is present and agrees with the entry |
| `manual` | `log-verification.js`, by hand or from a check script run outside the runner | unverified |
| `legacy` | an entry written before 4.3.0 (no `source`) | unverified |

A check script (`check-coverage.sh`, `check-secrets.sh`, `check-doc-drift.sh`) run through the runner yields one entry, not two: the script hands its summary to the runner. `log-verification.js` remains for recording a `skip` with a reason.

**A declared retry.** A check may declare `"retries": 1` or `2` (default 0, which is also the only value the default file uses):

```json
"e2e-ios": { "level": "L6", "command": "maestro test flows/", "retries": 1 }
```

A failed run is then run again, up to that many more times. Every attempt is a full run with its own entry and its own output file, and records `attempt` and `attempts_allowed`. A pass on a later attempt is a verified pass; the failed attempts stay in the log, and the evidence packet shows the level as "passed on attempt 2 of 2", never as a bare pass. This is for an environment that can fail to start: a simulator or emulator that did not boot, a device farm that timed out. It is not for hiding a test that sometimes fails. A flaky test is a defect: fix it or quarantine it by name. Values other than 0, 1 or 2 are refused.

**The strict packet check.** `evidence-packet.js generate <M-NNNN>` marks every entry verified or unverified. Only the runner verifies: a level's outcome comes from its latest verified entry or skip with a reason, and an unverified entry never sets or overrides it. With `--strict` it exits non-zero and names each `pass` that is unverified and each level whose latest verified result is `fail`; a `skip` with a reason is allowed. `/apes-build` runs it with `--strict` before a mission moves to review, and a failure leaves the mission in `doing/`. An unverified `pass` stops counting once the same ground is re-run through the runner (every check defined at that level).

**The limit.** The file tools are denied on `verification.jsonl` and on a mission's `verification/` directory under both runtimes (`scripts/guard-evidence-files.sh`, plus `deny` rules under Claude Code). This is not tamper-proof: an agent with a shell can still write those files. The independent controls are the L8 review by a second model and re-running the checks from a clean clone.

### Hook Scripts (Deterministic Quality)

These fire automatically — no agent cooperation required:

| Hook | Trigger | Action |
|------|---------|--------|
| `guard-main-branch.sh` | PreToolUse (Edit/Write) | Blocks edits to files in a checkout that is on `main` or `master` |
| `guard-forbidden-commands.sh` | PreToolUse (Bash) | Blocks npm registry mutation, force pushes, remote branch deletion and recursive-force `rm` aimed at `/`, `~` or `..`, in any spelling |
| `guard-evidence-files.sh` | PreToolUse (Edit/Write) | Blocks the file tools on `verification.jsonl` and on a mission's `verification/` directory |
| `run-hook.js` | Launches the guards above | Runs the guard with a bash that actually works; if the guard cannot run, blocks instead of letting the call through |
| `hook-format-and-stage.sh` | PostToolUse (Edit/Write) | Formats the file and stages it |
| `hook-typecheck.sh` | PostToolUse (Edit/Write) | TypeScript check on `.ts`/`.tsx` files |
| `check-structure.sh` | PostToolUse (Edit/Write) | Architectural boundary enforcement |
| `hook-test-related.sh` | PostToolUse (Edit/Write) | Runs related tests when a test file changes |
| `track-modified-files.sh` | PostToolUse (Edit/Write) | Tracks files for auto-review |
| `metrics-update.sh` | PostToolUse (Edit/Write) | Updates file modification counts |
| `metrics-init.sh` | SessionStart | Initializes metrics tracking |
| `check-coverage.sh` | On verify | Enforces 80% coverage threshold |
| `check-secrets.sh` | On verify | Detects leaked secrets (gitleaks) |
| `check-doc-drift.sh` | On verify | Warns when source changes without doc updates |
| `check-task-gates.sh` | Explicit (orchestrator) | Enforces state machine transitions |

The hooks fall into two groups, and they fail differently on purpose.

**The two PreToolUse guards fail closed.** They are launched through `scripts/run-hook.js`:

```json
"command": "node scripts/run-hook.js --blocking scripts/guard-main-branch.sh",
"command": "node scripts/run-hook.js --blocking scripts/guard-forbidden-commands.sh",
```

Claude Code blocks a tool call only when a hook exits 2; exit 1 is a non-blocking error and the call goes ahead. A guard launched as plain `bash scripts/<guard>.sh` therefore lets everything through when the `bash` first on PATH cannot run anything, which is the case on Windows when `C:\Windows\System32\bash.exe` (the WSL launcher) comes before Git Bash and no WSL distribution is installed. `run-hook.js` looks for a bash that really works (each candidate must run `bash -c "echo ok"`) and, with `--blocking`, exits 0 only when the guard exits 0. No working bash, a missing guard script, a guard that is killed or exits with any other code: exit 2, with a one-line reason. A guard that cannot run blocks.

**The other hooks fail open.** Formatting, type checking, related tests, file tracking and metrics keep the form `bash scripts/<name>.sh 2>/dev/null || true`. They are advisory: when bash cannot start they do nothing, and the edit proceeds.

**Upgrading an existing install.** The installer never overwrites `.claude/settings.json`, so an install made before the launcher existed keeps the old guard lines, and with them the fail-open behaviour. To move it:

1. Re-run the installer (`npx dos-apes-super-agent --local`). It copies `scripts/run-hook.js` and leaves `.claude/settings.json` alone.
2. In `.claude/settings.json`, under `hooks.PreToolUse`, replace the two guard `command` values. Old:

   ```json
   "command": "bash scripts/guard-main-branch.sh",
   "command": "bash scripts/guard-forbidden-commands.sh",
   ```

   New (paste these two lines over them):

   ```json
   "command": "node scripts/run-hook.js --blocking scripts/guard-main-branch.sh",
   "command": "node scripts/run-hook.js --blocking scripts/guard-forbidden-commands.sh",
   ```

   Leave `type`, `timeout` and every other hook as they are. The shipped policy denies the agent edits to `.claude/settings.json`, so this is a change you make yourself.

#### Windows

- **Git for Windows is required.** Claude Code runs hook commands through Git Bash on Windows. Without it, Claude Code uses its PowerShell tool, where neither the `Bash(...)` permission rules nor the Bash guard hook apply: the shipped policy does not cover PowerShell-tool sessions.
- **Which bash the guards use.** `run-hook.js` tries, in order: `CLAUDE_CODE_GIT_BASH_PATH` when it names a file; Git for Windows' own bash, found from where `git.exe` is on PATH; then every `bash.exe` on PATH. The WSL launcher is skipped unless it can actually run a command.
- **Git Bash in an unusual place.** Set `CLAUDE_CODE_GIT_BASH_PATH`, the variable Claude Code itself uses, in your settings `env`:

  ```json
  { "env": { "CLAUDE_CODE_GIT_BASH_PATH": "D:\\tools\\git\\bin\\bash.exe" } }
  ```

- **With no working bash at all, every Edit, Write and Bash call is blocked**, with a line starting `run-hook: no working POSIX bash`. That is the guards failing closed. Install Git for Windows or set the variable above.

The permission policy behind the guards is explained in `.claude/settings.README.md`.

### Antigravity (agy) runtime

Claude Code is the default runtime. The installer can also set a project up for Google Antigravity's CLI, `agy`, alone or beside Claude Code:

```bash
npx dos-apes-super-agent --runtime agy --local     # Antigravity only
npx dos-apes-super-agent --runtime both --local    # Claude Code and Antigravity
```

`--runtime` takes `claude` (the default), `agy`, `both`, or a comma list (`claude,agy`). An unknown value stops the installer before it writes anything. The two runtimes are listed in `scripts/runtimes.js`.

**What agy is here, and what it is not.** agy is a runtime: it executes missions, and it can be the fixer in the L8 loop. It is not an L8 reviewer. The reviewers are `codex` and `copilot`; see [Choosing the reviewer](#choosing-the-reviewer).

**What an agy install writes:**

| Path | What it is |
|------|------------|
| `.agents/skills/<name>/SKILL.md` | Every command and skill (33) as an Antigravity skill. The folder name is the skill name |
| `.agents/skills/<name>/references/part-N.md` | The rest of a skill that is too long for one file |
| `.agents/hooks.json` | The guards and the other hooks, each run through `scripts/runtime-hook-adapter.js` |
| `GEMINI.md` | The project brain file, as `CLAUDE.md` is for Claude Code |
| `scripts/`, `lib/`, `.planning/`, `.dos-apes/`, `docs/templates/` | The same as a Claude Code install |

With `--global` the skills and `hooks.json` go to `~/.gemini/config/`. An agy-only install writes no `.claude/` and no `CLAUDE.md`. The skills are regenerated on every install; `GEMINI.md` and `hooks.json` are never overwritten.

**Long skills are split.** Antigravity reads at most 24,000 bytes of a `SKILL.md`. A skill over that continues in `references/part-2.md`, `part-3.md` and so on (each at most 24,000 bytes and 700 lines), cut at section headings and never inside a code block. Its `SKILL.md` starts with the list of parts and says to read them all, in order, before acting. `apes-build`, `cross-model-review` and `missions` are split today.

**The source files are not changed.** `.claude/commands/*.md` and `.claude/skills/*.md` stay written for Claude Code. The agy copies are made at install time: skill paths are rewritten, and a command that uses the Tasks API or `EnterWorktree` gets a short note at the top mapping those to Antigravity's tools.

**Hooks.** Antigravity blocks a tool call only when a hook exits 0 and prints `{"decision":"deny"}`; a hook that fails or times out lets the call through. The framework's guards speak Claude Code's contract (exit 2 to block), so `scripts/runtime-hook-adapter.js` sits between them: it translates the tool call, runs the guard, and prints a deny whenever the guard blocks or cannot run. The file's name is permanent, because an installed `hooks.json` names it.

Commit `.agents/hooks.json` and `scripts/`. A mission worktree is a checkout of the repository, so it has the guards only if they are committed.

**Where the hooks are known to work.** Enforcement was measured for the `agy` CLI on Windows (agy 1.5.25) and on macOS (agy 1.5.26): a forbidden command and a file write on `main` were both denied, also with `--dangerously-skip-permissions`. It has not been measured on Linux. Whether the Antigravity IDE and the Antigravity desktop app run these hooks is not verified; do not rely on the guards there.

**Approval prompts for the verification runner and the review loop.** A mission runs two commands many times: `node scripts/verify-run.js <check>` and `node scripts/codex-review-loop.js --mission <id>`. If agy asks you to approve them again and again, allow those two commands yourself; the framework does not do it for you. This is what is known, and how it is known:

- *Stated in the documentation shipped with agy 1.5.25, not measured.* A PreToolUse hook that answers `"allow"` "automatically allow[s] the tool execution". The framework's adapter has given that answer for every call its guards pass since 4.2.0, so an install already does what the hook contract offers. The same documentation says an `"ask"` prompt "respects [the] Always Allow cache", and lists two settings: **Command Allowlist / Denylist** ("terminal commands that are always permitted or always blocked") and **Permission Grants**, global or per project.
- *To allow the two commands:* choose "Always Allow" when agy first asks about each one, or add `node scripts/verify-run.js` and `node scripts/codex-review-loop.js` to the Command Allowlist in agy's settings (or as a project Permission Grant). Allow exactly these two. Do not allow `node` or `node scripts/` as a whole: other scripts there change mission records.
- *Measured (agy 1.5.25, Windows, `agy -p`):* a headless run never asks for approval, whatever a hook answers, so the effect of any of this on prompts could not be measured. Whether an allowlist entry or an `"allow"` answer stops the prompts in an interactive session is **unmeasured**. No framework code was changed for it in 4.4.0.
- *4.5.0, read not measured.* The documentation shipped with agy 1.5.30 (its built-in `antigravity_guide` skill) lists "Command Allowlist / Denylist" as an entry in the app's Settings sidebar and names no file or key that stores it. The installer therefore writes nothing for it, and the instructions above stand. agy's online documentation describes `permissions.allow` rules of the form `command(...)` in the user-level `~/.gemini/antigravity-cli/settings.json`, with full-line exact matching on Windows; that is a per-user file outside the project, it was not tested here, and the installer does not touch it.
- *Measured:* a guard's deny wins. With two hooks on one call, one answering deny and one answering allow, the command did not run, in either order. Allowing a command in agy does not switch a guard off.

**agy as the L8 fixer.** In `.dos-apes/codex-review-config.json`, `"fixer": "agy"` makes the review loop hand findings to `agy` instead of `claude` (an agy-only install sets this in a new config). `fixer_model` optionally names the model. The loop runs agy headless as `agy -p "<prompt>" --dangerously-skip-permissions`, so before every fix it checks that the guards are live: it runs the installed PreToolUse hook on a forbidden command and goes on only if the answer is a deny. If not, the loop stops with exit 1 and says what was missing. The check and its limits are described in `.dos-apes/codex-review-config.README.md`. It shows the guards were live at that moment; it is not a sandbox.

**What the agy fixer is not.** The `claude` fixer runs under Claude Code's permission allowlist (`.claude/settings.json`). The `agy` fixer has no allowlist: with permissions skipped, the denylist guards are the only control, and there is no isolation boundary around it. Use it only on repositories whose content you trust. On Windows agy's shell is PowerShell, and the forbidden-commands guard was written for bash commands; its coverage of PowerShell-native commands is not measured.

**Remote control and a slash command as the start prompt.** *Reported from the field, not reproduced here:* with agy's remote control switched on, a slash command given as the session's start prompt can be dropped, and the session starts with no task. Start the session first, then send the command (`/apes-build --mission M-0001`) as its first message.

**Re-installing over an existing `.agents/hooks.json`.** The installer upgrades the framework's own group (`"dos-apes"`) when it is exactly what a release wrote, and prints what changed. Every other group keeps its bytes. A `"dos-apes"` group you edited is reported and left alone, with the differences listed; a file with no `"dos-apes"` group is left alone too. `--dry-run` prints all of this and writes nothing. See [Installer Flags](#installer-flags).

**Before your first mission:**

1. Commit `.agents/hooks.json` and `scripts/`, so that mission worktrees contain the guards.
2. Make sure `node` is on `PATH`. Every hook in `hooks.json` starts with `node`.
3. Check the guards once. On `main`, ask `agy` to write a file, and confirm that the answer is a denial ("tool call denied by pre-tool hook: Cannot edit files on main branch") and that the file was not created.

### What Gets Installed

```
project-root/
├── CLAUDE.md                    # Project brain (generated for your stack)
├── .claude/
│   ├── commands/                # 18 slash commands
│   │   ├── apes-build.md
│   │   ├── apes-feature.md
│   │   ├── apes-fix.md
│   │   ├── apes-refactor.md
│   │   ├── apes-map.md
│   │   ├── apes-mission.md      # Mission CRUD and state transitions
│   │   ├── apes-evidence.md     # Generate evidence packets
│   │   ├── apes-verify.md
│   │   ├── apes-test-e2e.md
│   │   ├── apes-test-visual.md
│   │   ├── apes-test-a11y.md
│   │   ├── apes-security-scan.md
│   │   ├── apes-codex-review.md # L8 single-shot review + --loop driver
│   │   ├── apes-board.md
│   │   ├── apes-gc.md
│   │   ├── apes-status.md
│   │   ├── apes-metrics.md
│   │   └── apes-help.md
│   ├── skills/                  # 15 domain skills + README
│   │   ├── product.md
│   │   ├── orchestration.md
│   │   ├── architecture.md
│   │   ├── backend.md
│   │   ├── frontend.md
│   │   ├── testing.md
│   │   ├── browser-verification.md
│   │   ├── design-integration.md
│   │   ├── review.md
│   │   ├── observability.md
│   │   ├── devops.md
│   │   ├── missions.md          # Mission file format and lifecycle
│   │   ├── worktrees.md         # Mission worktree management
│   │   ├── evidence-packets.md  # Evidence packet format and review
│   │   └── cross-model-review.md # L8 consumer protocol (triage / fix / terminal states)
│   ├── settings.json            # Hooks, permissions, MCP servers
│   └── settings.README.md       # Why the permission policy is what it is
├── lib/                         # Library layer — canonical mission API
│   ├── mission-schema.js        # Frozen constants + validation + migration framework
│   ├── mission-parser.js        # Frontmatter / body / acceptance / workpad parsing
│   ├── mission-tracker.js       # MissionTracker — identity, state, deps, workpad, authoring, merge record
│   ├── project-config.js        # Reads .dos-apes/project-config.json (integration branch)
│   ├── review-findings.js       # Counts and lists a review's findings by severity
│   ├── review-policy.js         # Reads .dos-apes/review-policy.json at the merge-base; the escalation rules
│   ├── delivery.js              # The live delivery check and the Stop gate's trigger
│   └── review-target.js         # Which mission file and which head an L8 review looks at
├── scripts/                     # 35 hook + helper scripts
│   ├── guard-main-branch.sh
│   ├── guard-forbidden-commands.sh
│   ├── run-hook.js              # Runs a guard with a bash that works; blocks when none does
│   ├── hook-format-and-stage.sh
│   ├── hook-typecheck.sh
│   ├── hook-test-related.sh
│   ├── track-modified-files.sh
│   ├── check-coverage.sh
│   ├── check-secrets.sh
│   ├── check-doc-drift.sh
│   ├── check-task-gates.sh
│   ├── check-structure.sh
│   ├── metrics-init.sh
│   ├── metrics-update.sh
│   ├── metrics-summary.js       # Renders the /apes-metrics session block
│   ├── mission-cli.js           # Thin CLI wrapper around MissionTracker (JSON I/O); record-merge
│   ├── mission-worktree.js      # Worktree create/sync/remove/list
│   ├── mission-next.js          # Picks the next unblocked mission in todo/
│   ├── mission-filter.js        # Filters the mission list by phase or label
│   ├── mission-dashboard.js     # Renders the /apes-status dashboard
│   ├── json-field.js            # Prints one field of a JSON document
│   ├── verify-run.js            # Run a named check; write its output and one verification.jsonl entry
│   ├── guard-evidence-files.sh  # Keeps the file tools off verification.jsonl and verification/
│   ├── log-verification.js      # Record a skipped level, with the reason
│   ├── evidence-packet.js       # Generate the proof-of-work bundle
│   ├── codex-check.js           # L8 prerequisite check (CLI + auth + structured-output capability)
│   ├── codex-config.js          # L8 config loader
│   ├── codex-envelope.js        # L8 result classifier used by /apes-verify
│   ├── codex-review.js          # L8 single-shot review primitive
│   ├── codex-providers.js       # L8 reviewer-CLI adapters (codex, copilot)
│   ├── codex-review-loop.js     # L8 review-fix-review loop driver
│   ├── escalation-check.js      # Must a person see this mission? (no model)
│   ├── adjudicate-delegate.js   # One ruling from the delegate, inside fixed limits
│   ├── check-delivery.js        # Live check: pushed, pull request, CI green
│   ├── stop-delivery-gate.js    # Stop hook: finish delivery of a mission in review
│   ├── runtimes.js              # The runtimes the framework runs under (claude, agy)
│   └── runtime-hook-adapter.js  # Runs the hook scripts under Antigravity's hook contract
├── .planning/                   # Project state
│   ├── PROJECT.md               # Vision, users, success criteria
│   ├── ROADMAP.md               # Strategic phases + auto-tracked missions
│   ├── MEMORY.md                # Cross-session learnings
│   ├── active-mission           # Single line: ID of mission this session is executing
│   └── missions/                # Mission files per state
│       ├── todo/
│       ├── doing/
│       ├── review/
│       ├── done/
│       └── canceled/
├── .dos-apes/                   # Project config, L8 config + capability cache + review history
│   ├── project-config.json           # integration_branch (default "main"), language (default "en-US")
│   ├── review-policy.json            # escalation rules, who adjudicates, the delivery gate, evidence caps
│   ├── framework-files.json          # the scripts/ and lib/ files the installer wrote (rewritten on every install)
│   ├── codex-review-config.json      # enabled flag, provider, model, severity gate, skip globs
│   ├── codex-review-config.README.md # field-by-field documentation
│   ├── codex-review-prompt.md        # reviewer prompt template (placeholders for diff/mission)
│   ├── codex-review-schema.json      # JSON schema the reviewer's answer must conform to
│   ├── codex-capabilities.json       # 24h-TTL readiness cache, keyed by provider + model
│   ├── verification.json             # named checks: level + command, run by scripts/verify-run.js
│   └── codex-reviews/                # <mission-id or adhoc>/…: reviews, per-iteration packets; result.json
├── docs/templates/              # PRD, ADR, ExecPlan, mission, architecture rules
├── claude-desktop-skills/       # 4 authoring skills to copy into a Claude Desktop project
└── .github/workflows/           # CI workflow templates (optional)
    ├── weekly-quality.yml
    ├── dependency-audit.yml
    └── post-merge-verify.yml
```

The installer never overwrites an existing `CLAUDE.md`, `.claude/settings.json`, `.planning/`, `.dos-apes/codex-review-config.json`, `.dos-apes/project-config.json`, `.dos-apes/review-policy.json`, `.dos-apes/verification.json` or any existing file in `.github/workflows/`. With `--no-hooks`, `scripts/` and `lib/` are not installed.

This is a Claude Code install (`--runtime claude`, the default). For what `--runtime agy` writes instead of `.claude/` and `CLAUDE.md`, see [Antigravity (agy) runtime](#antigravity-agy-runtime); it never overwrites an existing `GEMINI.md` or `.agents/hooks.json`.

---

## Git Workflow

Built-in branching strategy with hook-enforced main branch protection:

| Action | What Happens |
|--------|-------------|
| Phase start | Branch from main: `feat/phase-N-description` |
| Each task | Commit + git tag: `phase-N/task-M-complete` |
| Phase complete | Squash merge to main |
| Task rollback | `git reset --hard phase-N/task-M-complete` |
| Approval gates | `[APPROVAL]` tasks block until human confirms |
| Browser gate | `[GATE] UI Smoke Test` verifies app works in browser after each phase |

---

## CI Workflows (Optional)

GitHub Actions templates are installed to `.github/workflows/`:

| Workflow | Schedule | Purpose |
|----------|----------|---------|
| `weekly-quality.yml` | Monday 3am | Claude Code runs build, typecheck, lint and tests, fixes what fails, opens a pull request. Opt-in, see below. Not installed for an agy-only project |
| `dependency-audit.yml` | Biweekly | npm audit + auto-update with test verification. Opt-in, and not yet working, see below |
| `post-merge-verify.yml` | On merge to main | Full verification pyramid after every merge |

Skip with `npx dos-apes-super-agent --no-ci`.

**Both scheduled workflows are off by default.** Each runs only when its repository variable is set to `true` (Settings → Secrets and variables → Actions → Variables); otherwise its job is skipped, not failed:

| Workflow | Variable |
|---|---|
| `weekly-quality.yml` | `DOS_APES_WEEKLY_SWEEP` |
| `dependency-audit.yml` | `DOS_APES_DEPENDENCY_AUDIT` |

**`dependency-audit.yml` is not yet working.** As written it cannot succeed: it has no `permissions` block, no git identity and no `GH_TOKEN` for `gh`, and it writes `audit-report.json` into the tree on every run. Its header lists the gaps. Repair your copy before you turn it on. `weekly-quality.yml` has the same gaps on its pull-request step.

**Node version.** No template names a Node version. At install the installer picks where each workflow reads it from, in this order, and prints the choice:

1. `.nvmrc` or `.node-version`, when the project has one (`node-version-file`).
2. `package.json`, when it declares `engines.node` (`node-version-file: package.json`).
3. Otherwise the major version of the Node that ran the installer (`node-version: '24'`).

**The weekly sweep costs money and is off until you turn it on.** `weekly-quality.yml` runs Claude Code headless in CI. Every run bills API usage to the account that owns the `ANTHROPIC_API_KEY` secret, and the workflow sets no spending cap. It needs two switches:

1. Repository variable `DOS_APES_WEEKLY_SWEEP` set to `true`. With any other value, or none, the job is skipped, not failed.
2. Repository secret `ANTHROPIC_API_KEY`. With the variable on and the secret empty, the job fails at its first step with a message that says so.

**agy-only installs do not get `weekly-quality.yml`.** It runs Claude Code and reads `CLAUDE.md`; an install made with `--runtime agy` has neither. A sweep that runs on agy does not exist yet.

**Existing workflow files are never overwritten.** If `.github/workflows/<name>.yml` already exists, the installer keeps it and prints its name. To take a newer template, delete or rename your file and run the installer again, or copy the changes in by hand from the package's `framework/ci/` (replace the `__DOS_APES_NODE_VERSION__` placeholder with a version).

---

## Configuration

### settings.json

The main configuration file at `.claude/settings.json` controls:

- **Hooks** — SessionStart, PreToolUse, PostToolUse, Stop hooks
- **Permissions** — Allowed CLI commands (git, npm, node, etc.)
- **MCP Servers** — Playwright MCP for browser testing
- **Environment** — Framework version and flags

The reasoning behind the permission rules, the guard hook and the Windows notes is in `.claude/settings.README.md`. The policy denies the agent edits to `.claude/settings.json`; put personal permission additions in `.claude/settings.local.json`.

### .dos-apes/project-config.json

Four keys. `min_free_gb` (default 5) and `cleanup_commands` (default none): see [Disk space and cleanup commands](#disk-space-and-cleanup-commands). `integration_branch` (default `"main"`): see [Integration branch](#integration-branch). `language` (default `"en-US"` on a new install): the language the project is written in. When the installer generates a new brain file (`CLAUDE.md` or `GEMINI.md`) it adds one line for it. For `en-US`: "US English only, in user-facing text, code names, comments, missions and docs." Another value names that language. `null`, or no key, adds no line. An existing brain file is never rewritten: to apply the setting to one, add the line yourself.

### .dos-apes/review-policy.json

When a person must look at a mission, who may accept residual review findings, whether `review → done` needs the work pushed and CI green, and the evidence size caps. Read at the merge-base, never from the mission branch. See [Findings, the blocking bar and who decides](#findings-the-blocking-bar-and-who-decides) and [Delivering a mission](#delivering-a-mission).

### .dos-apes/codex-review-config.json

The L8 reviewer config. Defaults for a new installation:

| Key | Default | Meaning |
|-----|---------|---------|
| `enabled` | `false` | Master switch for L8 |
| `provider` | `"codex"` | Reviewer CLI: `"codex"` or `"copilot"` |
| `model` | `"gpt-6.1-sol"` | Model the reviewer is asked for |
| `reasoning_effort` | `"high"` | `"low"`, `"medium"` or `"high"` |
| `sandbox` | `"read-only"` | The only value accepted |
| `max_iterations` | `3` | Cap on the review-fix-review loop |
| `loop_on_severity` | `["high", "critical"]` | Severities that trigger another fix pass |
| `fixer` | `"claude"` | Who applies fixes in the loop: `"claude"` or `"agy"`. A new config on an agy-only install gets `"agy"` |
| `fixer_model` | absent | Optional model for the fixer; absent means the fixer's own default |
| `diff_base` | `"main"` | Diff base when neither `--base` nor `integration_branch` supplies one |
| `timeout_seconds` | `300` | Per-review timeout |
| `skip_paths` | `node_modules/**`, `dist/**`, `build/**`, `.worktrees/**` | Globs excluded from review |

Field-by-field documentation is installed beside it as `.dos-apes/codex-review-config.README.md`.

### CLAUDE.md

Your project brain file. The CLI generates it with your tech stack, but you should maintain it:

- Add project-specific conventions as they emerge
- Log mistakes so the agent doesn't repeat them
- Keep it under 2000 tokens — prune aggressively
- Commit to git so it persists across sessions

### Installer Flags

```bash
npx dos-apes-super-agent                   # Interactive setup
npx dos-apes-super-agent --local           # Install to ./.claude/ (this project)
npx dos-apes-super-agent --global          # Install to ~/.claude/ (all projects)
npx dos-apes-super-agent --greenfield      # New project (skip prompt)
npx dos-apes-super-agent --brownfield      # Existing project (skip prompt)
npx dos-apes-super-agent --yes             # Accept all defaults and ask nothing (see below)
npx dos-apes-super-agent --runtime agy     # Runtime: claude (default), agy, both, or claude,agy
npx dos-apes-super-agent --no-hooks        # Skip hook scripts
npx dos-apes-super-agent --no-ci           # Skip CI workflow templates
npx dos-apes-super-agent --dry-run         # Write nothing; print what a re-install would change in existing hooks
npx dos-apes-super-agent --version         # Print version
npx dos-apes-super-agent --help            # Show all options
```

`--yes` asks nothing. Without `--local` or `--global` it installs into this project. Without `--greenfield` or `--brownfield` it chooses **brownfield** when the directory already holds a project manifest (`package.json`, `pyproject.toml`, `requirements.txt`, `go.mod`, `Cargo.toml`, `pom.xml`, `build.gradle`, `build.gradle.kts`, `Gemfile`, `composer.json`) or a non-empty `src/` or `app/` directory, and **greenfield** otherwise. It prints what it chose. Without `--yes`, a prompt that reaches the end of its input (no terminal, a closed pipe) exits 1 and installs nothing.

**Re-installing: what is upgraded and what is left alone.** Commands, skills, scripts and `lib/` are the framework's and are refreshed on every install. From 4.5.0 the hooks already in place are upgraded too, under one rule: a hook is replaced only when it is exactly what some release wrote.

| File | Upgraded | Left alone |
|---|---|---|
| `.agents/hooks.json` | the `"dos-apes"` group, as a whole, when it is a group a release wrote | every other group, byte for byte; a `"dos-apes"` group you edited (reported, with the differences); a file without that group |
| `.claude/settings.json` | each hook whose command runs a framework script (`scripts/*.sh`, `scripts/*.js`), when it is a hook a release wrote; hooks added since the version the file records (`env.DOS_APES_VERSION`) are added; the recorded version | `permissions`, `mcpServers` and every other key, byte for byte; your own hooks; a framework hook you edited (reported); a framework hook you removed (not put back); the session banner and the Stop review prompt |

The installer prints each change (`+` added, `~` changed). `--dry-run` prints the same and writes nothing; it previews the hook upgrade only, not the rest of an install. `--no-hooks` upgrades no hooks. A `.claude/settings.json` that records no version gets nothing added, and the output says which hooks it lacks. Everything else that already exists (`CLAUDE.md`, `GEMINI.md`, `.planning/`, `.dos-apes/*.json`, workflow files) is still never overwritten.

---

## The AI Software Company

Every `/apes-build` run assembles an AI software company:

- **Product Manager** (lead) — Parses the PRD, writes acceptance criteria, structures the backlog
- **Architect** — Designs the system, writes ADRs and ExecPlans, defines architecture rules
- **Engineers** (builder) — Implement against the architect's contracts, write unit tests
- **QA** (tester) — Verifies every acceptance criterion has a passing test, runs the pyramid
- **Reviewer** — Confidence-scored code review, security audit, never fixes directly

Each role loads specific skills and has defined handoff gates. The task state machine (BACKLOG → READY → IN_PROGRESS → IN_REVIEW → IN_QA → VERIFIED → MERGED) enforces that work doesn't skip steps. Gate checks are mechanical — no agent can bypass them.

---

## Philosophy

### Plan First, Execute Second

Every piece of work starts in plan mode. A good plan pays back 5x during execution. The framework enforces this — `/apes-build` plans before it builds, `/apes-feature` specs before it codes.

### Verify Everything

The agent must prove its work, not just claim completion. Hooks make verification automatic. If the agent can't verify it, it's not done.

### Skills Over Agents

The first version had 12 hardcoded agents. The framework now has 15 skill files that any teammate can load, including product and orchestration skills for requirements analysis and coordination. The platform handles orchestration; the framework provides domain expertise.

### Hooks Over Trust

Quality checks fire deterministically regardless of agent behavior. TypeScript is checked on every `.ts` edit. Tests run on every test file change. Main branch is protected on every write. No cooperation required.

---

## Troubleshooting

### Commands not showing up

Slash commands must be in `.claude/commands/`. If you installed globally, they're in `~/.claude/commands/`. Restart Claude Code after installing.

Under `agy` the commands are skills in `.agents/skills/`, or in `~/.gemini/config/skills/` for a global install. On agy 1.5.26 the `/skills` menu can report "0 skills" while the commands work. Type `/` to see them.

### Hooks not firing

Check that the `scripts/` directory exists in your project root and that the scripts are executable. On Windows, Claude Code runs hook commands through Git Bash; install [Git for Windows](https://git-scm.com/download/win), and if Git Bash is in a nonstandard location set `CLAUDE_CODE_GIT_BASH_PATH` in your settings `env`. See [Windows](#windows).

If your `.claude/settings.json` hook commands reference the retired `scripts\run-hook.cmd` wrapper, re-run the installer: it rewrites them to the plain `bash scripts/*.sh` form. Then move the two guards onto `scripts/run-hook.js` as described under [Hook Scripts](#hook-scripts-deterministic-quality), "Upgrading an existing install".

### Every Edit, Write and Bash call is blocked

A message starting `run-hook:` means a guard could not run, and it blocked instead of letting the call through. The message names the reason: usually no working bash (install Git for Windows, or set `CLAUDE_CODE_GIT_BASH_PATH`), or a guard script missing from `scripts/` (re-run the installer).

### A guard script crashes, or every tool call is denied, on macOS or Linux

If a guard prints `command not found` and `syntax error: unexpected end of file` (for example `guard-main-branch.sh: line 18: : command not found`), or every tool call is denied right after an install on macOS or Linux, the install came from a package whose shell scripts have Windows line endings. bash cannot run them. Versions 3.0.0, 3.3.0, 3.4.0 and 3.6.0 through 4.2.0 are affected.

Upgrade to 4.2.1 or later and run the installer again in the project (`npx dos-apes-super-agent@latest`, with the same `--runtime` as before). It rewrites `scripts/` and leaves `CLAUDE.md`, `GEMINI.md`, your settings and `.planning/` alone. Then commit `scripts/`.

### The guards do not block anything

If a write on `main` or a force push goes through, check the two guard lines under `hooks.PreToolUse` in `.claude/settings.json`. If they read `bash scripts/guard-*.sh`, the install predates the launcher; paste the two replacement lines from "Upgrading an existing install". An install made with `--no-hooks` has no guard scripts at all.

Under `agy`, check four things: `.agents/hooks.json` is present and committed; `scripts/` is present; `node` is on `PATH`; and the install was not made with `--no-hooks`, which writes no `hooks.json` and no scripts.

### `record-merge` refuses

The message says why. The common cases: the local integration branch has not been pulled since the merge (pull it); other commits have landed on it since (name the merge with `--commit <sha>`); the mission branch was deleted (restore it, or close with `--none --reason "<text>"`); git is older than 2.38.

### Playwright MCP not connecting

The framework configures Playwright MCP in `settings.json`, but you need `@playwright/mcp` installed. It will auto-install via `npx` on first use, but you can pre-install:

```bash
npm install -D @playwright/test
npx playwright install
```

### Gate check failing

Task state transitions are enforced by `scripts/check-task-gates.sh`. If a gate blocks progression, fix the underlying issue (e.g., failing tests for IN_PROGRESS → IN_REVIEW). The gate will tell you which check failed. Do not bypass gates — they exist to catch issues early.

### Coverage gate failing

The default threshold is 80%. Change it with the `COVERAGE_THRESHOLD` environment variable, or pass it as the first argument:

```bash
COVERAGE_THRESHOLD=70 bash scripts/check-coverage.sh
bash scripts/check-coverage.sh 70
```

---

## Credits

Built on patterns from:

- **[Claude Code Agent Teams](https://docs.anthropic.com/en/docs/claude-code)** — Native multi-agent orchestration
- **[GSD](https://github.com/glittercowboy/get-shit-done)** — Spec-driven development, context engineering
- **[VibeKanban](https://vibekanban.com)** — Git worktree orchestration, parallel execution
- **[Ralph Wiggum](https://github.com/anthropics/claude-code/blob/main/plugins/ralph-wiggum/README.md)** — Iterative loops, persistence
- **Boris Cherny's Workflow** — Verification-first philosophy, shared CLAUDE.md
- **[OpenAI Harness Engineering](https://x.com/GrantSlatton/status/1888657344296124680)** — "Map not manual", mechanical enforcement over documentation

---

## License

MIT — Use freely, contribute back.

---

🦍🦍 **Dos Apes: We ain't monkeying around with code!**
