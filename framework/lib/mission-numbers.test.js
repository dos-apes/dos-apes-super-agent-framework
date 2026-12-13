"use strict";
//
// mission-numbers.test.js — M-0021 Part C: one mission number, one mission.
//
// The ways two mission files can end up with one number (C1), each
// reproduced here:
//   1. generateNextId run on separate branches
//   2. generateNextId run in separate worktrees (uncommitted files)
//   3. a number in use only on a remote-tracking branch
//   4. a hand-written mission file that reuses a number
//   5. a hand-written file whose frontmatter id is another file's number
//   6. a merge of two branches that each added a mission with the number
// and what the tracker does when the tree holds such a pair.
//
// Run:  node framework/lib/mission-numbers.test.js
//

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const h = require("../scripts/fixtures/policy/harness.js");
const { MissionTracker } = require("./mission-tracker.js");

const { test, group, finish } = h.suite();

const REL = path.join(".planning", "missions");

function repo() {
  const root = h.mkdtemp("mission-numbers-");
  h.git(root, "init", "-q", "--initial-branch=main");
  h.git(root, "config", "user.email", "test@test.local");
  h.git(root, "config", "user.name", "test");
  h.git(root, "config", "core.autocrlf", "false");
  fs.writeFileSync(path.join(root, "README.md"), "x\n");
  fs.writeFileSync(path.join(root, ".gitignore"), ".worktrees/\n");
  h.commitAll(root, "initial");
  return root;
}

const tracker = (root) => new MissionTracker({ root: path.join(root, REL) });

function writeMission(root, state, number, slug, { id } = {}) {
  const dir = path.join(root, REL, state);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `M-${number}-${slug}.md`);
  fs.writeFileSync(file, h.missionText({ id: id || `M-${number}`, state, branch: `feat/m-${number}-${slug}` }));
  return file;
}

function quiet(fn) {
  const write = process.stderr.write;
  let text = "";
  process.stderr.write = (chunk) => { text += String(chunk); return true; };
  try {
    return { value: fn(), stderr: text };
  } finally {
    process.stderr.write = write;
  }
}

// ─── generateNextId looks beyond the current checkout ───────────────────────

group("generateNextId: a number in use elsewhere is not handed out again", () => {
  test("path 1 — separate branches: a mission committed on another local branch", () => {
    const root = repo();
    h.git(root, "checkout", "-q", "-b", "feat/a");
    assert.strictEqual(tracker(root).createMission({ title: "first on a" }).id, "M-0001");
    h.commitAll(root, "mission on a");
    h.git(root, "checkout", "-q", "main");
    assert.ok(!fs.existsSync(path.join(root, REL, "todo")), "main must not hold the file");
    assert.strictEqual(tracker(root).generateNextId(), "M-0002");
    assert.strictEqual(tracker(root).createMission({ title: "first on main" }).id, "M-0002");
  });

  test("path 2 — separate worktrees: an uncommitted mission file in a linked worktree", () => {
    const root = repo();
    const wt = path.join(root, ".worktrees", "other");
    h.git(root, "worktree", "add", "-q", "-b", "feat/b", wt);
    assert.strictEqual(tracker(wt).createMission({ title: "in the worktree" }).id, "M-0001");
    assert.strictEqual(tracker(root).generateNextId(), "M-0002", "the worktree's uncommitted file was not seen");
  });

  test("path 2 — and the other way: from a linked worktree, the main checkout's uncommitted file is seen", () => {
    const root = repo();
    const wt = path.join(root, ".worktrees", "other");
    h.git(root, "worktree", "add", "-q", "-b", "feat/b", wt);
    tracker(root).createMission({ title: "in the main checkout" });
    assert.strictEqual(tracker(wt).generateNextId(), "M-0002");
  });

  test("path 3 — a mission that exists only on a remote-tracking branch", () => {
    const origin = repo();
    h.git(origin, "checkout", "-q", "-b", "feat/remote-only");
    writeMission(origin, "doing", "0007", "remote");
    h.commitAll(origin, "mission on a remote branch");
    h.git(origin, "checkout", "-q", "main");
    const clone = h.mkdtemp("mission-numbers-clone-");
    h.git(clone, "clone", "-q", origin, ".");
    assert.ok(!h.git(clone, "branch", "--list", "feat/remote-only"), "the branch must exist only as origin/...");
    assert.strictEqual(tracker(clone).generateNextId(), "M-0008");
  });

  test("the highest number wins across the checkout, branches and worktrees, in any state", () => {
    const root = repo();
    writeMission(root, "done", "0003", "here");
    h.commitAll(root, "m3");
    h.git(root, "checkout", "-q", "-b", "feat/c");
    writeMission(root, "canceled", "0009", "canceled-there");
    h.commitAll(root, "m9");
    h.git(root, "checkout", "-q", "main");
    assert.strictEqual(tracker(root).generateNextId(), "M-0010");
  });

  test("with no other branch or worktree the answer is the checkout's own max + 1", () => {
    const root = repo();
    writeMission(root, "todo", "0041", "x");
    assert.strictEqual(tracker(root).generateNextId(), "M-0042");
  });

  test("a planning directory that is not the default is read at its own path on other branches", () => {
    const root = repo();
    const custom = new MissionTracker({ root: path.join(root, "_planning", "missions") });
    h.git(root, "checkout", "-q", "-b", "feat/d");
    custom.createMission({ title: "custom root" });
    h.commitAll(root, "custom");
    h.git(root, "checkout", "-q", "main");
    assert.strictEqual(custom.generateNextId(), "M-0002");
    assert.strictEqual(tracker(root).generateNextId(), "M-0001", "another planning tree's numbers must not leak in");
  });
});

group("generateNextId: without git it falls back to the checkout alone, and says so", () => {
  test("not a git repository: today's answer, with a note", () => {
    const dir = h.mkdtemp("mission-numbers-nogit-");
    writeMission(dir, "todo", "0004", "x");
    const t = tracker(dir);
    const { value, stderr } = quiet(() => t.generateNextId());
    assert.strictEqual(value, "M-0005");
    assert.ok(/only this checkout/.test(stderr), stderr);
    assert.strictEqual(t.nextIdInfo().complete, false);
  });

  test("git cannot be run: today's answer, with a note", () => {
    const root = repo();
    h.git(root, "checkout", "-q", "-b", "feat/a");
    writeMission(root, "todo", "0005", "elsewhere");
    h.commitAll(root, "m5");
    h.git(root, "checkout", "-q", "main");
    writeMission(root, "todo", "0002", "here");
    const t = tracker(root);
    const saved = { PATH: process.env.PATH, Path: process.env.Path };
    process.env.PATH = "";
    if ("Path" in process.env) process.env.Path = "";
    let got;
    try {
      got = quiet(() => t.generateNextId());
    } finally {
      process.env.PATH = saved.PATH;
      if (saved.Path !== undefined) process.env.Path = saved.Path;
    }
    assert.strictEqual(got.value, "M-0003");
    assert.ok(/only this checkout/.test(got.stderr), got.stderr);
  });

  test("the full answer says nothing", () => {
    const root = repo();
    const t = tracker(root);
    const { stderr } = quiet(() => t.generateNextId());
    assert.strictEqual(stderr, "");
    assert.strictEqual(t.nextIdInfo().complete, true);
  });
});

// ─── A shared number in the tree stops every operation ──────────────────────

function expectDuplicate(fn, a, b) {
  let err = null;
  try { fn(); } catch (e) { err = e; }
  assert.ok(err, "the operation did not fail");
  assert.strictEqual(err.code, "DUPLICATE_MISSION_NUMBER", err.message);
  assert.ok(err.message.includes(a) && err.message.includes(b), err.message);
}

group("two mission files with one number: every tracker operation fails, naming both", () => {
  test("path 4 — a hand-written file reusing a number, same state", () => {
    const root = repo();
    tracker(root).createMission({ title: "the real one" });
    writeMission(root, "todo", "0001", "hand-written");
    const t = tracker(root);
    const a = "todo/M-0001-hand-written.md";
    const b = "todo/M-0001-the-real-one.md";
    expectDuplicate(() => t.findMissionById("M-0001"), a, b);
    expectDuplicate(() => t.readMission("M-0001"), a, b);
    expectDuplicate(() => t.listMissionsByState("todo"), a, b);
    expectDuplicate(() => t.listAllMissions(), a, b);
    expectDuplicate(() => t.generateNextId(), a, b);
    expectDuplicate(() => t.createMission({ title: "a third" }), a, b);
    expectDuplicate(() => t.canTransition("M-0001", "doing"), a, b);
    expectDuplicate(() => t.appendWorkpadEntry("M-0001", "note"), a, b);
    expectDuplicate(() => t.getDependencies("M-0001"), a, b);
  });

  test("an operation on a different mission fails too", () => {
    const root = repo();
    writeMission(root, "todo", "0001", "a");
    writeMission(root, "todo", "0001", "b");
    writeMission(root, "todo", "0002", "fine");
    expectDuplicate(() => tracker(root).findMissionById("M-0002"), "todo/M-0001-a.md", "todo/M-0001-b.md");
    expectDuplicate(() => tracker(root).moveMissionState("M-0002", "doing"), "todo/M-0001-a.md", "todo/M-0001-b.md");
  });

  test("the pair may sit in different states", () => {
    const root = repo();
    writeMission(root, "done", "0003", "shipped");
    writeMission(root, "todo", "0003", "new-work");
    expectDuplicate(() => tracker(root).listMissionsByState("review"), "done/M-0003-shipped.md", "todo/M-0003-new-work.md");
  });

  test("path 5 — a file whose frontmatter id is another file's number", () => {
    const root = repo();
    writeMission(root, "todo", "0001", "a");
    writeMission(root, "todo", "0002", "copied", { id: "M-0001" });
    const report = tracker(root).validateNumbers();
    assert.strictEqual(report.valid, false);
    assert.deepStrictEqual(report.id_mismatches.map((m) => [m.file, m.id, m.number]),
      [["todo/M-0002-copied.md", "M-0001", "M-0002"]]);
  });

  test("path 6 — a merge of two branches that each added the number", () => {
    const root = repo();
    h.git(root, "checkout", "-q", "-b", "feat/a");
    writeMission(root, "todo", "0001", "from-a");
    h.commitAll(root, "a");
    h.git(root, "checkout", "-q", "main");
    h.git(root, "checkout", "-q", "-b", "feat/b");
    writeMission(root, "todo", "0001", "from-b");
    h.commitAll(root, "b");
    h.git(root, "checkout", "-q", "main");
    h.git(root, "merge", "-q", "--no-edit", "feat/a");
    h.git(root, "merge", "-q", "--no-edit", "feat/b"); // no conflict: the filenames differ
    expectDuplicate(() => tracker(root).listAllMissions(), "todo/M-0001-from-a.md", "todo/M-0001-from-b.md");
  });

  test("a companion directory and a mission file are one mission, not two", () => {
    const root = repo();
    writeMission(root, "review", "0001", "a");
    fs.mkdirSync(path.join(root, REL, "review", "M-0001", "evidence"), { recursive: true });
    fs.mkdirSync(path.join(root, REL, "doing", "M-0001"), { recursive: true });
    assert.strictEqual(tracker(root).findMissionById("M-0001").state, "review");
    assert.strictEqual(tracker(root).validateNumbers().valid, true);
  });

  test("a clean tree: validateNumbers is valid and nothing fails", () => {
    const root = repo();
    tracker(root).createMission({ title: "one" });
    tracker(root).createMission({ title: "two" });
    const report = tracker(root).validateNumbers();
    assert.deepStrictEqual(report, { valid: true, missions: 2, duplicates: [], id_mismatches: [] });
  });
});

// ─── mission-cli.js validate ────────────────────────────────────────────────

group("mission-cli.js validate", () => {
  test("a clean tree: exit 0", () => {
    const proj = h.makeProject();
    const res = h.run(proj, "mission-cli.js", ["validate"]);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.valid, true);
    assert.strictEqual(res.json.missions, 1);
  });

  test("two files with one number: exit 3, both files named", () => {
    const proj = h.makeProject();
    writeMission(proj.root, "todo", "0201", "hand-written");
    const res = h.run(proj, "mission-cli.js", ["validate"]);
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.strictEqual(res.json.valid, false);
    assert.deepStrictEqual(res.json.duplicates, [{
      number: "M-0201",
      files: [".planning/missions/doing/M-0201-policy.md", ".planning/missions/todo/M-0201-hand-written.md"],
    }]);
    assert.ok(/M-0201-policy\.md/.test(res.stderr) && /M-0201-hand-written\.md/.test(res.stderr), res.stderr);
  });

  test("a frontmatter id that is not the file's number: exit 3", () => {
    const proj = h.makeProject();
    writeMission(proj.root, "todo", "0300", "copied", { id: "M-0201" });
    const res = h.run(proj, "mission-cli.js", ["validate"]);
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.strictEqual(res.json.id_mismatches.length, 1);
  });

  test("every other verb refuses with exit 3 and the same two names; create and next-id included", () => {
    const proj = h.makeProject();
    writeMission(proj.root, "todo", "0201", "hand-written");
    for (const args of [["list"], ["show", "M-0201"], ["next-id"], ["create", "--title", "x"], ["workpad", "M-0201", "n"]]) {
      const res = h.run(proj, "mission-cli.js", args);
      assert.strictEqual(res.status, 3, `${args.join(" ")}: ${h.describe(res)}`);
      assert.ok(/M-0201-policy\.md/.test(res.stderr) && /M-0201-hand-written\.md/.test(res.stderr), res.stderr);
      assert.ok(/validate/.test(res.stderr), res.stderr);
    }
  });

  test("create takes its number from every branch: the number in the JSON is not one in use elsewhere", () => {
    const proj = h.makeProject({ checkout: "main" });
    const res = h.run(proj, "mission-cli.js", ["create", "--title", "next"]);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.id, "M-0202", "M-0201 exists on the mission branch");
  });

  test("validate takes no argument", () => {
    const proj = h.makeProject();
    assert.strictEqual(h.run(proj, "mission-cli.js", ["validate", "M-0201"]).status, 1);
  });
});

group("the post-merge CI template and the authoring skills", () => {
  const FRAMEWORK = path.join(__dirname, "..");
  test("post-merge-verify.yml runs validate when the script is present", () => {
    const yml = fs.readFileSync(path.join(FRAMEWORK, "ci", "post-merge-verify.yml"), "utf8");
    assert.ok(/node scripts\/mission-cli\.js validate/.test(yml), yml);
    assert.ok(/hashFiles\('scripts\/mission-cli\.js'\) != ''/.test(yml), yml);
  });

  test("each authoring skill tells the author where the number comes from", () => {
    for (const name of ["authoring-feature-missions.md", "authoring-bugfix-missions.md", "authoring-prd-missions.md", "dos-apes-authoring.md"]) {
      const text = fs.readFileSync(path.join(FRAMEWORK, "claude-desktop-skills", name), "utf8");
      assert.ok(/mission-cli\.js create/.test(text), `${name}: no mention of mission-cli.js create`);
      assert.ok(/mission-cli\.js validate/.test(text), `${name}: no mention of mission-cli.js validate`);
    }
  });
});

finish();
