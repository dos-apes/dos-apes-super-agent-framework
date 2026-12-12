"use strict";
//
// review-findings.js — counting and listing the findings of one L8 review
// (M-0020 A1).
//
// Every finding a review reports stays visible, whatever the verdict. Before
// 4.4.0 an accepted review could carry medium and low findings that neither
// the loop's summary nor the mission frontmatter showed.
//
// Exports:
//   SEVERITIES                       ["critical", "high", "medium", "low"]
//   countBySeverity(findings)        → { critical, high, medium, low }
//   advisoryFindings(findings)       → the medium and low findings, in order
//   codexCountFields(findings)       → the flat codex block fields (below)
//   findingLine(finding)             → "severity · category · file:line: text"
//   formatCounts(counts)             → "0 critical, 0 high, 2 medium, 0 low"
//
// The codex block is one level of frontmatter nesting already, and the
// mission serializer supports one level only, so the counts are flat sibling
// fields (as human_adjudication's remaining_low / remaining_medium are):
//
//   codex.findings_critical, findings_high, findings_medium, findings_low
//   codex.advisory_findings     medium + low
//
// JSON records (the loop's result, the review record) carry the same counts
// as one object, findings_by_severity.
//
// A finding whose severity is not one of the four is not counted in any
// bucket: the review validator refuses such a review before it gets here.
//
// Zero dependencies. No I/O.
//

const SEVERITIES = Object.freeze(["critical", "high", "medium", "low"]);
const ADVISORY_SEVERITIES = Object.freeze(["medium", "low"]);
const LINE_MAX = 200;

function severityOf(finding) {
  return finding && typeof finding === "object" ? String(finding.severity || "").toLowerCase() : "";
}

function countBySeverity(findings) {
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  if (!Array.isArray(findings)) return counts;
  for (const f of findings) {
    const sev = severityOf(f);
    if (Object.prototype.hasOwnProperty.call(counts, sev)) counts[sev]++;
  }
  return counts;
}

function advisoryFindings(findings) {
  if (!Array.isArray(findings)) return [];
  return findings.filter((f) => ADVISORY_SEVERITIES.includes(severityOf(f)));
}

function codexCountFields(findings) {
  const c = countBySeverity(findings);
  return {
    findings_critical: c.critical,
    findings_high: c.high,
    findings_medium: c.medium,
    findings_low: c.low,
    advisory_findings: c.medium + c.low,
  };
}

function oneLine(text) {
  const flat = String(text === undefined || text === null ? "" : text).replace(/\s+/g, " ").trim();
  return flat.length > LINE_MAX ? flat.slice(0, LINE_MAX - 3) + "..." : flat;
}

// One line for one finding: severity, category, file and a one-line reading
// of the explanation.
function findingLine(finding) {
  const f = finding && typeof finding === "object" ? finding : {};
  const start = f.line_range && Number.isInteger(f.line_range.start) ? `:${f.line_range.start}` : "";
  return `${f.severity || "?"} · ${f.category || "?"} · ${f.file || "?"}${start}: ${oneLine(f.explanation)}`;
}

function formatCounts(counts) {
  const c = counts && typeof counts === "object" ? counts : {};
  return SEVERITIES.map((s) => `${Number(c[s]) || 0} ${s}`).join(", ");
}

module.exports = {
  SEVERITIES,
  ADVISORY_SEVERITIES,
  countBySeverity,
  advisoryFindings,
  codexCountFields,
  findingLine,
  formatCounts,
};
