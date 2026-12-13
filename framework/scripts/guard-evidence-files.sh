#!/bin/bash
# PreToolUse hook: block Edit/Write on a mission's verification evidence
# (M-0019 A5).
#
# Blocked targets:
#   - any file named verification.jsonl (the mission log, and the copy in an
#     evidence packet);
#   - anything at or under a mission's verification/ directory
#     (.../missions/<state>/M-NNNN/verification/..., and the copy under
#     .../M-NNNN/evidence/verification/...): the output files verify-run.js
#     writes.
#   - anything at or under .dos-apes/codex-reviews/ (the L8 review records)
#     and .planning/adjudication/ (delegate packets and rulings): the
#     escalation check, the delegate and the done gate read them to decide
#     whether a person must see a mission (M-0020 B).
#   - anything at or under a mission's evidence/attempt-<n>/ directory: an
#     earlier packet, kept unchanged after a rejection (M-0021 D).
#   - anything at or under doing/M-NNNN/evidence/: the packet a rejection
#     carried back, until the next `generate` moves it to attempt-<n>/. A
#     new packet is always written under review/, never here.
# These files are written by scripts/verify-run.js, the check scripts,
# scripts/evidence-packet.js, the L8 scripts and
# scripts/adjudicate-delegate.js, never by hand. A level that was skipped is
# recorded with: node scripts/log-verification.js <level> skip "<reason>"
#
# The target is made canonical before it is matched, so a path that names
# the same file another way is blocked too: "." and ".." segments, doubled
# slashes, backslashes, upper case, trailing dots and spaces (Windows drops
# them), an NTFS stream suffix (file::$DATA), and a symlinked or 8.3 parent
# directory. Both the path as written and the path with its nearest existing
# parent resolved are checked. A target that cannot be made canonical is
# blocked.
#
# Limit. This stops hand-edits through the file tools. It does not stop a
# shell redirect, and it is not tamper-proof: L8 and a clean-clone re-run are
# the independent controls.
#
# Input: hook JSON on stdin; target = .tool_input.file_path (Edit/Write).
# No target in the payload -> allow: guard-main-branch.sh, on the same
# matcher, keeps its own fallback. Exit 2 blocks.

VERDICT=$(node -e '
const fs = require("fs");
const path = require("path");
let target = "";
try {
  const input = JSON.parse(fs.readFileSync(0, "utf8"));
  target = (input && input.tool_input && input.tool_input.file_path) || "";
} catch (_) { /* no payload: allow */ }
if (typeof target !== "string" || target === "") { process.stdout.write("allow"); process.exit(0); }

// The nearest existing ancestor resolved (symlinks, 8.3 names), with the
// part that does not exist yet put back.
function resolved(abs) {
  let dir = abs;
  const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(dir), ...rest); } catch (_) { /* go up */ }
    const parent = path.dirname(dir);
    if (parent === dir) return abs;
    rest.unshift(path.basename(dir));
    dir = parent;
  }
}

// Lower case, forward slashes, and each segment as the file system reads it:
// no trailing dots or spaces, no stream suffix.
function canonical(p) {
  return p.replace(/\\/g, "/").toLowerCase().split("/").map((seg, i) => {
    if (i === 0 && /^[a-z]:$/.test(seg)) return seg;
    return seg.split(":")[0].replace(/[. ]+$/, "");
  }).join("/");
}

function verdict(p) {
  const c = canonical(p);
  if (c === "verification.jsonl" || c.endsWith("/verification.jsonl")) return "log";
  if (/(^|\/)missions\/[^\/]+\/m-[0-9]+\/(evidence\/)?verification(\/|$)/.test(c)) return "output";
  if (/(^|\/)missions\/[^\/]+\/m-[0-9]+\/evidence\/attempt-[0-9]+(\/|$)/.test(c)) return "attempt";
  if (/(^|\/)missions\/doing\/m-[0-9]+\/evidence(\/|$)/.test(c)) return "attempt";
  if (/(^|\/)\.dos-apes\/codex-reviews(\/|$)/.test(c)) return "review";
  if (/(^|\/)\.planning\/adjudication(\/|$)/.test(c)) return "ruling";
  return "allow";
}

try {
  const abs = path.resolve(target.replace(/\\/g, "/"));
  let out = "allow";
  for (const candidate of [abs, resolved(abs)]) {
    const v = verdict(candidate);
    if (v !== "allow") { out = v; break; }
  }
  process.stdout.write(out);
} catch (_) {
  process.stdout.write("unknown");
}
' 2>/dev/null)

block() {
  echo "{\"block\": true, \"message\": \"$1\"}" >&2
  exit 2
}

case "$VERDICT" in
  log)
    block "verification.jsonl is written by scripts/verify-run.js and the check scripts, never by hand. Run the check: node scripts/verify-run.js <check>. A skipped level: node scripts/log-verification.js <level> skip <reason>."
    ;;
  output)
    block "Files under a mission's verification/ directory are the output of scripts/verify-run.js and are never edited. Re-run the check: node scripts/verify-run.js <check>."
    ;;
  attempt)
    block "Files under evidence/attempt-<n>/, and under doing/<id>/evidence/ after a rejection, are an earlier packet of this mission, kept unchanged (scripts/evidence-packet.js moves it to attempt-<n>/). They are never edited. The current packet is regenerated with: node scripts/evidence-packet.js generate <id>."
    ;;
  review)
    block "Files under .dos-apes/codex-reviews/ are review records written by scripts/codex-review-loop.js and scripts/codex-review.js and are never edited. Run the review again: node scripts/codex-review-loop.js --mission <id>."
    ;;
  ruling)
    block "Files under .planning/adjudication/ are written by scripts/adjudicate-delegate.js and are never edited. Ask for a ruling: node scripts/adjudicate-delegate.js <id> --why <one line>. Anything else needs the owner."
    ;;
  unknown)
    block "The target path could not be resolved, so it cannot be shown to be outside a mission's verification evidence (scripts/verify-run.js writes those files)."
    ;;
esac

exit 0
