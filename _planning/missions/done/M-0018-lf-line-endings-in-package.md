---
id: M-0018
schema_version: 2
title: LF line endings in package
state: done
created: 2026-12-08
updated: 2026-12-10
workspace:
  branch: fix/m-0018-lf-line-endings-in-package
  worktree: .worktrees/M-0018
merge:
  merged: true
  commit: 04e234081c68cba50fcd476cfa93eeeeec5d9527
  branch_tip: 3e35a37a45d9bba0c30e03866f811af64e94a6ec
  integration_branch: main
  merged_at: 2026-12-10T19:02:28.038Z
---

## Context

Hotfix, target 4.2.1. Follow-up to M-0017 (4.2.0, merged as b20318f, PR #35).

dos-apes-super-agent@4.2.0 and @4.1.1 on npm ship Windows line endings: all
13 framework/scripts/*.sh files contain CRLF, and so do 85 (4.2.0) / 83
(4.1.1) other files, including bin/cli.js and every framework/scripts/*.js
that starts with a shebang. The same files in git are LF. The repository had
no .gitattributes; the packages were published from a Windows checkout where
git converted text files to CRLF, and npm packed the files as they were on
disk.

On macOS, a 4.2.0 install with --runtime agy crashes its guards
("guard-main-branch.sh: line 18: : command not found ... syntax error:
unexpected end of file"). The adapter fails closed, so every tool call is
denied.

CI and the Mac pre-publish check both ran from a git checkout (LF), never
from the Windows-built tarball. The packaging test checked file names, not
file bytes.

## Acceptance

- [x] K: M-0017 closeout. recordMerge("M-0017", { commit: "b20318f" }) on root
      _planning/missions; on success the reviewer confirmation is appended
      verbatim and M-0017 moves review -> done; a refusal is recorded verbatim
      and M-0017 stays in review/.
- [x] A1: a test over the exact file set npm would pack fails, naming each
      file, if any contains a CR byte. Shown failing in the Windows worktree
      before any fix.
- [x] A2: .gitattributes at the repo root ("* text=auto eol=lf"); .cmd, .bat,
      .ps1 and binary files listed first and exempted if any exist.
- [x] A3: the worktree is refreshed to LF without touching the primary
      checkout; git ls-files --eol shows no w/crlf; git status shows no
      content change other than the new files.
- [x] A4: tools/check-pack-eol.js (zero-dep, outside framework/) wired as
      package.json prepublishOnly; exits 1 naming the files when any packed
      file contains a CR byte; tested both ways.
- [x] A5: bin/cli.js writes *.sh files with LF whatever the source has; a test
      feeds a CRLF source and asserts LF output.
- [x] A6: the A1 test runs in all 4 CI matrix jobs.
- [x] B: the installer "Next steps" block follows the runtime set (agy only,
      claude byte-identical to 4.2.0, both); tests for the three cases.
- [x] P: CHANGELOG [4.2.1], README Troubleshooting, CLAUDE.md hazard;
      affected-version table from the registry; 4.2.1; npm test; the packed
      .tgz itself has zero files with a CR byte; M-0018 in review; gate
      report; branch pushed, PR opened, gh pr checks watched on all 4 matrix
      jobs and CodeQL.

## Implementation notes

- Unattended run from a single brief. The builder may commit on the mission
  branch, push it and open the PR. It may not merge, push to main, tag,
  publish or run npm deprecate.
- Order: K, A, B, P. One commit per part. Imperative, ASCII-only messages.
- Red-first TDD. Zero npm dependencies.
- Every ruling in the brief is a fixed fact. Repo evidence that contradicts
  one is flagged in the gate report, not silently reconciled.

## Out of scope

Dropping a .gitattributes into user projects. The six follow-ups parked in
M-0017 (fixer isolation, base-branch guards, PowerShell coverage,
PostToolUse / stop-review live evidence, /skills menu, L0.5 self-review).
GEMINI.md placeholder content in user projects. Merging, tagging,
publishing, npm deprecate.

## Workpad

<!-- Append timestamped entries; do not delete prior entries. -->

### 2026-12-08 22:53
Builder report (Claude Code, one unattended session, Windows 11, Node 24.19.0). Step 1 4452e7b: mission filed. K 9ea4869: recordMerge(M-0017, b20318f) succeeded at the first attempt; reviewer confirmation appended verbatim; M-0017 is in done/. A f0729eb: .gitattributes (* text=auto eol=lf, no exemptions needed), pack EOL test in bin/cli.test.js (red: 98 of 98 packed files had a CR byte in this worktree), worktree refreshed to LF (git ls-files --eol: 198 w/crlf before, 0 after), tools/check-pack-eol.js as prepublishOnly, installer writes *.sh with LF. B a370674: Next steps follows the runtime set; claude output byte-identical to 4.2.0. P: CHANGELOG [4.2.1], README Troubleshooting, CLAUDE.md hazard 14, ARCHITECTURE version row, 4.2.1. npm test: exit 0; the 25 suite summary lines add up to 1036 passed, 0 failed. npm pack: 98 files, 0 CR bytes in the decompressed archive; .tgz deleted. Registry check: 3.0.0, 3.3.0, 3.4.0 and 3.6.0 through 4.2.0 ship CRLF shell scripts, a wider range than the brief named. Gate report _planning/M-0018-gate-report.md (flagged items in its section 9). CI result is on the PR, not in this entry. Not merged, not tagged, not published, no npm deprecate.

### 2026-12-10 19:02
2026-12-09 Reviewer confirmation (CPO review, Claude Desktop; approved by Allen).
Merged as 04e2340, PR #36. Published as 4.2.1; registry tarball checked: 98 files, no CR
bytes.
