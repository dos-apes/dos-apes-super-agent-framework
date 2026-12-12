"use strict";
//
// codex-review-findings.test.js — M-0020 Part A: findings stay visible, and
// the default prompt carries a blocking bar.
//
//   A1  codex.findings_* and codex.advisory_findings on every review state,
//       "accepted" included; unresolved_findings unchanged; the loop's
//       closing summary and the evidence packet list the follow-ups.
//   A2  the default prompt template has a "Blocking bar" section before the
//       severity definitions.
//
// Run:  node framework/scripts/codex-review-findings.test.js
//

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const h = require("./fixtures/policy/harness.js");
const { MissionTracker } = require("../lib/mission-tracker.js");
const schema = require("../lib/mission-schema.js");
const findings = require("../lib/review-findings.js");
const loop = require("./codex-review-loop.js");
const codexReview = require("./codex-review.js");

const { test, group, finish } = h.suite();

const TWO_MEDIUM = h.review("accept", [
  h.finding("medium", "testing", "a.txt", "No test covers the empty-list case."),
  h.finding("medium", "maintainability", "a.txt", "The helper repeats the parser's loop."),
]);
const MIXED = [
  h.finding("critical", "security"), h.finding("high"), h.finding("high"),
  h.finding("medium"), h.finding("low"), h.finding("low"), h.finding("low"),
];

const codexOf = (root) =>
  new MissionTracker({ root: path.join(root, ".planning", "missions") }).getCodexState(h.ID);

function runLoop(proj, stub, extra = ["--no-fix"]) {
  const res = h.run(proj, "codex-review-loop.js",
    ["--base", "main", "--max-iterations", "1", "--mission", h.ID, ...extra], { stubs: [stub] });
  assert.strictEqual(res.status, 0, h.describe(res));
  return res;
}

// ─── Counting ───────────────────────────────────────────────────────────────

group("counting findings", () => {
  test("countBySeverity counts each of the four severities", () => {
    assert.deepStrictEqual(findings.countBySeverity(MIXED), { critical: 1, high: 2, medium: 1, low: 3 });
    assert.deepStrictEqual(findings.countBySeverity([]), { critical: 0, high: 0, medium: 0, low: 0 });
    assert.deepStrictEqual(findings.countBySeverity(null), { critical: 0, high: 0, medium: 0, low: 0 });
  });

  test("advisory findings are the medium and low ones, in order", () => {
    assert.deepStrictEqual(findings.advisoryFindings(MIXED).map((f) => f.severity), ["medium", "low", "low", "low"]);
  });

  test("the codex block fields are flat counts plus advisory_findings", () => {
    assert.deepStrictEqual(findings.codexCountFields(MIXED), {
      findings_critical: 1, findings_high: 2, findings_medium: 1, findings_low: 3, advisory_findings: 4,
    });
  });

  test("a finding line carries severity, category, file and one line of text", () => {
    const line = findings.findingLine(h.finding("medium", "testing", "src/a.js", "first line\nsecond line"));
    assert.strictEqual(line, "medium · testing · src/a.js:1: first line second line");
  });

  test("countUnresolvedFindings is unchanged: high and critical only", () => {
    assert.strictEqual(codexReview.countUnresolvedFindings(MIXED), 3);
    assert.strictEqual(codexReview.countUnresolvedFindings(TWO_MEDIUM.findings), 0);
  });
});

// ─── Schema ─────────────────────────────────────────────────────────────────

group("the codex block accepts the new counts and refuses bad ones", () => {
  const base = { id: "M-0001", title: "t", state: "doing", created: "2026-12-12", updated: "2026-12-12" };
  test("non-negative integers validate", () => {
    const r = schema.validateFrontmatter({ ...base, codex: findings.codexCountFields(MIXED) });
    assert.deepStrictEqual(r.errors, []);
  });
  test("a negative or non-integer count is refused, naming the field", () => {
    for (const key of ["findings_critical", "findings_high", "findings_medium", "findings_low", "advisory_findings"]) {
      for (const bad of [-1, 1.5, "2"]) {
        const r = schema.validateFrontmatter({ ...base, codex: { [key]: bad } });
        assert.ok(r.errors.some((e) => e.includes(`codex.${key}`)), `${key}=${JSON.stringify(bad)}: ${r.errors.join("; ")}`);
      }
    }
  });
  test("the fields are optional and the schema version is still 2", () => {
    assert.deepStrictEqual(schema.validateFrontmatter({ ...base, codex: { last_verdict: "accepted" } }).errors, []);
    assert.strictEqual(schema.CURRENT_SCHEMA_VERSION, 2);
  });
});

// ─── The loop's block update, per state ─────────────────────────────────────

group("codexBlockUpdateForTerminal carries the counts on every review state", () => {
  const counts = findings.countBySeverity(MIXED);
  // What unresolved_findings was in 4.3.0 for the same payload.
  const before = { accepted: 0, "partial-success": 4, "findings-reported": 3, exhausted: 3, "no-progress": 3 };
  for (const state of Object.keys(before)) {
    test(`${state}: counts written, unresolved_findings as before`, () => {
      const u = loop.codexBlockUpdateForTerminal({
        state, mission: "M-0001", iteration: 1, max_iterations: 3,
        findings_count: state === "partial-success" ? 4 : 3,
        findings_by_severity: counts,
        reviews: ["/abs/iter-1/review.json"],
      }, { projectRoot: "/abs" });
      assert.strictEqual(u.unresolved_findings, before[state]);
      assert.strictEqual(u.findings_critical, 1);
      assert.strictEqual(u.findings_high, 2);
      assert.strictEqual(u.findings_medium, 1);
      assert.strictEqual(u.findings_low, 3);
      assert.strictEqual(u.advisory_findings, 4);
    });
  }
  test("skipped: no counts (no review ran)", () => {
    const u = loop.codexBlockUpdateForTerminal({ state: "skipped", mission: "M-0001" });
    assert.strictEqual(u.advisory_findings, undefined);
    assert.strictEqual(u.findings_medium, undefined);
  });
  test("a payload without findings_by_severity writes no counts (older callers)", () => {
    const u = loop.codexBlockUpdateForTerminal({ state: "accepted", mission: "M-0001" });
    assert.strictEqual(u.advisory_findings, undefined);
    assert.strictEqual(u.unresolved_findings, 0);
  });
});

// ─── The closing summary ────────────────────────────────────────────────────

group("the loop's closing summary", () => {
  test("lists every non-blocking finding on accepted, and never says 0 findings", () => {
    const text = loop.closingSummary({
      state: "accepted", iteration: 1,
      findings_by_severity: findings.countBySeverity(TWO_MEDIUM.findings),
      advisory: TWO_MEDIUM.findings,
    });
    assert.ok(/accepted/.test(text), text);
    assert.ok(/0 critical, 0 high, 2 medium, 0 low/.test(text), text);
    assert.ok(text.includes("medium · testing · a.txt:1: No test covers the empty-list case."), text);
    assert.ok(text.includes("medium · maintainability · a.txt:1: The helper repeats the parser's loop."), text);
    assert.ok(!/\b0 findings?\b/.test(text), text);
  });
  test("a review with no findings says so in words", () => {
    const text = loop.closingSummary({
      state: "accepted", iteration: 1,
      findings_by_severity: { critical: 0, high: 0, medium: 0, low: 0 }, advisory: [],
    });
    assert.ok(/no findings/.test(text), text);
  });
  test("every one of many follow-ups is listed, not the first ten", () => {
    const many = [];
    for (let i = 0; i < 14; i++) many.push(h.finding("low", "dx", `f${i}.js`, "nit"));
    const text = loop.closingSummary({
      state: "partial-success", iteration: 1, findings_by_severity: findings.countBySeverity(many), advisory: many,
    });
    for (let i = 0; i < 14; i++) assert.ok(text.includes(`f${i}.js`), `f${i}.js missing`);
  });
  test("skipped has no summary", () => {
    assert.strictEqual(loop.closingSummary({ state: "skipped" }), "");
  });
});

// ─── End to end: an accepted review with two medium findings ────────────────

group("an accepted review with two medium findings (loop, mission, packet)", () => {
  const stub = h.installStub("codex", TWO_MEDIUM);
  const proj = h.makeProject({ checkout: "main" });
  // The mission file lives on the branch; review from a checkout of it.
  h.git(proj.root, "checkout", "-q", h.BRANCH);
  const res = runLoop(proj, stub);
  const codex = codexOf(proj.root);

  test("the loop terminates accepted", () => {
    assert.strictEqual(res.json.state, "accepted", h.describe(res));
  });
  test("codex.advisory_findings is 2 and the counts are by severity", () => {
    assert.strictEqual(codex.advisory_findings, 2);
    assert.strictEqual(codex.findings_medium, 2);
    assert.strictEqual(codex.findings_low, 0);
    assert.strictEqual(codex.findings_high, 0);
    assert.strictEqual(codex.findings_critical, 0);
  });
  test("unresolved_findings is still 0 and the verdict still accepted", () => {
    assert.strictEqual(codex.unresolved_findings, 0);
    assert.strictEqual(codex.last_verdict, "accepted");
  });
  test("the result JSON carries the counts and the follow-ups", () => {
    assert.deepStrictEqual(res.json.findings_by_severity, { critical: 0, high: 0, medium: 2, low: 0 });
    assert.strictEqual(res.json.advisory_findings, 2);
    assert.strictEqual(res.json.advisory.length, 2);
    assert.ok(!/\b0 findings?\b/.test(res.json.message), res.json.message);
  });
  test("the summary on stderr lists both findings", () => {
    assert.ok(res.stderr.includes("medium · testing · a.txt:1: No test covers the empty-list case."), res.stderr);
    assert.ok(res.stderr.includes("medium · maintainability · a.txt:1"), res.stderr);
  });
  test("the mission workpad names the follow-ups", () => {
    const body = fs.readFileSync(proj.missionFile, "utf8");
    assert.ok(/accepted/.test(body) && body.includes("No test covers the empty-list case."), body);
  });

  test("the evidence packet summary has a follow-ups section listing them", () => {
    const gen = h.run(proj, "evidence-packet.js", ["generate", h.ID]);
    assert.strictEqual(gen.status, 0, h.describe(gen));
    const summary = fs.readFileSync(
      path.join(proj.root, ".planning", "missions", "review", h.ID, "evidence", "summary.md"), "utf8");
    assert.ok(summary.includes("## Follow-ups (non-blocking findings)"), summary);
    const section = summary.split("## Follow-ups (non-blocking findings)")[1].split("\n## ")[0];
    assert.ok(section.includes("No test covers the empty-list case."), section);
    assert.ok(section.includes("The helper repeats the parser's loop."), section);
    assert.ok(/2 medium, 0 low/.test(section), section);
  });
});

group("the single-shot review records the same counts", () => {
  const stub = h.installStub("codex", h.review("revise", [h.finding("high"), h.finding("low", "dx")]));
  const proj = h.makeProject();
  const res = h.run(proj, "codex-review.js", ["--base", "main", "--mission", h.ID], { stubs: [stub] });
  const codex = codexOf(proj.root);
  test("codex-review.js writes the counts and leaves unresolved_findings at high + critical", () => {
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(codex.unresolved_findings, 1);
    assert.strictEqual(codex.findings_high, 1);
    assert.strictEqual(codex.findings_low, 1);
    assert.strictEqual(codex.advisory_findings, 1);
    assert.deepStrictEqual(res.json.findings_by_severity, { critical: 0, high: 1, medium: 0, low: 1 });
  });
});

group("the packet's follow-ups section in the other cases", () => {
  test("no review recorded: the section says the follow-ups cannot be listed", () => {
    const proj = h.makeProject();
    const gen = h.run(proj, "evidence-packet.js", ["generate", h.ID]);
    assert.strictEqual(gen.status, 0, h.describe(gen));
    const summary = fs.readFileSync(
      path.join(proj.root, ".planning", "missions", "review", h.ID, "evidence", "summary.md"), "utf8");
    const section = summary.split("## Follow-ups (non-blocking findings)")[1];
    assert.ok(section && /No L8 review/.test(section.split("\n## ")[0]), summary);
  });
  test("a review with no medium or low findings: the section says none", () => {
    const stub = h.installStub("codex", h.review("accept", []));
    const proj = h.makeProject();
    runLoop(proj, stub);
    const gen = h.run(proj, "evidence-packet.js", ["generate", h.ID]);
    assert.strictEqual(gen.status, 0, h.describe(gen));
    const summary = fs.readFileSync(
      path.join(proj.root, ".planning", "missions", "review", h.ID, "evidence", "summary.md"), "utf8");
    const section = summary.split("## Follow-ups (non-blocking findings)")[1].split("\n## ")[0];
    assert.ok(/no medium or low findings/i.test(section), section);
  });
});

// ─── The prompt template ────────────────────────────────────────────────────

group("the default prompt template carries the blocking bar", () => {
  const template = fs.readFileSync(path.join(h.TEMPLATES, "codex-review-prompt.md"), "utf8");
  test("a Blocking bar section sits before the severity definitions", () => {
    const bar = template.indexOf("## Blocking bar");
    const sev = template.indexOf("## Severity definitions");
    assert.ok(bar > 0 && sev > bar, `bar at ${bar}, severity at ${sev}`);
  });
  const section = (template.split("## Blocking bar")[1] || "").split("## Severity definitions")[0];
  test("it asks the two questions", () => {
    assert.ok(/Who is hurt, and how\?/.test(section), section);
    assert.ok(/How does it happen in normal use\?/.test(section), section);
  });
  test("security and privacy are the exception and are never downgraded", () => {
    assert.ok(/Security and privacy/.test(section) && /Never downgrade/.test(section), section);
  });
  test("rare cases and tooling gaps are medium at most, and follow-ups", () => {
    assert.ok(/`medium` at most/.test(section) && /follow-ups, not fix rounds/.test(section), section);
  });
  test("at most five findings, and accept when nothing meets the bar", () => {
    assert.ok(/at most five findings/i.test(section), section);
    assert.ok(/return `?accept`?/i.test(section), section);
  });
  test("a Project examples subsection ships with guidance, not examples", () => {
    assert.ok(/### Project examples/.test(section), section);
  });
  test("the placeholders still substitute once each", () => {
    const out = codexReview.buildPrompt(template, {
      mission_context: "CTX_MARK", acceptance_criteria: "ACC_MARK", diff_stats: "STAT_MARK", diff: "DIFF_MARK",
    });
    for (const mark of ["CTX_MARK", "ACC_MARK", "STAT_MARK", "DIFF_MARK"]) {
      assert.strictEqual(out.split(mark).length - 1, 1, mark);
    }
    assert.ok(out.includes("## Blocking bar"));
  });
});

finish();
