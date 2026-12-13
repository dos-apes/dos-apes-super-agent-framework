---
name: testing
description: Testing patterns, TDD, coverage enforcement, E2E with Playwright, visual regression, accessibility testing. Load when writing tests, configuring test runners, or verifying quality.
allowed-tools: Read, Grep, Glob, Bash(bash scripts/check-:*), Bash(node scripts/verify-run.js:*), Bash(node scripts/log-verification.js:*), Bash(npx playwright:*)
---

# Testing Skill

## Verification Pyramid

The Dos Apes framework uses a 9-level verification pyramid:

```
L0:   Build                    ← npm run build
L0.5: Auto Code Review         ← Stop hook (runs automatically)
L1:   Static Analysis          ← typecheck + lint
L1.5: Documentation Drift      ← scripts/check-doc-drift.sh
L2:   Unit Tests               ← npm test
L2.5: Coverage Gate            ← scripts/check-coverage.sh
L3:   Integration Tests        ← npm run test:integration
L4:   UI Integration           ← Component routed and navigable?
L5:   Security Scan            ← npm audit + gitleaks
L6:   E2E / Browser            ← agent-browser + Playwright
L7:   Visual Regression        ← Playwright screenshot diff
L8:   Adversarial Review       ← Cross-model review via Codex CLI (opt-in, fails open)
```

Each level with a command is run as `node scripts/verify-run.js <check>` (see "Running a Check" below); the commands on the right are what the default checks run.

Levels 0-5 are mandatory. Levels 6-7 activate when Playwright is configured. L8 is opt-in — see [`cross-model-review.md`](./cross-model-review.md).

### Enforcement tiers

The pyramid groups into four tiers by *how* a level is enforced. The tier matters when deciding whether a failure should block, warn, or be silently skipped.

| Tier            | Levels                       | Enforcement mechanism                                         | Failure behavior                                                                  |
|-----------------|------------------------------|---------------------------------------------------------------|-----------------------------------------------------------------------------------|
| Deterministic   | L0, L1, L1.5, L2, L2.5, L5    | Build/typecheck/test runners + scripted gates. Same input → same output. | Blocks. A failing deterministic level is a hard stop; fix it before continuing.  |
| Automated       | L0.5                          | Claude-driven Stop hook. Heuristic but invoked automatically. | Blocks per the hook contract; can be overridden by the user mid-session.          |
| Comprehensive   | L3, L4, L6, L7                | Broader scope: integration, UI, browser, visual.              | Blocks if configured for the project; warns + skips when prerequisites are absent.|
| External        | L8                            | Requires an external CLI (Codex). Opt-in, capability-gated.   | **Fails open** — never blocks the pyramid. Findings surface to the user.          |

L8 is the only level in its tier today. The "fails open" guarantee is part of the contract: any pyramid run that completes L0–L7 successfully must complete with a green overall verdict regardless of L8's state, including the case where Codex is offline, unauthenticated, or disabled in `.dos-apes/codex-review-config.json`.

## Running a Check: the Verification Runner

Every check that has a command is run through the runner, by name:

```bash
node scripts/verify-run.js --list
node scripts/verify-run.js build
node scripts/verify-run.js test
```

The runner writes the verification entry itself. The agent supplies a check
name and nothing else: no command, no outcome.

### `.dos-apes/verification.json`

The project's checks. Each name maps to a pyramid level and a command:

```json
{
  "checks": {
    "build":     { "level": "L0",   "command": "npm run build" },
    "typecheck": { "level": "L1",   "command": "npm run typecheck" },
    "lint":      { "level": "L1",   "command": "npm run lint" },
    "doc-drift": { "level": "L1.5", "command": "bash scripts/check-doc-drift.sh" },
    "test":      { "level": "L2",   "command": "npm test" },
    "coverage":  { "level": "L2.5", "command": "bash scripts/check-coverage.sh" },
    "integration": { "level": "L3", "command": "npm run test:integration" },
    "audit":     { "level": "L5",   "command": "npm audit --audit-level=high" },
    "secrets":   { "level": "L5",   "command": "bash scripts/check-secrets.sh" },
    "e2e":       { "level": "L6",   "command": "npx playwright test" },
    "visual":    { "level": "L7",   "command": "npx playwright test --project=visual-regression" }
  }
}
```

That is the default the installer writes when the file is absent (with the
project's package manager in the commands). The installer never overwrites
it. A project changes a command, or adds a check, by editing this file: a
reviewed diff. A check name is lowercase letters, digits, `.`, `_` and `-`.

The runner accepts only a name defined in that file. It does not take a
command on its own command line. `node scripts/verify-run.js *` is on Claude
Code's permission allowlist, and under Antigravity the PreToolUse guard sees
only the outer command, so a runner that ran whatever followed its name would
be a way around both.

### A declared retry

A check may set `"retries"` to `0`, `1` or `2` (default `0`; any other value is refused). No default check sets it.

```json
"e2e-ios": { "level": "L6", "command": "maestro test flows/", "retries": 1 }
```

After a failed run the runner runs the check again, up to that many more times, and stops at the first pass. Every attempt is a full run: its own output file, its own entry, with `attempt` and `attempts_allowed` on the entry. A pass on a later attempt is a verified pass. The failed attempts stay in the log, and the evidence packet shows the level as "passed on attempt 2 of 2", never as a bare pass.

Use it for an environment that can fail to start: a simulator or emulator that did not boot, a device that did not attach. Do not use it for a test that sometimes fails. That is a flaky test; a retry hides it from nobody (the failed attempt is in the packet) and fixes nothing. Fix the test or quarantine it by name. Do not add `retries` to make a failing check pass, and do not re-run a failed check by hand until it passes either: each run is in the log.

### What a run does

1. Resolves the active mission from `.planning/active-mission`: the checkout
   it is run in first (a mission worktree has its own), then the main
   checkout's.
2. Runs the check's command from the root of that checkout, streaming the
   output to the console and to a new file
   `.planning/missions/<state>/M-NNNN/verification/<level>-<check>-<UTC stamp>.log`.
   A file is never overwritten: every attempt keeps its own output.
3. Appends one entry to the mission's `verification.jsonl`.
4. Exits with the command's exit code.

`outcome` is `pass` when the command exits 0 and `fail` otherwise. No
argument sets it. A failed attempt stays in the log; fix the cause and run
the check again.

With no active mission (or one whose file cannot be found) the runner still
runs the command and exits with its code. It warns on stderr and writes no
entry and no output file.

### Skipping a level

A level that does not apply is recorded by hand, with the reason:

```bash
node scripts/log-verification.js L6 skip "No UI in this mission"
```

That is what `log-verification.js` is for. Do not call it with `pass` or
`fail` for build, lint, typecheck, test, audit or any other check that has a
command: such an entry is the caller's claim, the evidence packet marks it
unverified, and the strict packet check refuses it.

### Mobile: simulator and emulator runs

There is no dedicated mobile level yet. Until there is, record a run on an
iOS simulator or an Android emulator at **L4**, and name the surface in
`details.surface` (for example `ios-simulator`, `android-emulator`), so the
entry says where the app was exercised. Define the run as an L4 check in
`.dos-apes/verification.json` and run it through the runner where it has a
command.

For an Expo or React Native project the end-to-end check is whatever
`.dos-apes/verification.json` defines for it; a Maestro run is typical.
Nothing in the framework requires Playwright. The Playwright sections below
apply to web projects.

## Verification Logs

Every verification run is appended as one line to a JSON-Lines log under the active mission's directory. This log is the source of truth for "did this mission pass" and is consumed by the evidence-packet generator and the status dashboard.

### File location

```
.planning/missions/<state>/M-NNNN/verification.jsonl
.planning/missions/<state>/M-NNNN/verification/<level>-<check>-<UTC stamp>.log
```

The per-mission directory (`M-NNNN/`) lives alongside the mission's markdown file (`M-NNNN-<slug>.md`) inside the current state folder. When a mission transitions states, both move together.

### Record schema

One JSON object per line. An entry written by the runner:

```json
{
  "timestamp": "2026-12-10T19:02:28Z",
  "level": "L2",
  "level_name": "Unit Tests",
  "outcome": "pass",
  "duration_ms": 12340,
  "details": {},
  "summary": "test: npm test exited 0",
  "source": "runner",
  "check": "test",
  "command": "npm test",
  "exit_code": 0,
  "started_at": "2026-12-10T19:02:15.660Z",
  "ended_at": "2026-12-10T19:02:28.000Z",
  "output_path": "verification/L2-test-20261210T190215660Z.log",
  "output_sha256": "9f2c..."
}
```

| Field | Type | Notes |
|---|---|---|
| `timestamp` | string | ISO 8601 UTC, second precision |
| `level` | string | Pyramid level ID: `L0`, `L0.5`, `L1`, `L1.5`, `L2`, `L2.5`, `L3`, `L4`, `L5`, `L6`, `L7`, `L8` |
| `level_name` | string | Human-readable name; canonical mapping in `lib/review-target.js` |
| `outcome` | string | `pass` \| `fail` \| `skip` |
| `duration_ms` | number \| null | Wall-clock duration; `null` if not measured |
| `details` | object | Level-specific freeform JSON (coverage percentages, tool name, etc.) |
| `summary` | string | One-line human-readable result; for a skip, the reason |
| `source` | string | `runner` \| `script` \| `manual`. Absent on entries written before 4.3.0, which are read as `legacy` |
| `check` | string | Runner only: the check name |
| `command` | string | Runner only: the command that was run |
| `exit_code` | number | Runner only |
| `started_at`, `ended_at` | string | Runner only: ISO 8601 UTC, millisecond precision |
| `output_path` | string | Runner only: the output file, relative to the mission directory |
| `output_sha256` | string | Runner only: sha256 of the output file's bytes |

### Entry sources

| Source | Written by | In the evidence packet |
|---|---|---|
| `runner` | `scripts/verify-run.js` | verified when the output file exists and its sha256 matches |
| `script` | `codex-review.js`, for the L8 review it ran | verified only when the review file at the mission's `codex.last_review_path` is present and agrees with the entry (mission, verdict, outcome, findings count, head). A `script` label on any other entry verifies nothing |
| `manual` | `scripts/log-verification.js`, which includes a check script (`check-coverage.sh`, `check-secrets.sh`, `check-doc-drift.sh`) run outside the runner | unverified |
| `legacy` | anything written before 4.3.0 (no `source` field) | unverified |

A check script run through the runner produces one entry, not two. The runner
sets `DOS_APES_VERIFY_HANDOFF` for the command; `log-verification.js` then
hands the script's record to the runner instead of writing it to the log, and
the runner puts the script's summary and details into its own entry
(`details.reported_outcome` keeps what the script said). The outcome is still
the exit code. A script that reports `fail` and exits 0 gives a `pass` the
packet marks unverified.

### The strict packet check

`node scripts/evidence-packet.js generate <M-NNNN>` marks every entry
verified or unverified, in `summary.md` and in `verification-status.json`.
Only the runner verifies: a level's outcome is set by its latest verified
entry or skip with a reason, and an unverified entry is listed but never
sets or overrides it. With `--strict` it exits non-zero, naming each one, if
a `pass` entry is unverified, or if a level's latest verified result is
`fail`. A `skip` with a reason is allowed. `/apes-build` generates the
packet with `--strict` before a mission moves to review; a strict failure
leaves the mission in `doing/`.

An earlier entry is superseded, and no longer counts, only when a later
verified entry or skip with a reason covers the same ground:

- any entry: a later skip with a reason at its level;
- an entry that names a check: a later verified run of the same check;
- an entry that names no check (hand-written or pre-4.3.0) speaks for its
  whole level: later verified runs of **every** check `verification.json`
  defines at that level.

So a mission whose log holds hand-written or pre-4.3.0 `pass` entries is
brought up to date by running all of that level's checks again through the
runner (both `lint` and `typecheck` for L1). Nothing is removed from the log.

**The limit.** Write tools are denied on `verification.jsonl` and on files
under a mission's `verification/` directory, under Claude Code and under
Antigravity (`scripts/guard-evidence-files.sh`, which resolves the path
first, so `..`, doubled slashes, trailing dots and symlinked parents do not
get around it). That stops a hand-edit through the file tools. It does not stop
a shell redirect, and the check is not tamper-proof: someone with a shell can
write an entry and a matching file. The independent controls are L8 and a
clean-clone re-run of the checks.

### Graceful degradation contract

The verification log is **best-effort** for the check scripts. If any of these conditions hold, `log-verification.js` prints a single warning to stderr and exits zero:

- `.planning/active-mission` does not exist or is unreadable.
- The active-mission file contains an invalid mission ID.
- The mission file cannot be located in any state directory.
- The log file cannot be written (permissions, disk full, etc.).

A check script therefore never fails because of logging. Argument-validation errors (unknown level, invalid outcome, malformed JSON) exit with code 2.

## Unit Testing Patterns

### Test File Co-location

Place tests next to the code they test:

```
src/
├── components/
│   ├── UserCard.tsx
│   └── UserCard.test.tsx
├── services/
│   ├── auth.ts
│   └── auth.test.ts
└── hooks/
    ├── useAuth.ts
    └── useAuth.test.ts
```

### Test Structure (AAA Pattern)

```typescript
describe("UserCard", () => {
  it("renders user name and email", () => {
    // Arrange
    const user = { name: "Alice", email: "alice@test.com" };

    // Act
    render(<UserCard user={user} />);

    // Assert
    expect(screen.getByText("Alice")).toBeInTheDocument();
    expect(screen.getByText("alice@test.com")).toBeInTheDocument();
  });
});
```

### What to Test

- **Components:** Rendering, user interactions, conditional display, error states
- **Hooks:** State changes, side effects, return values
- **Services:** API calls (mocked), data transformations, error handling
- **Utilities:** Pure functions, edge cases, boundary values

### What NOT to Test

- Implementation details (internal state, private methods)
- Third-party library behavior
- Styling / CSS classes
- Exact snapshot matching (fragile)

## Coverage Enforcement

### Configuration

Coverage threshold defaults to 80%. Override by passing the threshold as
the first argument (the `COVERAGE_THRESHOLD` env var remains the fallback
for hook contexts):

```bash
bash scripts/check-coverage.sh 90
```

### Coverage Metrics

The coverage gate checks three metrics:
- **Lines** — percentage of code lines executed
- **Branches** — percentage of if/else/switch paths taken
- **Functions** — percentage of functions called

All three must meet the threshold.

### Improving Coverage

When coverage drops below threshold:
1. Run `npx jest --coverage` to see the detailed report
2. Open `coverage/lcov-report/index.html` for visual breakdown
3. Focus on uncovered branches first (most common gap)
4. Write tests for error paths and edge cases

## Acceptance Criteria Verification

This closes the loop from product intent to verified implementation. Every acceptance criterion from the product agent must have a corresponding passing test.

### Reading Acceptance Criteria

The tester reads the task's acceptance criteria (GIVEN/WHEN/THEN format from `.planning/BACKLOG.md`). Each criterion becomes **at least one** test case. The criterion wording drives the test name.

### Test-to-Criteria Mapping

Every test file should include a comment block mapping tests to acceptance criteria:

```typescript
// Acceptance Criteria Coverage:
// AC-1: "GIVEN a logged-in user WHEN they click 'New Task' THEN a modal appears"
//   → test: "shows new task modal on button click"
// AC-2: "GIVEN an empty task name WHEN user submits THEN validation error shows"
//   → test: "displays validation error for empty task name"
```

This makes traceability explicit — reviewers and future agents can verify coverage at a glance.

### Criteria Coverage Report

After running tests, produce a criteria coverage report:

```
═══ ACCEPTANCE CRITERIA VERIFICATION ═══
Task: [task name]
Criteria: 5 defined, 5 covered, 0 uncovered

✅ AC-1: Modal appears on click       → shows-modal.test.ts:12
✅ AC-2: Validation error              → validation.test.ts:24
✅ AC-3: Task saves to DB              → api.test.ts:45
✅ AC-4: Success toast                 → shows-modal.test.ts:38
✅ AC-5: List refreshes                → task-list.test.ts:67
═════════════════════════════════════════
```

### Blocking Rule

A task **cannot** transition to VERIFIED if any acceptance criterion lacks a corresponding passing test. This is enforced by the tester agent — not a hook — because mapping criteria to tests requires judgment. See `scripts/check-task-gates.sh` for how state transitions are gated.

### Edge Case & Error Testing

For every happy-path criterion, verify at least one error/edge case:

- **Invalid input** — What happens with empty strings, null, wrong types?
- **Network failure** — What happens when an API call fails or times out?
- **Empty/null data** — What renders when the list is empty or data is missing?
- **Boundary values** — What happens at limits (max length, zero, negative)?

Name error tests with the criterion they guard: `"AC-1: shows error when modal fails to load"`.

## Integration Testing

### API Integration Tests

```typescript
describe("POST /api/users", () => {
  it("creates a user and returns 201", async () => {
    const response = await request(app)
      .post("/api/users")
      .send({ name: "Alice", email: "alice@test.com" });

    expect(response.status).toBe(201);
    expect(response.body.user.name).toBe("Alice");
  });

  it("returns 400 for invalid email", async () => {
    const response = await request(app)
      .post("/api/users")
      .send({ name: "Alice", email: "invalid" });

    expect(response.status).toBe(400);
  });
});
```

### Database Integration Tests

Use test databases or transactions that rollback:

```typescript
beforeEach(async () => {
  await db.migrate.latest();
  await db.seed.run();
});

afterEach(async () => {
  await db.migrate.rollback();
});
```

## E2E Testing with Playwright

### Setup

Playwright is configured as an MCP server in settings.json. For test suites:

```bash
npx playwright install
```

### Test Generation from User Stories

Given a user story with acceptance criteria, generate Playwright tests:

```typescript
// tests/e2e/user-registration.spec.ts
import { test, expect } from "@playwright/test";

test("user can register with email and password", async ({ page }) => {
  await page.goto("/register");
  await page.fill('[data-testid="email"]', "alice@test.com");
  await page.fill('[data-testid="password"]', "SecurePass123!");
  await page.click('[data-testid="submit"]');

  await expect(page).toHaveURL("/dashboard");
  await expect(page.getByText("Welcome")).toBeVisible();
});
```

### E2E Selector Conventions

Use `data-testid` attributes for E2E selectors:

```tsx
<input data-testid="email" type="email" />
<button data-testid="submit">Register</button>
```

Naming: `data-testid="[component]-[element]"` (e.g., `login-form-email`, `nav-logout-button`).

### Running E2E Tests

```bash
npx playwright test                          # All tests
npx playwright test --project=chromium       # Single browser
npx playwright test user-registration        # Specific test
npx playwright test --ui                     # Interactive UI mode
```

## Visual Regression Testing

### Workflow

1. **Create baselines** — First run captures reference screenshots
2. **Compare on changes** — Subsequent runs diff against baselines
3. **Review diffs** — Pixel differences above threshold are flagged
4. **Update baselines** — Accept new screenshots when UI intentionally changes

### Configuration

```typescript
// playwright.config.ts (visual regression project)
{
  name: "visual-regression",
  use: {
    viewport: { width: 1280, height: 720 },
  },
  snapshotDir: "tests/visual-baselines",
}
```

### Writing Visual Tests

```typescript
test("homepage matches baseline", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveScreenshot("homepage.png", {
    maxDiffPixelRatio: 0.001,
  });
});
```

### Updating Baselines

```bash
npx playwright test --update-snapshots
```

## Accessibility Testing

### Automated Checks

Use Playwright accessibility snapshots for WCAG compliance:

```typescript
test("login page is accessible", async ({ page }) => {
  await page.goto("/login");

  // Check accessibility tree
  const snapshot = await page.accessibility.snapshot();
  expect(snapshot).toBeTruthy();

  // Verify form labels
  const emailInput = page.getByLabel("Email");
  await expect(emailInput).toBeVisible();
});
```

### WCAG 2.1 AA Checklist

- All images have alt text
- Form inputs have associated labels
- Color contrast >= 4.5:1 for normal text
- Keyboard navigation works for all interactive elements
- Focus indicators are visible
- Headings follow logical hierarchy (h1 > h2 > h3)
- ARIA attributes used correctly

### Running Accessibility Audit

```bash
/apes-test-a11y              # Full accessibility audit
npx playwright test --project=accessibility
```

## Anti-Patterns

### Flaky Tests

```typescript
// BAD: Depends on timing
await page.waitForTimeout(2000);
expect(element).toBeVisible();

// GOOD: Wait for condition
await expect(element).toBeVisible({ timeout: 5000 });
```

### Over-Mocking

```typescript
// BAD: Mocking everything, testing nothing
jest.mock("./database");
jest.mock("./auth");
jest.mock("./validation");
// What are you even testing?

// GOOD: Mock only external boundaries
jest.mock("./external-api-client");
```

### Test Coupling

```typescript
// BAD: Tests depend on execution order
let userId: string;
test("creates user", () => { userId = createUser(); });
test("fetches user", () => { fetchUser(userId); }); // Fails if run alone

// GOOD: Each test is independent
test("fetches user", () => {
  const userId = createUser(); // Setup in each test
  const user = fetchUser(userId);
  expect(user).toBeDefined();
});
```
