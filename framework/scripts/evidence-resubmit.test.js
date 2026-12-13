"use strict";
//
// evidence-resubmit.test.js — M-0021 Part D: a mission sent back from review
// can be fixed and submitted again.
//
// The failure being fixed (M-0020 gate report, item 13): review -> doing
// carries the packet to doing/<id>/evidence; the next `generate` writes a new
// one under review/<id>/evidence; the move back to review was then refused
// because the destination already held `evidence`.
//
// Where packets live now: the current packet is review/<id>/evidence/, and
// each earlier one is kept, whole, in review/<id>/evidence/attempt-<n>/.
//
// Run:  node framework/scripts/evidence-resubmit.test.js
//

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const h = require("./fixtures/policy/harness.js");

const { test, group, finish } = h.suite();

const missions = (proj, ...rest) => path.join(proj.root, ".planning", "missions", ...rest);
const packet = (proj, ...rest) => missions(proj, "review", proj.id, "evidence", ...rest);
const read = (file) => fs.readFileSync(file, "utf8");

function ok(res) {
  assert.strictEqual(res.status, 0, h.describe(res));
  return res;
}
const generate = (proj, args = []) => h.run(proj, "evidence-packet.js", ["generate", proj.id, ...args]);
const move = (proj, state) => h.run(proj, "mission-cli.js", ["move", proj.id, state]);

// doing -> packet -> review, committed like apes-build Step 5 does.
function submit(proj) {
  ok(generate(proj));
  ok(move(proj, "review"));
  h.commitAll(proj.root, "doing -> review");
}

// review -> doing, a fix on the branch, committed.
function reject(proj, n) {
  ok(move(proj, "doing"));
  fs.writeFileSync(path.join(proj.root, "a.txt"), `fixed after rejection ${n}\n`);
  h.commitAll(proj.root, `fix ${n}`);
}

group("resubmit after rejection", () => {
  test("review -> doing -> regenerate -> review works (the M-0020 item 13 failure)", () => {
    const proj = h.makeProject();
    submit(proj);
    reject(proj, 1);
    ok(generate(proj));
    const res = move(proj, "review");
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.to, "review");
    assert.ok(fs.existsSync(missions(proj, "review", `${proj.id}-policy.md`)));
    assert.ok(!fs.existsSync(missions(proj, "doing", proj.id)), "the doing/ companion directory was left behind");
  });

  test("the earlier packet is kept whole in evidence/attempt-1, not overwritten", () => {
    const proj = h.makeProject();
    submit(proj);
    const first = { summary: read(packet(proj, "summary.md")), patch: read(packet(proj, "diff.patch")) };
    reject(proj, 1);
    ok(generate(proj));
    assert.strictEqual(read(packet(proj, "attempt-1", "summary.md")), first.summary);
    assert.strictEqual(read(packet(proj, "attempt-1", "diff.patch")), first.patch);
    assert.notStrictEqual(read(packet(proj, "diff.patch")), first.patch, "the new packet must describe the fixed branch");
    assert.ok(/fixed after rejection 1/.test(read(packet(proj, "diff.patch"))));
    assert.ok(!fs.existsSync(missions(proj, "doing", proj.id, "evidence")), "the old packet was copied, not moved");
    ok(move(proj, "review"));
    h.commitAll(proj.root, "resubmit");
    assert.strictEqual(h.git(proj.root, "show", `HEAD:.planning/missions/review/${proj.id}/evidence/attempt-1/summary.md`).trim(),
      first.summary.trim());
  });

  test("the first packet says it is attempt 1; the new one says attempt 2 and links the earlier one", () => {
    const proj = h.makeProject();
    submit(proj);
    const first = read(packet(proj, "summary.md"));
    assert.ok(/\*\*Attempt:\*\* 1\b/.test(first), first.slice(0, 600));
    assert.ok(!/attempt-1/.test(first));
    reject(proj, 1);
    ok(generate(proj));
    const second = read(packet(proj, "summary.md"));
    assert.ok(/\*\*Attempt:\*\* 2\b/.test(second), second.slice(0, 600));
    assert.ok(second.includes("[attempt 1](./attempt-1/summary.md)"), second.slice(0, 800));
  });

  test("a second rejection: attempt-1 and attempt-2 are both kept, and the summary says attempt 3", () => {
    const proj = h.makeProject();
    submit(proj);
    const first = read(packet(proj, "summary.md"));
    reject(proj, 1);
    ok(generate(proj));
    ok(move(proj, "review"));
    h.commitAll(proj.root, "resubmit 1");
    const second = read(packet(proj, "summary.md"));
    reject(proj, 2);
    ok(generate(proj));
    const third = read(packet(proj, "summary.md"));
    assert.strictEqual(read(packet(proj, "attempt-1", "summary.md")), first);
    assert.strictEqual(read(packet(proj, "attempt-2", "summary.md")), second);
    assert.ok(!fs.existsSync(packet(proj, "attempt-2", "attempt-1")), "earlier attempts must not nest");
    assert.ok(/\*\*Attempt:\*\* 3\b/.test(third), third.slice(0, 600));
    assert.ok(third.includes("[attempt 1](./attempt-1/summary.md)") && third.includes("[attempt 2](./attempt-2/summary.md)"), third.slice(0, 900));
    const res = move(proj, "review");
    assert.strictEqual(res.status, 0, h.describe(res));
  });

  test("generating twice after a rejection changes nothing: still attempt 2, attempt-1 intact", () => {
    const proj = h.makeProject();
    submit(proj);
    const first = read(packet(proj, "summary.md"));
    reject(proj, 1);
    ok(generate(proj));
    ok(generate(proj));
    assert.strictEqual(read(packet(proj, "attempt-1", "summary.md")), first);
    assert.ok(!fs.existsSync(packet(proj, "attempt-2")));
    assert.ok(/\*\*Attempt:\*\* 2\b/.test(read(packet(proj, "summary.md"))));
    assert.strictEqual(move(proj, "review").status, 0);
  });

  test("regenerating while the mission is in review keeps the earlier attempts and the attempt number", () => {
    const proj = h.makeProject();
    submit(proj);
    reject(proj, 1);
    ok(generate(proj));
    ok(move(proj, "review"));
    const first = read(packet(proj, "attempt-1", "summary.md"));
    ok(generate(proj));
    assert.strictEqual(read(packet(proj, "attempt-1", "summary.md")), first);
    assert.ok(/\*\*Attempt:\*\* 2\b/.test(read(packet(proj, "summary.md"))));
  });

  test("a refused generate moves nothing: the earlier packet stays where the rejection left it", () => {
    const proj = h.makeProject();
    submit(proj);
    ok(move(proj, "doing"));
    const file = missions(proj, "doing", `${proj.id}-policy.md`);
    fs.writeFileSync(file, read(file).replace("workspace:", "verification:\n  required_levels:\n    - L2\nworkspace:"));
    const res = generate(proj);
    assert.notStrictEqual(res.status, 0, h.describe(res));
    assert.ok(fs.existsSync(missions(proj, "doing", proj.id, "evidence", "summary.md")));
    assert.ok(!fs.existsSync(packet(proj)), "a refused run must not start a new packet");
  });

  test("the runner's output files of the earlier attempt are kept with it", () => {
    const proj = h.makeProject();
    const dir = missions(proj, "doing", proj.id, "verification");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "L0-build-20261213T000000000Z.log"), "first build\n");
    submit(proj);
    reject(proj, 1);
    fs.writeFileSync(path.join(missions(proj, "doing", proj.id, "verification"), "L0-build-20261213T010000000Z.log"), "second build\n");
    ok(generate(proj));
    assert.deepStrictEqual(fs.readdirSync(packet(proj, "attempt-1", "verification")), ["L0-build-20261213T000000000Z.log"]);
    assert.deepStrictEqual(fs.readdirSync(packet(proj, "verification")).sort(),
      ["L0-build-20261213T000000000Z.log", "L0-build-20261213T010000000Z.log"]);
  });

  test("the earlier attempts are not part of the diff the new packet reports", () => {
    const proj = h.makeProject();
    submit(proj);
    reject(proj, 1);
    ok(generate(proj));
    ok(move(proj, "review"));
    h.commitAll(proj.root, "resubmit");
    ok(generate(proj));
    assert.ok(!/attempt-1/.test(read(packet(proj, "diff-stats.txt"))), read(packet(proj, "diff-stats.txt")));
  });
});

finish();
