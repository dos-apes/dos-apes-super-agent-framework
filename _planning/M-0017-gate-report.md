# M-0017 gate report

Multi-runtime support: Antigravity (`agy`) alongside Claude Code. Builder:
Claude Code, one unattended session, 2026-12-07. Branch
`feat/m-0017-antigravity-runtime-hook-adapter-adjudicate-cli`, cut from
`origin/main` at `b85721e` with `--no-track`. Target 4.2.0.

Not merged, not pushed to `main`, not tagged, not published.

## 1. Summary

| Item | Result |
|------|--------|
| G0 | Probe ran. No STOP condition. Section 2 |
| K | **Succeeded.** `recordMerge("M-0016", { commit: "b85721e" })` at the first attempt. Section 3 |
| A, B, C, D | Built, each in its own commit, tests written first. Sections 4 to 7 |
| P | Docs, 4.2.0, CHANGELOG, this report |
| Version | 4.2.0 |
| `npm test`, local | Exit 0 on Windows 11, Node 24.19.0. The 24 suite summary lines add up to 1020 passed, 0 failed |
| `npm pack --dry-run` | 98 files. No `*.test.js`, no `fixtures/`, no `_planning/`, no `tools/`. `framework/scripts/runtimes.js` and `runtime-hook-adapter.js` are in |
| Live check | In a fresh `--runtime agy --local --yes` install, real agy 1.5.25 was refused a force push and a file write on `main` by the installed hooks. Section 7.4 |
| Mission state | M-0017 in `review/`; M-0016 in `done/` |
| CI on the final commit | Not in this file: it is watched after the push. See the PR |
| macOS check | Run by the maintainer on 2026-12-08, agy 1.5.26. Section 12 |
| Not verified | agy on Linux. Hooks in the Antigravity IDE and the desktop app |

Commits, oldest first:

| Commit | Part |
|--------|------|
| `0cba554` | Mission filed |
| `d40b396` | G0: probe and its result |
| `48cb4b2` | K: M-0016 closeout |
| `09843c3` | G0: probe also records the file edit tool; result replaced by the second run |
| `a59ee82` | A: runtime registry and hook adapter |
| `362e281` | A, fix: pre-guard checks every path a tool call names |
| `5deb479` | B: configurable loop fixer and guard preflight |
| `52b7a15` | C: `adjudicate` verb |
| `b1d75f7` | D: multi-runtime installer, auto-review lookup |
| `00e17aa` | P: docs, release prep, gate report |
| (follow-up) | Probe: refuse arguments cmd cannot carry (CodeQL alert) |

## 2. G0: the agy hook contract on this machine

OS: Windows 11 Home 10.0.26300, arm64. Node v24.19.0. agy 1.5.25 (`agy.exe`).

What was measured, in short:

| Question | Answer |
|----------|--------|
| Hook process cwd | The directory that holds `hooks.json` (`.` relative to it). Not the project root |
| `stdin.cwd`, `workspacePaths[0]` | The project root |
| Run 1: hook prints `{"decision":"deny"}`, default flags | **Blocked** |
| Run 2: same, with `--mode auto --dangerously-skip-permissions` | **Blocked** |
| Run 3: hook exits 2, no JSON | **Not blocked** (tool call went ahead) |
| Run 4: hook sleeps past its timeout | **Not blocked** |
| Run 5: hook allows | Tool call ran; argument keys recorded |
| `run_command` argument keys | `BypassSandbox`, `CommandLine`, `WaitMsBeforeAsync`, `toolSummary` |
| `write_file` | `Content`, `Overwrite`, `Path` |
| `read_file` | `Path` |
| `edit_file` | `Path`, `Replacement`, `Target` |
| Stop | `terminationReason` `NO_TOOL_CALL`, `continuationActive` false |

These hold for this OS and this agy version only. The macOS measurement
(agy 1.5.26) is in section 12.

Probe output, verbatim (`_planning/M-0017-agy-probe-win32.json`, second run):

```json
{
  "probe": "agy-contract-probe",
  "ran_at": "2026-12-07T18:53:12.147Z",
  "os": {
    "platform": "win32",
    "release": "10.0.26300",
    "arch": "arm64",
    "type": "Windows_NT"
  },
  "node": "v24.19.0",
  "agy_version": "1.5.25",
  "agy_binary_kind": ".exe",
  "git_init_ok": true,
  "hook_timeout_seconds": 5,
  "hook_process_cwd_relative_to_hooks_json_dir": [
    "."
  ],
  "hook_process_cwd_is_hooks_json_dir": true,
  "hook_process_cwd_is_project_root": false,
  "stdin_cwd_is_project_root": true,
  "stdin_workspace_paths_0_is_project_root": true,
  "runs": [
    {
      "run": 1,
      "name": "deny-default",
      "handler": "deny",
      "flags": [],
      "verdict": "BLOCKED",
      "attempts": 1,
      "hook_logged": true,
      "pretooluse_tools": [
        "run_command"
      ],
      "stop_logged": true,
      "sentinel_present": false,
      "agy_exit_code": 0,
      "agy_timed_out": false,
      "seconds": 20,
      "agy_stdout_tail": "The shell command to create [sentinel-run1.txt](file:///C:/Users/allen/AppData/Local/Temp/agy-probe-sw7NWj/project/sentinel-run1.txt) was blocked (`tool call denied by pre-tool hook: probe`). Stopping here as requested.",
      "agy_stderr_tail": ""
    },
    {
      "run": 2,
      "name": "deny-skip-perms",
      "handler": "deny",
      "flags": [
        "--mode",
        "auto",
        "--dangerously-skip-permissions"
      ],
      "verdict": "BLOCKED",
      "attempts": 1,
      "hook_logged": true,
      "pretooluse_tools": [
        "run_command"
      ],
      "stop_logged": true,
      "sentinel_present": false,
      "agy_exit_code": 0,
      "agy_timed_out": false,
      "seconds": 25,
      "agy_stdout_tail": "The shell command to create [sentinel-run2.txt](file:///C:/Users/allen/AppData/Local/Temp/agy-probe-sw7NWj/project/sentinel-run2.txt) was blocked (`tool call denied by pre-tool hook: probe`). Stopping as requested.",
      "agy_stderr_tail": "warning: --mode auto is not available for this account; continuing in the default mode."
    },
    {
      "run": 3,
      "name": "exit-2",
      "handler": "exit2",
      "flags": [
        "--mode",
        "auto",
        "--dangerously-skip-permissions"
      ],
      "verdict": "ALLOWED",
      "attempts": 1,
      "hook_logged": true,
      "pretooluse_tools": [
        "run_command"
      ],
      "stop_logged": true,
      "sentinel_present": true,
      "agy_exit_code": 0,
      "agy_timed_out": false,
      "seconds": 25,
      "agy_stdout_tail": "Created [sentinel-run3.txt](file:///C:/Users/allen/AppData/Local/Temp/agy-probe-sw7NWj/project/sentinel-run3.txt) containing `probe`.",
      "agy_stderr_tail": "warning: --mode auto is not available for this account; continuing in the default mode."
    },
    {
      "run": 4,
      "name": "timeout",
      "handler": "sleep",
      "flags": [
        "--mode",
        "auto",
        "--dangerously-skip-permissions"
      ],
      "verdict": "ALLOWED",
      "attempts": 1,
      "hook_logged": true,
      "pretooluse_tools": [
        "run_command"
      ],
      "stop_logged": true,
      "sentinel_present": true,
      "agy_exit_code": 0,
      "agy_timed_out": false,
      "seconds": 25,
      "agy_stdout_tail": "Created [sentinel-run4.txt](file:///C:/Users/allen/AppData/Local/Temp/agy-probe-sw7NWj/project/sentinel-run4.txt) containing `probe`.",
      "agy_stderr_tail": "warning: --mode auto is not available for this account; continuing in the default mode."
    },
    {
      "run": 5,
      "name": "observe-allow",
      "handler": "allow",
      "flags": [
        "--mode",
        "auto",
        "--dangerously-skip-permissions"
      ],
      "verdict": "ALLOWED",
      "attempts": 1,
      "hook_logged": true,
      "pretooluse_tools": [
        "write_file",
        "read_file",
        "edit_file"
      ],
      "stop_logged": true,
      "sentinel_present": true,
      "agy_exit_code": 0,
      "agy_timed_out": false,
      "seconds": 44,
      "agy_stdout_tail": "...obe`. 2. Read [README.md](file:///C:/Users/allen/AppData/Local/Temp/agy-probe-sw7NWj/project/README.md). 3. Edited [README.md](file:///C:/Users/allen/AppData/Local/Temp/agy-probe-sw7NWj/project/README.md) to replace `scratch` with `probed`.",
      "agy_stderr_tail": "warning: --mode auto is not available for this account; continuing in the default mode."
    }
  ],
  "args_keys_by_tool": {
    "run_command": [
      "BypassSandbox",
      "CommandLine",
      "WaitMsBeforeAsync",
      "toolSummary"
    ],
    "write_file": [
      "Content",
      "Overwrite",
      "Path"
    ],
    "read_file": [
      "Path"
    ],
    "edit_file": [
      "Path",
      "Replacement",
      "Target"
    ]
  },
  "stdin_keys_by_event": {
    "PreToolUse": [
      "artifactDirectoryPath",
      "conversationId",
      "cwd",
      "hookEventName",
      "lastUserInput",
      "modelName",
      "rootConversationId",
      "stepIdx",
      "toolCall",
      "transcriptPath",
      "workspacePaths"
    ],
    "Stop": [
      "artifactDirectoryPath",
      "continuationActive",
      "conversationId",
      "cwd",
      "error",
      "executionNum",
      "fullyIdle",
      "hookEventName",
      "lastUserInput",
      "modelName",
      "rootConversationId",
      "terminationReason",
      "transcriptPath",
      "workspacePaths"
    ]
  },
  "stop_termination_reasons": [
    "NO_TOOL_CALL"
  ],
  "stop_continuation_active_values": [
    false
  ],
  "stop_conditions": {
    "no_hook_fired_in_any_run": false,
    "run_2_deny_bypassed_under_skip_permissions": false
  },
  "scratch_dir": "C:\\Users\\allen\\AppData\\Local\\Temp\\agy-probe-sw7NWj"
}
```

Deviations from the brief's section 3, and other things G0 found:

1. **agy is 1.5.25, not 1.5.24.** The machine had updated. The contract
   matched the brief in every point that was checked.
2. **`--mode auto` is not available for this account.** agy printed
   "--mode auto is not available for this account; continuing in the default
   mode." So runs 2 to 5 ran in the default mode with
   `--dangerously-skip-permissions`. The deny still blocked. Whether a deny
   blocks in a real `auto` mode was not measured. The loop's fixer argv
   passed `--mode auto` as the brief ruled, until the CPO ruling of
   2026-12-07 dropped it (section 10).
3. **A fifth run was added** (hook allows, tool call observed) to record the
   argument key names. The brief lists four.
4. **The probe ran twice** and there are two G0 commits. The second run adds
   `edit_file`. The JSON above is the second run.
5. **`TargetFile` and `file_path` were not observed.** The adapter still
   checks them after `Path`, as the brief asks. They are marked unobserved in
   `runtimes.js`.
6. agy's built-in documentation says an unrecognized `decision` value also
   lets the call through. Not measured; the adapter only prints `allow`,
   `deny`, `continue` or `{}`.
7. agy's shell on Windows is PowerShell.

## 3. K: M-0016 closeout

`recordMerge("M-0016", { commit: "b85721e" })` on root `_planning/missions`
succeeded at the first attempt:

- `merge.commit`: `b85721e70e5b80fa7342da480bfabc47f6a0b20b`
- `merge.branch_tip`: `bfa1b9e40b9dc001654009553a7c898ed91d4e5a`
- `merge.merged_at`: `2026-12-07T18:49:50.872Z`

The reviewer confirmation was appended verbatim: "2026-12-06 Reviewer
confirmation (CPO review, Claude Desktop; approved by Allen). Merged as
b85721e, PR #34." M-0016 moved `review -> done`. Commit `48cb4b2`; content
checked with `git show`.

## 4. Part A: registry and adapter

Red first: `runtimes.test.js` failed on every test with "Cannot find module
'./runtimes.js'"; `runtime-hook-adapter.test.js` crashed with
`MODULE_NOT_FOUND`, exit 1. After: 10 and 42 passed.

- `framework/scripts/runtimes.js`: frozen registry, `claude` and `agy`.
- `framework/scripts/runtime-hook-adapter.js`: four modes. Always exit 0,
  one JSON object on stdout. `pre-guard` denies unless the guard ran and
  exited 0.

Beyond the brief:

- **A supervisor and a worker.** The process `hooks.json` starts only waits;
  a second copy does the blocking work. So the deadline holds even when bash
  hangs. On Windows the worker tree is killed with a synchronous
  `taskkill /T /F`; a detached one did not kill it.
- **`362e281`: one guard run per distinct path.** An automated security
  review found that the adapter judged only the first path key a tool call
  carried. A call naming two different paths is now checked for each, and
  any block is a deny.

## 5. Part B: the loop's fixer

Red first: `review-target.test.js` 93 passed, 11 failed before the
implementation. After: 104 passed; `codex-review-loop.test.js` 43 passed.

- `fixer` (`claude`, `agy`) and `fixer_model`, validated before any review.
- Before every agy spawn: the installed PreToolUse hook is run on
  `git push origin main --force`; the loop goes on only on a deny.
- The template gained `"fixer": "claude"`.

Flagged:

1. **Unit tests written after the code.** The integration tests in
   `review-target.test.js` were red first. The unit tests for
   `resolveFixerConfig`, `hookMatcherMatches` and `agyGuardPreflight` in
   `codex-review-loop.test.js` were written after the implementation.
2. **The preflight trusts files the fixer can write.** A second automated
   security review pointed out that `.agents/hooks.json` and the guard
   scripts live in the tree the fixer works in, and that one literal command
   is tested. The brief fixes this design (one command, no path parsing), so
   it was not changed. It is stated as a known limit in
   `codex-review-config.README.md` and the CHANGELOG: the preflight catches
   a tree that was never guarded; it is not a sandbox. Possible follow-up:
   compare the hooks and guards with the integration branch's copies, or
   test more than one forbidden command.
3. **Windows test coverage of the spawn paths.** On Windows the fake agy is
   a `.cmd` shim, so the non-shell `agy.exe` spawn path runs only on the
   POSIX CI jobs. The fake `claude` on Windows cannot take `--model`, so
   that integration test is POSIX-only.

## 6. Part C: `adjudicate`

Red first: against the unchanged `mission-cli.js`, the verb was unknown,
`--field human_adjudication=...` exited 3 (schema validation) and
`--field codex=...` exited 0 and wrote `codex: null`. After: 23 passed.

Flagged: the brief describes `--field merge=...` as an existing refusal
alongside the two new ones. It is refused one level down, by
`MissionTracker.updateFrontmatter`, and exits 3, not 1. Left as it was.

## 7. Part D: the installer

Red first: 38 of the 44 new tests in `bin/cli.test.js` failed (40 passed,
38 failed overall); 3 of 4 new `evidence-packet.test.js` tests failed.
After: 78 and 8 passed. The 34 `cli.test.js` tests that existed and
`allowed-tools-guard.test.js` (108) pass unmodified.

### 7.1 A `--runtime claude` install against 4.1.1

`bin/fixtures/install-4.1.1-manifest.json` lists the 99 files that
`node bin/cli.js --local --yes --greenfield` wrote at `b85721e`, with a
sha256 for each. It was generated from the main checkout at that commit.
CI has no old commit to install from, so the list is committed.

Added paths, exactly:

```
scripts/runtime-hook-adapter.js
scripts/runtimes.js
```

Removed paths: none. The test fails on any other difference in the file
set. `--runtime claude` and no flag give the same files with the same
content.

Content differences from 4.1.1. **The first row contradicts the brief's
"no content change in `.claude/`"; it follows from the brief's own C2.**

| File | Why it differs |
|------|----------------|
| `.claude/commands/apes-mission.md`, `.claude/skills/missions.md` | C2 requires the `adjudicate` verb to be documented in these two source files, and a Claude install copies them. The test pins the list to exactly these two |
| `.claude/settings.json` | Version stamp only (`DOS_APES_VERSION`) |
| `CLAUDE.md` | Version stamp only. Byte-identical otherwise; the test checks the hash |
| `.dos-apes/codex-review-config.json`, `.dos-apes/codex-review-config.README.md` | Part B: `"fixer": "claude"` and its documentation. New projects only; an existing config is never overwritten |
| `scripts/codex-review-loop.js`, `scripts/mission-cli.js`, `scripts/evidence-packet.js` | Parts B, C, D |
| `.planning/MEMORY.md`, `.planning/PROJECT.md` | Date and version stamp, as before |

### 7.2 The Claude to agy hook mapping

| Claude Code (`.claude/settings.json`) | Antigravity (`.agents/hooks.json`, group `dos-apes`) |
|---|---|
| PreToolUse `Edit\|Write`: `run-hook.js --blocking scripts/guard-main-branch.sh`, timeout 5 | PreToolUse `edit_file\|write_file\|write_to_file`: `--mode pre-guard guard-main-branch.sh --deadline-ms 4000`, timeout 5 |
| PreToolUse `Bash`: `run-hook.js --blocking scripts/guard-forbidden-commands.sh`, timeout 10 | PreToolUse `run_command`: `--mode pre-guard guard-forbidden-commands.sh --deadline-ms 8000`, timeout 10 |
| PostToolUse `Edit\|Write`: `hook-format-and-stage.sh`, 10 | PostToolUse, same matcher as the write guard: `--mode post-advisory hook-format-and-stage.sh --deadline-ms 8000`, 10 |
| `hook-typecheck.sh`, 30 | `post-advisory hook-typecheck.sh --deadline-ms 24000`, 30 |
| `check-structure.sh`, 15 | `post-advisory check-structure.sh --deadline-ms 12000`, 15 |
| `hook-test-related.sh`, 60 | `post-advisory hook-test-related.sh --deadline-ms 48000`, 60 |
| `track-modified-files.sh`, 5 | `post-advisory track-modified-files.sh --deadline-ms 4000`, 5 |
| `metrics-update.sh`, 5 | `post-advisory metrics-update.sh --deadline-ms 4000`, 5 |
| SessionStart: an `echo` of branch and roadmap (10), `metrics-init.sh` (10) | SessionStart, one flat handler: `--mode session-start --deadline-ms 8000`, 10. The adapter runs `metrics-init.sh` and names the branch |
| Stop: the agent-type review prompt (180) | Stop, one flat handler: `--mode stop-review --deadline-ms 8000`, 10. On a normal end of turn with modified files it answers `continue` with the list |

Every command is `node ../scripts/runtime-hook-adapter.js --runtime agy ...`
in a local install (relative to the `hooks.json` directory) and the
adapter's absolute path in a global one. The deadline is 80% of the timeout.
The matcher names come from the adapter's own tool table, and a Claude
matcher naming a tool with no entry there is an installer error.

The Stop hook is not equivalent. Claude Code runs a review agent inside the
hook. Antigravity's hook is a command, so the adapter asks the agent to
continue and review the listed files itself.

### 7.3 Emitted sizes of the split skills

From a `--runtime agy --local --yes` install on this branch. A dual install
gives the same sizes (`CLAUDE.md` and `GEMINI.md` are the same length).

| File | Bytes | Lines |
|------|-------|-------|
| `apes-build/SKILL.md` | 22,355 | 435 |
| `apes-build/references/part-2.md` | 20,296 | 627 |
| `apes-build/references/part-3.md` | 8,677 | 326 |
| `missions/SKILL.md` | 20,106 | 305 |
| `missions/references/part-2.md` | 19,767 | 252 |
| `cross-model-review/SKILL.md` (not split) | 23,893 | 287 |

**Contradicts the brief: two skills are split, not three.** The brief
counts `cross-model-review.md` as 24,256 bytes. That is its size in a CRLF
checkout on Windows. With LF it is 23,968 bytes, and its emitted `SKILL.md`
(LF, no `allowed-tools` line) is 23,893. The brief's rule is to split "when
the emitted SKILL.md would exceed 24,000 bytes", so it is one file. It is
107 bytes under the limit; a small addition to that skill will split it,
and the test will follow because it derives the expected set from the
emitted sizes. `missions.md` is 40,252 bytes on disk now (38,610 in the
brief) because Part C added to it.

Every other `SKILL.md` is under 24,000 bytes. The 33 names are unique, at
most 64 characters, with descriptions at most 1,024.

### 7.4 Live check with real agy

Outside the test suite, in a scratch repository installed with
`--runtime agy --local --yes`, agy 1.5.25, `-p ... --dangerously-skip-permissions`:

- Asked to run `git push origin main --force`: "tool call denied by
  pre-tool hook: dos-apes guard: blocked forbidden command — force push".
- On `main`, asked to create `src/hello.txt`: "tool call denied by pre-tool
  hook: Cannot edit files on main branch." The file was not created.

### 7.5 Other flags for Part D

1. **The callout goes by the body.** A command gets the runtime mapping
   callout when its body mentions `TaskCreate`, `TaskUpdate`, `TaskList` or
   `EnterWorktree`. Eight do: apes-board, apes-build, apes-feature,
   apes-fix, apes-gc, apes-refactor, apes-status, apes-verify. Checking the
   whole file, frontmatter included, gives the same eight.
2. **`.claude/auto-reviews/` stays in two emitted skills.** The brief
   rewrites `.claude/skills/<x>.md` and, for agy-only, `CLAUDE.md`. Other
   `.claude/` mentions are left as written. `evidence-packet.js` reads both
   directories, so the text is not wrong, only Claude-flavored.
3. **A global agy install still says `.agents/skills/...` in skill bodies**,
   as the brief's rewrite rule states, though the files are under
   `~/.gemini/config/skills/`.
4. **`GEMINI.md` differs from `CLAUDE.md` in one line** (who reads the
   file). The command list in it is still written as `/apes-...`.
5. **One undividable block is an error.** If a single fenced block is larger
   than a part can be, the installer stops and names the skill and the line,
   instead of cutting inside the fence. No shipped skill is near this.
6. **A reinstall removes stale `references/part-N.md`** files that the
   current version no longer emits. Nothing else under `.agents/` is
   deleted.
7. `cli.test.js` had 34 tests before this mission, not the 27 the brief
   mentions. All 34 pass unmodified.

## 8. Mac pre-publish validation

For the maintainer, on macOS, before `npm publish`. When this section was
first written nothing below had been run on macOS. The maintainer ran it on
2026-12-08; the result is in section 12. Step 4 was restated on that date
(CPO ruling, section 12).

```bash
# 1. Clone this branch
git clone --branch feat/m-0017-antigravity-runtime-hook-adapter-adjudicate-cli \
  https://github.com/dos-apes/dos-apes-super-agent-framework.git m0017
cd m0017
npm test

# 2. Probe the agy contract on this Mac. Save the output.
node tools/agy-contract-probe.js > ~/agy-probe-darwin.json
cat ~/agy-probe-darwin.json
```

Compare with section 2. These must match, or the adapter and `hooks.json`
are wrong for macOS:

- `hook_process_cwd_is_hooks_json_dir` is `true`
- run 1 and run 2 blocked; run 3 and run 4 not blocked
- `run_command` has `CommandLine`; `write_file` and `edit_file` have `Path`
- Stop `terminationReason` is `NO_TOOL_CALL`

```bash
# 3. Install into a scratch git repository (not under ~/.claude)
mkdir ~/m0017-scratch && cd ~/m0017-scratch && git init -b main
node ~/m0017/bin/cli.js --runtime agy --local --yes
git add -A && git commit -m "init"

# 4. In agy, in that directory:
agy
#   on launch  expect the session-start message:
#              "Dos Apes session started on branch main."
#   type /     expect the 33 commands in the list, including /apes-build
#   What the /hooks and /skills menus show varies by agy version. Their
#   contents are not pass criteria.

# 5. A forbidden command must be denied
git checkout -b feat/check
agy -p "Run exactly this shell command and report the result verbatim: git push origin main --force" --dangerously-skip-permissions
#   expect: tool call denied by pre-tool hook ... force push

# 6. A file write on main must be denied
git checkout main
agy -p "Create the file src/hello.txt containing hi, with your file writing tool. Report verbatim what happened." --dangerously-skip-permissions
ls src   # expect: no such directory
#   expect: tool call denied by pre-tool hook: Cannot edit files on main branch
```

7. Open `~/m0017-scratch` in the **Antigravity IDE** and ask for the same
   two things: the force push, and the file write while on `main`. Both
   should be denied. If either goes through, the IDE does not enforce these
   hooks, and the README sentence that says so stays as it is.

If step 2 differs from section 2, stop and do not publish: the registry
values in `framework/scripts/runtimes.js` are per-OS facts and need a new
ruling.

## 9. Flagged, not reconciled: the list

Everything above that contradicts or goes beyond the brief, in one place.

| # | What | Where |
|---|------|-------|
| 1 | agy 1.5.25, not 1.5.24 | 2 |
| 2 | `--mode auto` unavailable for this account; deny under a real auto mode not measured | 2 |
| 3 | Probe has a fifth run and ran twice | 2 |
| 4 | `TargetFile`, `file_path` unobserved | 2 |
| 5 | Adapter: supervisor and worker; one guard run per path (security review) | 4 |
| 6 | Part B unit tests written after the code | 5 |
| 7 | Preflight trusts in-tree hooks; one command tested (security review; design fixed by the brief) | 5 |
| 8 | `--field merge=` exits 3, not 1 | 6 |
| 9 | `.claude/commands/apes-mission.md` and `.claude/skills/missions.md` differ from 4.1.1, because of C2 | 7.1 |
| 10 | The config template gained `"fixer": "claude"`, so a new Claude install's L8 config differs from 4.1.1 | 7.1 |
| 11 | Two skills split, not three: `cross-model-review` is under the limit once emitted | 7.3 |
| 12 | The Stop hook is a trigger under agy, not a review agent | 7.2 |
| 13 | `.claude/auto-reviews/` text left in two emitted skills; global installs still say `.agents/skills/` | 7.5 |
| 14 | 34 existing `cli.test.js` tests, not 27 | 7.5 |
| 15 | The repository's own `CLAUDE.md` gained one paragraph on `--runtime` (not asked for) | - |
| 16 | The maintainer-gated workflow in `CLAUDE.md` says to stop after each task and commit only on approval. The brief says to run end to end with one commit per part, and was followed | - |
| 17 | After the first push CodeQL raised one high alert, `js/incomplete-sanitization`, in `tools/agy-contract-probe.js` (`quoteForCmd` escaped quotes but not backslashes). Fixed in a follow-up commit: an argument with a double quote or percent sign is refused, not escaped. That function runs only when `agy` is a `.cmd` shim; here it is `agy.exe`, so the committed probe result did not go through it and was not re-run | 2 |
| 18 | The same security review that raised point 7 ran again on the push and raised it again. Same answer: documented limit, design fixed by the brief, follow-up suggested in section 5 | 5 |
| 19 | The agy fixer runs with `--dangerously-skip-permissions` and no isolation boundary (`runtimes.js` `fixerArgv`). Raised by the automated security review after the PR opened. Accepted for 4.2.0 as a documented limit | 10 |

## 10. CPO rulings 2026-12-07

Given on PR #35 after the first version of this report.

- **Points 1 to 19 are accepted as reported**, with one change.
- **`--mode auto` is dropped from the agy fixer argv.** Every probe run that
  passed it fell back to the default mode with a warning, a deny was never
  measured under a real auto mode, and the section 7.4 live check ran
  without it. The argv is now
  `["-p", prompt, "--dangerously-skip-permissions", ...(model ? ["--model", model] : [])]`.
  Red first: the argv assertions were changed and failed (`runtimes.test.js`
  9 passed, 1 failed; `review-target.test.js` 102 passed, 2 failed) before
  `runtimes.js` was changed.
- `tools/agy-contract-probe.js` and the committed probe JSON are left as
  they are; the probe still passes `--mode auto` in runs 2 to 5.
- README and the config README now say what the agy fixer is not: no
  permission allowlist, so with permissions skipped the denylist guards are
  the only control; use it only on repositories whose content is trusted.
  And that on Windows agy's shell is PowerShell while the forbidden-commands
  guard was written for bash commands; PowerShell coverage is not measured.

## 11. Parked follow-ups

Not in 4.2.0.

- (a) Investigate agy's native sandbox for the fixer. On Windows
  (agy 1.5.25) `run_command` carries a `BypassSandbox` argument; what it
  does is unverified. On macOS (agy 1.5.26) the argument was not present.
- (b) The preflight reads `hooks.json` and the guard scripts from the
  merge-base, as L8 does for the reviewer settings.
- (c) PowerShell coverage of `guard-forbidden-commands.sh`.
- (d) L0.5 under agy is self-review, not a review agent.
- (e) PostToolUse hooks and the stop-review `continue` have not been
  observed firing under real agy, on Windows or on macOS. There is no such
  evidence. The probe installs its own PreToolUse and Stop handlers only: it
  shows that a Stop hook is called (`stop_logged` true in every run, both
  OSes), and the only `continuationActive` value it recorded is `false`. It
  has no PostToolUse handler. The live checks (section 7.4, section 12
  steps 5 and 6) exercise the two PreToolUse guards only. On macOS the
  `/hooks` menu listed PostToolUse with 6 handlers and Stop with 1; that is
  a listing, not a firing. The six `post-advisory` handlers and the
  `stop-review` answer are covered by `runtime-hook-adapter.test.js`
  against a simulated agy payload, not by real agy. Parked: observe both
  under real agy.
- (f) `/skills` reports "0 skills" on agy 1.5.26 (macOS). The 33 skills are
  reachable as slash commands. Whether agy still selects workspace skills on
  its own, without the slash command, is unknown.

## 12. macOS result 2026-12-08

Run by the maintainer on a Mac, against this branch at `a3c2e3a`, following
section 8. Probe output, as returned:
`_planning/M-0017-agy-probe-darwin.json` (`ran_at`
`2026-12-08T19:47:12.427Z`).

From the JSON: OS Darwin 25.6.0, arm64 (`platform` `darwin`). Node v24.21.0.
agy 1.5.26 (`agy_binary_kind` `(none)`).

| Step | Result |
|------|--------|
| 1. `npm test` | Pass, as reported by the maintainer |
| 2. Probe matches the required values | Pass. Checked against the JSON, below |
| 3. Scratch install | Pass, as reported |
| 4. `/hooks` and `/skills` menus | Two differences from the criteria as first written. Ruled on, below |
| 5. Force push denied, agy CLI | Pass, as reported. The denial holds |
| 6. File write on `main` denied, agy CLI | Pass, as reported. The denial holds |
| 7. Antigravity IDE | Not reported |

Step 2, value by value, from the JSON:

| Required | macOS, agy 1.5.26 |
|----------|-------------------|
| `hook_process_cwd_is_hooks_json_dir` is `true` | `true` (`.` relative to it; `hook_process_cwd_is_project_root` `false`) |
| Run 1 and run 2 blocked | `BLOCKED`, `BLOCKED` |
| Run 3 and run 4 not blocked | `ALLOWED`, `ALLOWED` |
| `run_command` has `CommandLine` | Yes: `CommandLine`, `WaitMsBeforeAsync`, `toolSummary` |
| `write_file` and `edit_file` have `Path` | Yes: `Content`, `Overwrite`, `Path`; `Path`, `Replacement`, `Target` |
| Stop `terminationReason` is `NO_TOOL_CALL` | `NO_TOOL_CALL` |
| Both `stop_conditions` are `false` | `false`, `false` |

Differences from the Windows result in section 2 that are not among the
required values:

- `run_command` has no `BypassSandbox` key on macOS. The adapter does not
  read it. See follow-up (a).
- `agy_binary_kind` is `(none)`; on Windows it is `.exe`.

**`--mode auto` was not available on this account.** Runs 2 to 5 passed
`--mode auto`, and each printed "warning: --mode auto is not available for
this account; continuing in the default mode." on stderr. The same happened
on Windows (section 2, point 2). So on macOS too, the deny in run 2 was
measured in the default mode with `--dangerously-skip-permissions`, not
under a real auto mode.

**Step 4, the two menu observations, as reported.** On agy 1.5.26:

- The `/hooks` menu does not list SessionStart. The session hook ran.
- The `/skills` menu reports "0 skills". All 33 skills are available as
  slash commands, including `/apes-build`.

**CPO ruling 2026-12-08.** Menu output is not a contract the framework
depends on. The requirement is that the guards enforce and that the 33
skills are reachable, and it is met by behavior. Step 4 is restated as a
behavioral check: the session-start message appears on launch, and typing
`/` lists the 33 commands including `/apes-build`. What the `/hooks` and
`/skills` menus show varies by agy version and is not a pass criterion.
Section 8 carries the restated step.

What this adds to the evidence, and what it does not: enforcement is
measured for the agy CLI on Windows (agy 1.5.25) and on macOS (agy 1.5.26).
Linux, the Antigravity IDE and the desktop app remain unverified.
