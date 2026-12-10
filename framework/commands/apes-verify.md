---
description: Run the full verification stack
allowed-tools: Read, Grep, TaskUpdate, Bash(node scripts/verify-run.js:*), Bash(node scripts/codex-review.js:*), Bash(node scripts/log-verification.js:*)
---

# Verify

**Run the complete verification stack to ensure everything works.**

## Usage

```bash
/apes-verify              # Full verification
/apes-verify --quick      # Build + types only
/apes-verify --browser    # Include browser/E2E levels
```

---

## VERIFICATION STACK

```
┌─────────────────────────────────────────────────────────────┐
│                    VERIFICATION PYRAMID                      │
├─────────────────────────────────────────────────────────────┤
│                                                              │
│     Level 8: Adversarial Review    ← Codex CLI (opt-in)      │
│     ─────────────────────────────                           │
│     Level 7: Visual Regression     ← Screenshot diff         │
│     ─────────────────────────────                           │
│     Level 6: E2E / Browser         ← Playwright + agent     │
│     ─────────────────────────────                           │
│     Level 5: Security Scan         ← npm audit + gitleaks   │
│     ─────────────────────────────                           │
│     Level 4: UI Integration        ← Components used?        │
│     ─────────────────────────────                           │
│     Level 3: Integration Tests     ← E2E/API tests           │
│     ─────────────────────────────                           │
│     Level 2.5: Coverage Gate       ← scripts/check-coverage  │
│     ─────────────────────────────                           │
│     Level 2: Unit Tests            ← Function tests          │
│     ─────────────────────────────                           │
│     Level 1: Static Analysis       ← Types + Lint            │
│     ─────────────────────────────                           │
│     Level 0.5: Auto Code Review    ← Stop hook (automatic)   │
│     ─────────────────────────────                           │
│     Level 0: Build                 ← Compiles?               │
│                                                              │
└─────────────────────────────────────────────────────────────┘

Levels 0-5 must pass before work is considered complete.
Levels 6-7 run when Playwright/agent-browser are configured.
Level 0.5 runs automatically via Stop hook — not invoked here.
Level 8 runs when Codex CLI is installed AND L8 is enabled in
.dos-apes/codex-review-config.json. It fails open: a Codex
problem (offline, unauthenticated, disabled) never fails the
pyramid. Findings are reported as a single-shot review only —
the fix loop lives in /apes-codex-review --loop and /apes-build.
```

---

## HOW A CHECK IS RUN

Every check with a command runs through the verification runner:

```bash
node scripts/verify-run.js --list
```

`node scripts/verify-run.js <check>` takes one argument, the name of a check
defined in `.dos-apes/verification.json` (name → level and command). It runs
that command, streams the output to the console and to a new file under the
active mission's `verification/` directory, and appends the entry to the
mission's `verification.jsonl` itself. The outcome in that entry comes from
the command's exit code. The runner exits with the same code.

Rules:

- Never run a level's command directly (`npm run build`, `npm test`, ...) to
  claim a level, and never call `scripts/log-verification.js` with `pass` or
  `fail` for it. An entry the runner did not write is marked unverified in the
  evidence packet, and `evidence-packet.js generate --strict` refuses it.
- The runner does not take a command on its command line. To change what a
  check runs, or to add one, edit `.dos-apes/verification.json` (a reviewed
  diff) and run the check by name.
- A check that fails stays in the log. Fix the cause and run the check again;
  the new attempt is a new entry with its own output file.
- A level that does not apply is recorded as a skip, with the reason:
  `node scripts/log-verification.js <level> skip "<reason>"`.
- Do not edit `verification.jsonl` or anything under a mission's
  `verification/` directory. The file tools are denied there.

With no active mission the runner still runs the check and exits with its
code; it writes no entry and says so on stderr.

---

## STEP 1: RUN VERIFICATION

```bash
echo ""
echo "═══════════════════════════════════════════════════════════════"
echo "🔍 DOS APES VERIFICATION STACK"
echo "═══════════════════════════════════════════════════════════════"
echo ""

# Track failures
FAILED=0

# Level 0: Build
echo "Level 0: Build"
echo "─────────────────────────────"
if node scripts/verify-run.js build; then
  echo "✅ Build passed"
else
  echo "❌ Build FAILED"
  FAILED=1
fi
echo ""

# Level 1: Static Analysis
echo "Level 1: Static Analysis"
echo "─────────────────────────────"

echo "  Types..."
if node scripts/verify-run.js typecheck; then
  echo "  ✅ Types passed"
else
  echo "  ❌ Types FAILED"
  FAILED=1
fi

echo "  Lint..."
if node scripts/verify-run.js lint; then
  echo "  ✅ Lint passed"
else
  echo "  ❌ Lint FAILED"
  FAILED=1
fi
echo ""

# Level 2: Unit Tests
echo "Level 2: Unit Tests"
echo "─────────────────────────────"
if node scripts/verify-run.js test; then
  echo "✅ Unit tests passed"
else
  echo "❌ Unit tests FAILED"
  FAILED=1
fi
echo ""

# Level 2.5: Coverage Gate
echo "Level 2.5: Coverage Gate"
echo "─────────────────────────────"
if node scripts/verify-run.js coverage; then
  echo "✅ Coverage meets threshold"
else
  echo "⚠️ Coverage below threshold, or no coverage check defined"
fi
echo ""

# Level 3: Integration Tests
echo "Level 3: Integration Tests"
echo "─────────────────────────────"
if node scripts/verify-run.js integration; then
  echo "✅ Integration tests passed"
else
  echo "⚠️  No integration tests found or failed"
fi
echo ""

# Level 4: UI Integration Check
echo "Level 4: UI Integration"
echo "─────────────────────────────"
# Check if any components exist but aren't used
UNUSED=$(find src/components -name "*.tsx" -o -name "*.jsx" 2>/dev/null | while read f; do
  COMPONENT="${f##*/}"
  COMPONENT="${COMPONENT%.*}"
  USAGE=$(grep -rn "$COMPONENT" src/ --include="*.tsx" --include="*.jsx" 2>/dev/null | grep -v "src/components" | grep -v "\.test\." | wc -l)
  if [ "$USAGE" -eq 0 ]; then
    echo "$COMPONENT"
  fi
done)

if [ -n "$UNUSED" ]; then
  echo "⚠️  Potentially unused components:"
  echo "$UNUSED" | while read c; do echo "    - $c"; done
else
  echo "✅ All components appear to be integrated"
fi
echo ""

# Level 5: Security Scan
echo "Level 5: Security Scan"
echo "─────────────────────────────"

echo "  Dependency audit..."
if node scripts/verify-run.js audit; then
  echo "  ✅ No high/critical vulnerabilities"
else
  echo "  ⚠️ Vulnerabilities found (review the audit output)"
fi

echo "  Secret detection..."
if node scripts/verify-run.js secrets; then
  echo "  ✅ No secrets detected"
else
  echo "  ⚠️ Possible secrets found, or no secrets check defined"
fi
echo ""

# Summary (Levels 0-5)
echo "═══════════════════════════════════════════════════════════════"
if [ "$FAILED" -eq 0 ]; then
  echo "✅ CORE VERIFICATION PASSED (Levels 0-5)"
  echo "═══════════════════════════════════════════════════════════════"
else
  echo "❌ VERIFICATION FAILED"
  echo "═══════════════════════════════════════════════════════════════"
  echo ""
  echo "Fix the issues above before proceeding."
fi
```

---

## STEP 2: BROWSER LEVELS (automatic when Playwright configured)

```bash
# Level 6: E2E (if configured)
if [ -f "playwright.config.ts" ] || [ -f "playwright.config.js" ]; then
  echo ""
  echo "Level 6: E2E / Browser Tests"
  echo "─────────────────────────────"
  node scripts/verify-run.js e2e || { echo "❌ E2E FAILED"; FAILED=1; }
fi

# Level 7: Visual Regression (if baselines exist)
if [ -d "tests/visual-baselines" ]; then
  echo ""
  echo "Level 7: Visual Regression"
  echo "─────────────────────────────"
  node scripts/verify-run.js visual || echo "⚠️ Visual differences detected"
fi
```

---

## STEP 2.5: ADVERSARIAL REVIEW (Level 8 — opt-in, fails open)

```bash
# Level 8: Adversarial Review (Codex CLI cross-model review)
#
# Conditional on the user opting in. Skip cleanly when:
#   - .dos-apes/codex-review-config.json is missing or disabled
#   - scripts/codex-review.js is not installed
#   - Codex CLI is not on PATH or not authenticated (the script will skip)
#
# This level is "fails open": a non-zero exit from codex-review.js does NOT
# bump FAILED. Findings are surfaced to the user; the fix loop is opt-in via
# /apes-codex-review --loop or /apes-build (when a mission is active).

L8_ENABLED=0
if [ -f ".dos-apes/codex-review-config.json" ] && [ -f "scripts/codex-review.js" ]; then
  if [ "$(node scripts/json-field.js enabled --json < .dos-apes/codex-review-config.json 2>/dev/null)" = "true" ]; then
    L8_ENABLED=1
  fi
fi

if [ "$L8_ENABLED" -eq 1 ]; then
  echo ""
  echo "Level 8: Adversarial Review"
  echo "─────────────────────────────"

  # Diff base: the project's integration branch (.dos-apes/project-config.json),
  # then the reviewer config's diff_base. No --base is passed.
  L8_OUT=$(node scripts/codex-review.js 2>&1)
  L8_EXIT=$?

  if [ $L8_EXIT -ne 0 ]; then
    echo "⚠️ L8 review script error (non-blocking, fails open):"
    echo "$L8_OUT" | tail -5
  else
    L8_STATE=$(echo "$L8_OUT" | node scripts/codex-envelope.js)

    case "$L8_STATE" in
      skipped:*)
        echo "⏭  L8 skipped (${L8_STATE#skipped:})"
        ;;
      verdict:accept:*)
        echo "✅ L8 reviewer accepted"
        ;;
      verdict:revise:*|verdict:reject:*)
        FINDINGS_COUNT="${L8_STATE##*:}"
        echo "⚠️ L8 reviewer reports ${FINDINGS_COUNT} finding(s) — see .dos-apes/codex-reviews/"
        echo "   Run /apes-codex-review --loop to address automatically."
        # Fails open: do NOT set FAILED=1
        ;;
      *)
        echo "⚠️ L8 result not parsed cleanly (non-blocking)"
        ;;
    esac
  fi

  # codex-review.js writes the L8 entry itself when a review ran. A skipped
  # review writes none: record the skip, with its reason. No pass or fail is
  # ever logged from here.
  case "$L8_STATE" in
    skipped:*)
      node scripts/log-verification.js L8 skip "Adversarial review skipped: ${L8_STATE#skipped:}" 2>/dev/null || true
      ;;
  esac
fi
```

---

## STEP 3: UPDATE STATUS

If all checks pass, update the current gate task:

```
TaskUpdate: "[GATE] Verification"
  status: completed
  description: "All levels passed at [timestamp]"
```

If checks fail, keep the gate task in progress and report failures.

---

## QUICK MODE

If `--quick` flag:

```bash
echo "Quick verification (build + types only)"
node scripts/verify-run.js build && node scripts/verify-run.js typecheck
```

---

## OUTPUT

```
| Check              | Status   |
|--------------------|----------|
| Build              | ✅/❌    |
| Types              | ✅/❌    |
| Lint               | ✅/❌    |
| Unit Tests         | ✅/❌    |
| Coverage Gate      | ✅/⚠️    |
| Integration        | ✅/❌/⚠️ |
| UI Integration     | ✅/⚠️    |
| Security Scan      | ✅/⚠️    |
| E2E (if configured)| ✅/❌/⏳ |
| Visual Regression  | ✅/⚠️/⏳ |
| Adversarial Review | ✅/⚠️/⏭  |

Overall: PASS / FAIL

L8 (Adversarial Review) status legend:
  ✅ accept       — reviewer signed off
  ⚠️ findings     — non-blocking; address via /apes-codex-review --loop
  ⏭  skipped      — disabled, Codex unavailable, or config missing/defective
                    (reason: disabled, config-absent, config-unparseable,
                    config-invalid)
```

If FAIL, do not proceed with commits or merges. **L8 never contributes to FAIL** — it fails open by design.
