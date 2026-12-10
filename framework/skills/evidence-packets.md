---
name: evidence-packets
description: Format, generation, and review of mission evidence packets — the proof-of-work artifact a reviewer reads before a mission can transition to done.
allowed-tools: Read, Grep, Glob, Bash(node scripts/evidence-packet.js:*)
---

# Evidence Packets Skill

## Overview

An **evidence packet** is the bundle a reviewer reads before approving a mission. It pulls together everything that was verified (the structured log), what changed (the diff), what the auto-reviewer said, and any visual artifacts — into one directory the reviewer can browse without re-running tests.

Packets are produced by `scripts/evidence-packet.js generate <M-NNNN>` and live at:

```
.planning/missions/review/M-NNNN/evidence/
```

The output location is anchored to `review/` regardless of the mission's *current* state — a packet is a review artifact, not a mission-state artifact. Generation is idempotent; re-running wipes and rewrites the directory.

## When to generate

- **Before submitting `doing` → `review`.** The packet *is* the submission. If the generator refuses (because a required verification level didn't pass), the mission isn't ready to submit — fix the gap and re-run.
- **After a `review` → `doing` rejection,** when re-submitting. Regenerate cleanly so the packet reflects the latest commit, not the rejected one.
- **Never** after a mission lands in `done/` — the packet from the moment of approval is the historical record.

## Packet contents

```
.planning/missions/review/M-NNNN/evidence/
├── summary.md            ← Cover sheet (read this first)
├── verification.jsonl    ← Copy of the structured log
├── diff-stats.txt        ← `git diff --stat` against main
├── diff.patch            ← Full diff
├── auto-review.md        ← Most recent L0.5 auto-review (if any)
├── codex-review.json     ← The L8 review at codex.last_review_path (if recorded)
├── screenshots/          ← L7 visual artifacts (if any)
├── verification/         ← Output files of the checks the runner ran (if any)
└── verification-status.json  ← Every log entry marked verified or unverified
```

### `summary.md` — the cover sheet

The single page a reviewer reads first. It contains:

1. **Header** — mission ID, title, branch, current state, diff range against `main`.
2. **Acceptance criteria** — every entry from the mission's `acceptance` frontmatter, rendered as `- [x]` if a matching `- [x]` line exists in the workpad, otherwise `- [ ]`. A box that's still unchecked is a red flag.
3. **Verification levels** — table with one row per level (required ∪ optional ∪ logged). Columns: level ID, required/optional/no, latest outcome, summary line. The generator only commits to producing the packet when every required level has a `pass`, so this table should be all `pass` for required rows.
4. **Diff stats** — the output of `git diff --stat <merge-base>...<branch>`, with a link to the full patch.
5. **Auto-review** — pointer to and copy of the most recent `.claude/auto-reviews/M-NNNN-*.md` file, or a note that no auto-review was run.
6. **Screenshots** — file count and link to the `screenshots/` directory, or a note that no L7 artifacts exist.
7. **Verification log** — link to the raw JSONL.
8. **Verification entries** — one row per log entry: level, check, outcome, source, and `verified` or `unverified` with the reason. Below the table, whether a strict check passes, and each entry it refuses.

### `verification.jsonl`

Verbatim copy of the mission's verification log. Format documented in `.claude/skills/testing.md` ("Verification Logs"). Reviewers can grep this for a specific level, parse it programmatically, or re-derive the summary table to confirm the cover sheet is accurate.

### `verification/` and `verification-status.json`

`verification/` is a copy of the output files `scripts/verify-run.js` wrote, one per attempt. `verification-status.json` holds the same marking as the cover sheet's "Verification entries" table, machine-readable.

How an entry is marked:

| Source | Marked |
|---|---|
| `runner` | verified when its output file exists in the mission's `verification/` directory and the file's sha256 matches the entry |
| `script` | the L8 entry `codex-review.js` writes: verified only when the review file at `codex.last_review_path` is present, is a review, and agrees with the entry (mission id, verdict, outcome, findings count, and head when both record one). A `script` label on any other entry verifies nothing |
| `manual` | unverified (`log-verification.js`, including a check script run outside the runner) |
| `legacy` | unverified (no `source` field; written before 4.3.0) |

A level's outcome on the cover sheet is set by its latest verified entry or skip with a reason. An unverified entry is listed and never sets or overrides it; a level with only unverified entries shows `(no verified run)`, and a required level needs a verified `pass`.

An entry is superseded, and no longer counts, only when a later verified entry or skip with a reason covers the same ground. For any entry: a later skip with a reason at its level. For an entry that names a check: a later verified run of the same check. For an entry that names none (hand-written or pre-4.3.0), which speaks for its whole level: later verified runs of every check `.dos-apes/verification.json` defines at that level. A superseded entry stays in the log and stays marked.

`--strict` refuses an unverified `pass` that is not superseded, a `skip` with no reason, and a level whose latest verified result is `fail`.

### `diff-stats.txt` and `diff.patch`

Computed against the merge-base of the mission branch and the integration branch: `integration_branch` in `.dos-apes/project-config.json` (default `main`), the local branch when it exists, otherwise `origin/<branch>`. The diff is what would land on the integration branch if the mission branch were merged today — not the commit-by-commit history. Reviewers focus on the net change; commit history lives in git for spelunking.

### `codex-review.json`

A copy of the review file the mission's `codex.last_review_path` names: the reviewer's verdict, findings and provenance for the latest L8 run. The file is copied only when it is plainly a review: a relative path inside the project, a regular file (not a symlink), and a JSON object with a `verdict` and a `findings` list. When the mission records a path and the file is not there, or is not one of those, the packet holds no `codex-review.json` and the cover sheet says why under "Adversarial review (L8)". A mission with no `codex.last_review_path` has no L8 review to include.

### `auto-review.md`

The most-recently-modified file matching `.claude/auto-reviews/M-NNNN-*.md`. This is the L0.5 auto-reviewer's output (the JSON-emitting Stop hook captures findings here). If the auto-review found issues, those should be addressed in the workpad before the packet is submitted; a packet with a flagging auto-review is not automatically rejected, but the reviewer will look for a workpad entry explaining each finding.

### `screenshots/`

Copy of `.planning/missions/<state>/M-NNNN/screenshots/` if it exists. Populated by the L7 visual-regression run. Reviewers check that the screenshots correspond to the acceptance criteria — for example, an "endpoint X returns Y" criterion does not need a screenshot, but a "new dashboard renders the user's name" criterion does.

## What reviewers look for

Read `summary.md` top-to-bottom. In order of priority:

1. **All required acceptance criteria checked.** An unchecked required criterion blocks approval. Either add evidence in the workpad and regenerate the packet, or amend the criterion (rare; treat as a scope change).
2. **Required verification levels show `pass`.** The generator already enforces this for the levels listed in `verification.required_levels`. If a level is in the optional list and shows `fail` or `skip`, ask the author whether it should have been required.
3. **Diff size proportionate to the mission.** A four-line acceptance list with a thousand-line diff signals scope creep. A mission's diff should be reviewable without splitting attention.
4. **No surprise files.** Lockfile churn, generated files, unrelated config changes — flag for explanation.
5. **Auto-review concerns acknowledged.** If `auto-review.md` lists issues, the workpad should explain each (fixed, intentional, or false-positive with reasoning).
6. **Screenshots match the change.** When present, they should depict the new or modified UI in its intended state — not a pre-change snapshot or an unrelated page.

A reviewer who can't answer "did this mission deliver what it promised?" from `summary.md` alone should send it back with a workpad entry describing what's missing — the goal is that the packet contains its own verification.

## Refusal contract

The generator exits non-zero with `evidence-packet: missing required passing verification level(s): LX (status), LY (status)` if any of `verification.required_levels` lacks a `pass` entry in the verification log. Reasons this happens:

- The verification script for that level wasn't run.
- The script ran but failed; the latest log entry is `fail` or `skip`.
- The check was run directly instead of through `node scripts/verify-run.js <check>`, so nothing wrote an entry.

Resolution: run the missing verification, confirm the log entry, regenerate the packet. Never edit the verification log to bypass the gate; that is auditable history.

### `--strict`

`evidence-packet.js generate <M-NNNN> --strict` writes the packet and then exits 1, naming each one, if any `pass` entry that is not superseded is unverified, or any `skip` entry has no reason. A `skip` with a reason is allowed. `/apes-build` uses `--strict` before a mission moves to review; a strict failure leaves the mission in `doing/`.

Resolution: run each named check through `node scripts/verify-run.js <check>` and regenerate.

This catches a `pass` that nothing ran and an output file changed or removed after the run. It is not tamper-proof: write tools are denied on the log and the output files, but a shell can still write both. L8 and a clean-clone re-run are the independent controls.

## Idempotency

Re-running `evidence-packet.js generate <M-NNNN>` wipes `.planning/missions/review/M-NNNN/evidence/` and rewrites it from scratch. There is no merge or partial update — the packet is always a snapshot of "right now," derived from:

- The mission file's current frontmatter and workpad.
- The verification log as it exists at generation time.
- The branch's current `HEAD` against `main`'s merge-base.

If a reviewer needs to compare two versions of a packet (e.g., before and after a rejection), they should look at git history of the `evidence/` directory — every regeneration produces a commit-able state.

## Cross-references

- **`.claude/skills/missions.md`** — Mission lifecycle. The packet is the bridge between `doing` and `review`.
- **`.claude/skills/testing.md`** — Verification log format and pyramid level definitions.
- **`.claude/skills/worktrees.md`** — Where verification runs (always inside the mission's worktree).
- **`framework/scripts/evidence-packet.js`** — The generator. Errors are prefixed `evidence-packet:` and exit non-zero.
- **Slash command `/apes-evidence`** — Invokes the generator for the active mission.
