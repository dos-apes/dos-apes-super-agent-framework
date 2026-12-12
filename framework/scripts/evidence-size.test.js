"use strict";
//
// evidence-size.test.js — M-0020 Part E: an evidence packet copies a file
// once per sha256 and stops at the size caps of the review policy.
//
//   - a later file with the same content is listed as a duplicate, not copied
//   - a file over evidence.max_file_mb is not copied
//   - once evidence.max_total_mb is reached, no further file is copied
//   - every file that was not copied is listed with its name, size, sha256
//     and original path, so the evidence is still identified
//
// Run:  node framework/scripts/evidence-size.test.js
//

const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const h = require("./fixtures/policy/harness.js");
const packet = require("./evidence-packet.js");

const { test, group, finish } = h.suite();

const MB = 1024 * 1024;
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const bytes = (n, fill) => Buffer.alloc(n, fill);

// A mission in doing/ whose companion directory holds `files`
// ({ "screenshots/a.png": Buffer, "verification/run.mp4": Buffer }).
function project(files, evidence) {
  const policy = evidence ? { adjudication: { mode: "owner" }, evidence } : null;
  const proj = h.makeProject({ policy });
  const dir = path.join(proj.root, ".planning", "missions", "doing", proj.id);
  for (const rel of Object.keys(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), files[rel]);
  }
  h.commitAll(proj.root, "evidence files");
  proj.companion = dir;
  proj.out = path.join(proj.root, ".planning", "missions", "review", proj.id, "evidence");
  return proj;
}

function generate(proj) {
  const res = h.run(proj, "evidence-packet.js", ["generate", proj.id]);
  assert.strictEqual(res.status, 0, h.describe(res));
  return {
    res,
    summary: fs.readFileSync(path.join(proj.out, "summary.md"), "utf8"),
    has: (rel) => fs.existsSync(path.join(proj.out, rel)),
    notCopied: fs.existsSync(path.join(proj.out, "files-not-copied.json"))
      ? JSON.parse(fs.readFileSync(path.join(proj.out, "files-not-copied.json"), "utf8"))
      : null,
  };
}

group("the copy plan", () => {
  const entry = (rel, size, hash) => ({ rel, size, sha256: hash, original: `orig/${rel}` });
  const plan = (entries, caps) => packet.planEvidenceCopies(entries, caps);

  test("the first file of each sha256 is copied; later ones are duplicates of it", () => {
    const p = plan([entry("screenshots/a.png", 10, "h1"), entry("screenshots/b.png", 10, "h1"),
      entry("screenshots/c.png", 10, "h2"), entry("verification/a.png", 10, "h1")], {});
    assert.deepStrictEqual(p.copy.map((e) => e.rel), ["screenshots/a.png", "screenshots/c.png"]);
    assert.deepStrictEqual(p.skipped.map((e) => [e.rel, e.why, e.duplicate_of]), [
      ["screenshots/b.png", "duplicate", "screenshots/a.png"],
      ["verification/a.png", "duplicate", "screenshots/a.png"],
    ]);
  });

  test("the default caps are 10 MB a file and 50 MB in all", () => {
    const caps = packet.evidenceCaps({ max_file_mb: 10, max_total_mb: 50 });
    assert.deepStrictEqual(caps, { maxFileBytes: 10 * MB, maxTotalBytes: 50 * MB });
    const p = plan([entry("screenshots/small.png", 10 * MB, "a"), entry("screenshots/big.mp4", 10 * MB + 1, "b")], caps);
    assert.deepStrictEqual(p.copy.map((e) => e.rel), ["screenshots/small.png"]);
    assert.strictEqual(p.skipped[0].why, "over-max-file");
  });

  test("once the total is reached nothing further is copied, however small", () => {
    const caps = { maxFileBytes: 10 * MB, maxTotalBytes: 25 * MB };
    const p = plan([entry("a", 10 * MB, "a"), entry("b", 10 * MB, "b"), entry("c", 10 * MB, "c"),
      entry("d", 1, "d")], caps);
    assert.deepStrictEqual(p.copy.map((e) => e.rel), ["a", "b"]);
    assert.deepStrictEqual(p.skipped.map((e) => [e.rel, e.why]), [["c", "total-reached"], ["d", "total-reached"]]);
    assert.strictEqual(p.copiedBytes, 20 * MB);
  });

  test("a duplicate costs nothing against the total; null caps mean no cap", () => {
    const p = plan([entry("a", 10 * MB, "a"), entry("b", 10 * MB, "a"), entry("c", 10 * MB, "c")],
      { maxFileBytes: 10 * MB, maxTotalBytes: 20 * MB });
    assert.deepStrictEqual(p.copy.map((e) => e.rel), ["a", "c"]);
    assert.deepStrictEqual(packet.evidenceCaps({ max_file_mb: null, max_total_mb: null }),
      { maxFileBytes: Infinity, maxTotalBytes: Infinity });
    assert.strictEqual(plan([entry("a", 900 * MB, "a")], packet.evidenceCaps({ max_file_mb: null, max_total_mb: null })).copy.length, 1);
  });
});

group("a generated packet", () => {
  test("identical files are copied once; the others are listed as duplicates", () => {
    const rec = bytes(4000, 1);
    const proj = project({
      "screenshots/home.png": rec,
      "screenshots/home-retry.png": rec,
      "screenshots/other.png": bytes(4000, 2),
      "verification/recording.mp4": rec,
    });
    const g = generate(proj);
    assert.ok(g.has("screenshots/home-retry.png") !== g.has("screenshots/home.png"), "both copies, or neither, are in the packet");
    assert.ok(g.has("screenshots/home-retry.png"), "the first file in name order is the one copied");
    assert.ok(g.has("screenshots/other.png"));
    assert.ok(!g.has("verification/recording.mp4"));
    assert.deepStrictEqual(g.notCopied.files.map((f) => [f.name, f.why, f.duplicate_of]), [
      ["screenshots/home.png", "duplicate", "screenshots/home-retry.png"],
      ["verification/recording.mp4", "duplicate", "screenshots/home-retry.png"],
    ]);
    for (const f of g.notCopied.files) {
      assert.strictEqual(f.size, 4000);
      assert.strictEqual(f.sha256, sha(rec));
      assert.ok(f.original_path.endsWith(`doing/${proj.id}/${f.name}`), f.original_path);
    }
    assert.ok(/## Files not copied/.test(g.summary));
    assert.ok(g.summary.includes(sha(rec)) && g.summary.includes("screenshots/home.png"), g.summary);
    assert.ok(/duplicate of `screenshots\/home-retry\.png`/.test(g.summary), g.summary);
  });

  test("a file over max_file_mb is not copied and is still identified", () => {
    const big = bytes(3000, 7);
    const proj = project({ "screenshots/big.mp4": big, "screenshots/small.png": bytes(500, 8) },
      { max_file_mb: 0.002, max_total_mb: 50 });
    const g = generate(proj);
    assert.ok(!g.has("screenshots/big.mp4"));
    assert.ok(g.has("screenshots/small.png"));
    assert.strictEqual(g.notCopied.files.length, 1);
    const f = g.notCopied.files[0];
    assert.deepStrictEqual([f.name, f.size, f.sha256, f.why], ["screenshots/big.mp4", 3000, sha(big), "over-max-file"]);
    assert.ok(f.original_path.endsWith(`doing/${proj.id}/screenshots/big.mp4`));
    assert.ok(g.summary.includes("screenshots/big.mp4") && g.summary.includes(sha(big)) && /3000 bytes/.test(g.summary), g.summary);
    assert.ok(/max_file_mb/.test(g.summary), g.summary);
    assert.ok(fs.existsSync(path.join(proj.companion, "screenshots", "big.mp4")), "the original was removed");
  });

  test("once max_total_mb is reached no further file is copied", () => {
    const proj = project({
      "screenshots/1.png": bytes(2000, 1), "screenshots/2.png": bytes(2000, 2),
      "screenshots/3.png": bytes(2000, 3), "screenshots/4.png": bytes(10, 4),
      "verification/out.log": bytes(10, 5),
    }, { max_file_mb: 10, max_total_mb: 0.004 });
    const g = generate(proj);
    assert.ok(g.has("screenshots/1.png") && g.has("screenshots/2.png"));
    for (const rel of ["screenshots/3.png", "screenshots/4.png", "verification/out.log"]) assert.ok(!g.has(rel), rel);
    assert.deepStrictEqual(g.notCopied.files.map((f) => [f.name, f.why]), [
      ["screenshots/3.png", "total-reached"], ["screenshots/4.png", "total-reached"], ["verification/out.log", "total-reached"],
    ]);
    assert.ok(/max_total_mb/.test(g.summary), g.summary);
  });

  test("nothing skipped: the summary says so and no list file is written", () => {
    const proj = project({ "screenshots/a.png": bytes(100, 1), "verification/b.log": bytes(100, 2) });
    const g = generate(proj);
    assert.ok(g.has("screenshots/a.png") && g.has("verification/b.log"));
    assert.strictEqual(g.notCopied, null);
    assert.ok(/Every evidence file was copied/.test(g.summary), g.summary);
  });

  test("the caps come from the policy at the merge-base, not the branch's copy", () => {
    const proj = project({ "screenshots/big.mp4": bytes(3000, 7) }, { max_file_mb: 0.002, max_total_mb: 50 });
    fs.writeFileSync(path.join(proj.root, ".dos-apes", "review-policy.json"),
      JSON.stringify({ evidence: { max_file_mb: 500, max_total_mb: 5000 } }));
    h.commitAll(proj.root, "raise the caps from the branch");
    assert.ok(!generate(proj).has("screenshots/big.mp4"));
  });

  test("regenerating gives the same packet", () => {
    const rec = bytes(4000, 1);
    const proj = project({ "screenshots/a.png": rec, "screenshots/b.png": rec });
    const first = generate(proj).notCopied;
    const second = generate(proj).notCopied;
    assert.deepStrictEqual(second, first);
  });
});

finish();
