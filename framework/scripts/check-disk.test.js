"use strict";
//
// check-disk.test.js — M-0021 Part A: free disk space and mission closeout.
//
//   A1  scripts/check-disk.js: threshold pass and fail, the missing-API path
//   A2  mission-worktree.js create refuses below the threshold; --force
//   A3  closeout (mission-cli.js move <id> done): the automatic worktree
//       removal and each refusal; mission-worktree.js list --sizes
//   A4  cleanup_commands run at closeout; a failing one does not block
//
// Fixtures are real git repositories. Free space is supplied through
// DOS_APES_DISK_FREE_BYTES (a byte count, or "unavailable" for a Node without
// fs.statfsSync), so no test depends on the machine's disk.
//
// Run:  node framework/scripts/check-disk.test.js
//

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const h = require("./fixtures/policy/harness.js");
const disk = require("../lib/disk.js");
const projectConfig = require("../lib/project-config.js");

const { test, group, finish } = h.suite();

const GB = 1024 * 1024 * 1024;
const free = (gb) => ({ DOS_APES_DISK_FREE_BYTES: String(Math.round(gb * GB)) });

function writeConfig(proj, config) {
  fs.writeFileSync(path.join(proj.root, ".dos-apes", "project-config.json"), JSON.stringify(config, null, 2) + "\n");
}

// A project on main with the mission file on main too (the state a mission
// start is in: the worktree does not exist yet).
function beforeStart(options = {}) {
  const proj = h.makeProject({ checkout: "main", ...options });
  const dir = path.join(proj.root, ".planning", "missions", "doing");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${proj.id}-policy.md`), h.missionText({ state: "doing" }));
  h.commitAll(proj.root, "mission on main");
  return proj;
}

// A project on main whose mission branch is checked out in .worktrees/<id>.
function withWorktree(options = {}) {
  const proj = h.makeProject({ checkout: "main", ...options });
  fs.appendFileSync(path.join(proj.root, ".gitignore"), ".worktrees/\n");
  h.commitAll(proj.root, "ignore worktrees");
  proj.worktree = path.join(proj.root, ".worktrees", proj.id);
  h.git(proj.root, "worktree", "add", "-q", proj.worktree, proj.branch);
  return proj;
}

// A mission in review whose branch is squash-merged into main, with its
// worktree still on disk. The merge is not recorded yet.
function merged(options = {}) {
  const proj = h.makeProject({ state: "review", checkout: "main", ...options });
  fs.appendFileSync(path.join(proj.root, ".gitignore"), ".worktrees/\n");
  h.commitAll(proj.root, "ignore worktrees");
  proj.worktree = path.join(proj.root, ".worktrees", proj.id);
  h.git(proj.root, "worktree", "add", "-q", proj.worktree, proj.branch);
  h.git(proj.root, "merge", "-q", "--squash", proj.branch);
  h.git(proj.root, "commit", "-q", "-m", "merge mission");
  proj.mergeSha = h.git(proj.root, "rev-parse", "HEAD");
  return proj;
}

function recordMerge(proj) {
  const res = h.run(proj, "mission-cli.js", ["record-merge", proj.id, "--commit", proj.mergeSha]);
  assert.strictEqual(res.status, 0, h.describe(res));
  h.commitAll(proj.root, "record merge");
}

const moveDone = (proj, opts) => h.run(proj, "mission-cli.js", ["move", proj.id, "done"], opts);

// ─── A1 ─────────────────────────────────────────────────────────────────────

group("check-disk.js: the threshold", () => {
  test("enough space: exit 0, says how much is free and how much is required", () => {
    const proj = h.makeProject({ checkout: "main" });
    const res = h.run(proj, "check-disk.js", [], { env: free(20) });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.ok(/20(\.0)? GB free/.test(res.stdout), res.stdout);
    assert.ok(/5 GB required/.test(res.stdout), res.stdout);
  });

  test("the default threshold is 5 GB: 4.9 GB free is not enough — exit 3", () => {
    const proj = h.makeProject({ checkout: "main" });
    const res = h.run(proj, "check-disk.js", [], { env: free(4.9) });
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.ok(/4\.9 GB free/.test(res.stderr), res.stderr);
    assert.ok(/5 GB required/.test(res.stderr), res.stderr);
  });

  test("exactly the threshold is enough", () => {
    const proj = h.makeProject({ checkout: "main" });
    assert.strictEqual(h.run(proj, "check-disk.js", [], { env: free(5) }).status, 0);
  });

  test("min_free_gb in project-config.json sets the threshold", () => {
    const proj = h.makeProject({ checkout: "main", projectConfig: { min_free_gb: 30 } });
    const res = h.run(proj, "check-disk.js", [], { env: free(20) });
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.ok(/30 GB required/.test(res.stderr), res.stderr);
    const low = h.makeProject({ checkout: "main", projectConfig: { min_free_gb: 0.5 } });
    assert.strictEqual(h.run(low, "check-disk.js", [], { env: free(1) }).status, 0);
  });

  test("not enough space lists each mission worktree with its size on disk", () => {
    const proj = withWorktree();
    fs.writeFileSync(path.join(proj.worktree, "big.bin"), Buffer.alloc(3 * 1024 * 1024));
    const res = h.run(proj, "check-disk.js", [], { env: free(1) });
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.ok(new RegExp(`\\.worktrees/${proj.id}\\s+3\\.\\d MB`).test(res.stderr), res.stderr);
    assert.ok(/mission-worktree\.js remove/.test(res.stderr), res.stderr);
  });

  test("--json prints one object with the same facts", () => {
    const proj = withWorktree();
    const res = h.run(proj, "check-disk.js", ["--json"], { env: free(1) });
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.strictEqual(res.json.result, "low");
    assert.strictEqual(res.json.free_bytes, GB);
    assert.strictEqual(res.json.required_bytes, 5 * GB);
    assert.strictEqual(res.json.worktrees.length, 1);
    assert.strictEqual(res.json.worktrees[0].path, `.worktrees/${proj.id}`);
    const ok = h.run(proj, "check-disk.js", ["--json"], { env: free(9) });
    assert.strictEqual(ok.json.result, "ok");
  });

  test("run from inside a mission worktree, it reads the project's config and lists the project's worktrees", () => {
    const proj = withWorktree({ projectConfig: { min_free_gb: 30 } });
    fs.rmSync(path.join(proj.worktree, ".dos-apes", "project-config.json"));
    const res = h.run(proj, "check-disk.js", ["--json"], { env: free(20), cwd: proj.worktree });
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.strictEqual(res.json.min_free_gb, 30);
    assert.strictEqual(res.json.worktrees.length, 1);
  });
});

group("check-disk.js: when free space cannot be read", () => {
  test("a Node without fs.statfsSync reports \"cannot check\" and exits 0", () => {
    const proj = h.makeProject({ checkout: "main" });
    const res = h.run(proj, "check-disk.js", [], { env: { DOS_APES_DISK_FREE_BYTES: "unavailable" } });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.ok(/cannot check/.test(res.stdout), res.stdout);
    const json = h.run(proj, "check-disk.js", ["--json"], { env: { DOS_APES_DISK_FREE_BYTES: "unavailable" } });
    assert.strictEqual(json.status, 0);
    assert.strictEqual(json.json.result, "cannot-check");
  });

  test("lib: a missing statfs function, or one that throws, is \"cannot-check\"", () => {
    const proj = h.makeProject({ checkout: "main" });
    assert.strictEqual(disk.checkDisk({ projectRoot: proj.root, statfs: null, env: {} }).result, "cannot-check");
    const thrown = disk.checkDisk({ projectRoot: proj.root, statfs() { throw new Error("EPERM"); }, env: {} });
    assert.strictEqual(thrown.result, "cannot-check");
    assert.ok(/EPERM/.test(thrown.reason), thrown.reason);
  });

  test("lib: free space is bavail x bsize of the project's volume", () => {
    const proj = h.makeProject({ checkout: "main" });
    let asked = null;
    const res = disk.checkDisk({
      projectRoot: proj.root, env: {},
      statfs(p) { asked = p; return { bavail: 3 * 1024 * 1024, bsize: 4096 }; },
    });
    assert.strictEqual(asked, proj.root);
    assert.strictEqual(res.free_bytes, 12 * GB);
    assert.strictEqual(res.result, "ok");
  });

  test("the real fs.statfsSync, where this Node has it, answers a positive number", () => {
    if (typeof fs.statfsSync !== "function") return;
    const proj = h.makeProject({ checkout: "main" });
    const res = disk.checkDisk({ projectRoot: proj.root, env: {} });
    assert.notStrictEqual(res.result, "cannot-check", res.reason);
    assert.ok(res.free_bytes > 0);
  });
});

group("check-disk.js: usage", () => {
  test("an unknown flag or an argument is a usage error — exit 1", () => {
    const proj = h.makeProject({ checkout: "main" });
    assert.strictEqual(h.run(proj, "check-disk.js", ["--nope"], { env: free(20) }).status, 1);
    assert.strictEqual(h.run(proj, "check-disk.js", ["M-0001"], { env: free(20) }).status, 1);
  });

  test("a min_free_gb that is not a number of 0 or more is a usage error — exit 1, never a pass", () => {
    for (const bad of ["5", -1, null, true]) {
      const proj = h.makeProject({ checkout: "main", projectConfig: { min_free_gb: bad } });
      const res = h.run(proj, "check-disk.js", [], { env: free(900) });
      assert.strictEqual(res.status, 1, `${JSON.stringify(bad)}: ${h.describe(res)}`);
      assert.ok(/min_free_gb/.test(res.stderr), res.stderr);
    }
  });
});

// ─── A2 ─────────────────────────────────────────────────────────────────────

group("mission-worktree.js create: the disk check", () => {
  test("below the threshold it refuses with the check's message and creates nothing", () => {
    const proj = beforeStart();
    const res = h.run(proj, "mission-worktree.js", ["create", proj.id], { env: free(2) });
    assert.notStrictEqual(res.status, 0, h.describe(res));
    assert.ok(/2\.0 GB free/.test(res.stderr) && /5 GB required/.test(res.stderr), res.stderr);
    assert.ok(/--force/.test(res.stderr), res.stderr);
    assert.ok(!fs.existsSync(path.join(proj.root, ".worktrees", proj.id)));
  });

  test("the refusal is the same text check-disk.js prints", () => {
    const proj = beforeStart();
    const a = h.run(proj, "check-disk.js", [], { env: free(2) });
    const b = h.run(proj, "mission-worktree.js", ["create", proj.id], { env: free(2) });
    const first = a.stderr.split("\n")[0].replace(/^check-disk: /, "");
    assert.ok(first.length > 20 && b.stderr.includes(first), `${a.stderr}\n---\n${b.stderr}`);
  });

  test("--force creates the worktree and says the check was overridden", () => {
    const proj = beforeStart();
    const res = h.run(proj, "mission-worktree.js", ["create", proj.id, "--force"], { env: free(2) });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.ok(/--force/.test(res.stdout + res.stderr) && /overrid/.test(res.stdout + res.stderr), h.describe(res));
    assert.ok(fs.existsSync(path.join(proj.root, ".worktrees", proj.id, "a.txt")));
  });

  test("with enough space, and when space cannot be checked, it creates the worktree", () => {
    const ok = beforeStart();
    assert.strictEqual(h.run(ok, "mission-worktree.js", ["create", ok.id], { env: free(50) }).status, 0);
    const unknown = beforeStart();
    const res = h.run(unknown, "mission-worktree.js", ["create", unknown.id], { env: { DOS_APES_DISK_FREE_BYTES: "unavailable" } });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.ok(/cannot check/.test(res.stdout + res.stderr), h.describe(res));
  });

  test("an invalid min_free_gb refuses the create", () => {
    const proj = beforeStart({ projectConfig: { min_free_gb: "lots" } });
    const res = h.run(proj, "mission-worktree.js", ["create", proj.id], { env: free(50) });
    assert.notStrictEqual(res.status, 0);
    assert.ok(/min_free_gb/.test(res.stderr), res.stderr);
  });
});

// ─── A3 ─────────────────────────────────────────────────────────────────────

group("mission-worktree.js list --sizes", () => {
  test("adds each worktree's size on disk; plain list is unchanged", () => {
    const proj = withWorktree();
    fs.writeFileSync(path.join(proj.worktree, "big.bin"), Buffer.alloc(2 * 1024 * 1024));
    const plain = h.run(proj, "mission-worktree.js", ["list"]);
    assert.strictEqual(plain.status, 0, h.describe(plain));
    assert.ok(!/SIZE/.test(plain.stdout), plain.stdout);
    const sized = h.run(proj, "mission-worktree.js", ["list", "--sizes"]);
    assert.strictEqual(sized.status, 0, h.describe(sized));
    assert.ok(/SIZE/.test(sized.stdout), sized.stdout);
    assert.ok(new RegExp(`${proj.id}.*2\\.\\d MB`).test(sized.stdout), sized.stdout);
  });
});

group("closeout: the worktree is removed automatically only when it is safe", () => {
  test("merge recorded, worktree clean, HEAD is the recorded branch tip: removed", () => {
    const proj = merged();
    recordMerge(proj);
    const res = moveDone(proj);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.to, "done");
    assert.strictEqual(res.json.closeout.worktree.action, "removed");
    assert.ok(!fs.existsSync(proj.worktree), "the worktree is still on disk");
    assert.ok(!h.git(proj.root, "worktree", "list").includes(proj.id));
    assert.ok(h.git(proj.root, "branch", "--list", proj.branch).includes(proj.branch), "the branch must stay");
  });

  test("ignored files (a build cache, node_modules) do not make a worktree dirty", () => {
    const proj = merged();
    recordMerge(proj);
    fs.mkdirSync(path.join(proj.worktree, ".planning", "adjudication"), { recursive: true });
    fs.writeFileSync(path.join(proj.worktree, ".planning", "adjudication", "cache.bin"), "x");
    const res = moveDone(proj);
    assert.strictEqual(res.json.closeout.worktree.action, "removed", h.describe(res));
  });

  test("uncommitted changes: kept, with the reason and the command to remove it", () => {
    const proj = merged();
    recordMerge(proj);
    fs.writeFileSync(path.join(proj.worktree, "a.txt"), "edited after the merge\n");
    const res = moveDone(proj);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.to, "done");
    assert.strictEqual(res.json.closeout.worktree.action, "kept");
    assert.ok(/uncommitted/.test(res.json.closeout.worktree.reason), res.stdout);
    assert.ok(/uncommitted/.test(res.stderr), res.stderr);
    assert.ok(res.stderr.includes(`node scripts/mission-worktree.js remove ${proj.id}`), res.stderr);
    assert.strictEqual(fs.readFileSync(path.join(proj.worktree, "a.txt"), "utf8"), "edited after the merge\n");
  });

  test("an untracked file: kept", () => {
    const proj = merged();
    recordMerge(proj);
    fs.writeFileSync(path.join(proj.worktree, "notes.txt"), "not committed\n");
    const res = moveDone(proj);
    assert.strictEqual(res.json.closeout.worktree.action, "kept", h.describe(res));
    assert.ok(fs.existsSync(path.join(proj.worktree, "notes.txt")));
  });

  test("a commit made after the merge (HEAD is not the recorded branch tip): kept", () => {
    const proj = merged();
    recordMerge(proj);
    fs.writeFileSync(path.join(proj.worktree, "late.txt"), "unmerged work\n");
    h.commitAll(proj.worktree, "work after the merge");
    const res = moveDone(proj);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.closeout.worktree.action, "kept");
    assert.ok(/branch tip/.test(res.json.closeout.worktree.reason), res.stdout);
    assert.ok(fs.existsSync(path.join(proj.worktree, "late.txt")));
  });

  test("closed without a merge (record-merge --none): kept, nothing proves the work is elsewhere", () => {
    const proj = merged();
    const rec = h.run(proj, "mission-cli.js", ["record-merge", proj.id, "--none", "--reason", "superseded"]);
    assert.strictEqual(rec.status, 0, h.describe(rec));
    const res = moveDone(proj);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.closeout.worktree.action, "kept");
    assert.ok(/merge record/.test(res.json.closeout.worktree.reason), res.stdout);
    assert.ok(fs.existsSync(proj.worktree));
  });

  test("no worktree on disk: nothing to do, and the move still succeeds", () => {
    const proj = merged();
    recordMerge(proj);
    h.git(proj.root, "worktree", "remove", proj.worktree);
    const res = moveDone(proj);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.closeout.worktree.action, "absent");
  });

  test("a directory at the worktree path that is not a worktree of this repository: kept", () => {
    const proj = merged();
    recordMerge(proj);
    h.git(proj.root, "worktree", "remove", proj.worktree);
    fs.mkdirSync(proj.worktree, { recursive: true });
    fs.writeFileSync(path.join(proj.worktree, "stray.txt"), "x");
    const res = moveDone(proj);
    assert.strictEqual(res.json.closeout.worktree.action, "kept", h.describe(res));
    assert.ok(fs.existsSync(path.join(proj.worktree, "stray.txt")));
  });

  test("a move to any other state runs no closeout", () => {
    const proj = h.makeProject({ state: "review" });
    const res = h.run(proj, "mission-cli.js", ["move", proj.id, "doing"]);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.closeout, undefined);
  });
});

// ─── A4 ─────────────────────────────────────────────────────────────────────

const touch = (name) => `node -e "require('fs').writeFileSync('${name}', process.cwd())"`;

group("closeout: cleanup_commands", () => {
  test("they run after the worktree step, in order, from the project root, and their output is shown", () => {
    const proj = merged();
    writeConfig(proj, {
      cleanup_commands: [
        `node -e "require('fs').writeFileSync('first.txt', String(require('fs').existsSync('.worktrees/${proj.id}')))"`,
        `node -e "console.log('cache cleared: ' + require('fs').existsSync('first.txt'))"`,
      ],
    });
    h.commitAll(proj.root, "cleanup commands");
    recordMerge(proj);
    const res = moveDone(proj, { cwd: path.join(proj.root, "scripts") });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.closeout.worktree.action, "removed");
    assert.strictEqual(fs.readFileSync(path.join(proj.root, "first.txt"), "utf8"), "false",
      "the first command ran before the worktree step, or not from the project root");
    assert.ok(/cache cleared: true/.test(res.stderr), res.stderr);
    assert.deepStrictEqual(res.json.closeout.cleanup.map((c) => c.ok), [true, true]);
    assert.strictEqual(res.stdout.trim().split("\n").length, 1, "stdout must stay one JSON object");
  });

  test("a failing command is reported, does not stop the next one, and does not fail the move", () => {
    const proj = merged();
    writeConfig(proj, { cleanup_commands: [`node -e "process.exit(7)"`, touch("after.txt")] });
    h.commitAll(proj.root, "cleanup commands");
    recordMerge(proj);
    const res = moveDone(proj);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.to, "done");
    assert.deepStrictEqual(res.json.closeout.cleanup.map((c) => c.ok), [false, true]);
    assert.strictEqual(res.json.closeout.cleanup[0].exit, 7);
    assert.ok(/failed/.test(res.stderr) && /exit 7/.test(res.stderr), res.stderr);
    assert.ok(fs.existsSync(path.join(proj.root, "after.txt")));
  });

  test("they run even when the worktree was kept", () => {
    const proj = merged();
    writeConfig(proj, { cleanup_commands: [touch("ran.txt")] });
    h.commitAll(proj.root, "cleanup commands");
    recordMerge(proj);
    fs.writeFileSync(path.join(proj.worktree, "notes.txt"), "x\n");
    const res = moveDone(proj);
    assert.strictEqual(res.json.closeout.worktree.action, "kept", h.describe(res));
    assert.ok(fs.existsSync(path.join(proj.root, "ran.txt")));
  });

  test("a malformed cleanup_commands is reported and runs nothing; the move stands", () => {
    const proj = merged();
    writeConfig(proj, { cleanup_commands: "rm -rf build" });
    h.commitAll(proj.root, "cleanup commands");
    recordMerge(proj);
    const res = moveDone(proj);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.to, "done");
    assert.ok(/cleanup_commands/.test(res.stderr), res.stderr);
    assert.deepStrictEqual(res.json.closeout.cleanup, []);
  });

  test("a list that is only an uncommitted edit is not run, and the brief says why", () => {
    const proj = merged();
    recordMerge(proj);
    writeConfig(proj, { cleanup_commands: [touch("uncommitted.txt")] });
    const res = moveDone(proj);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.deepStrictEqual(res.json.closeout.cleanup, []);
    assert.ok(!fs.existsSync(path.join(proj.root, "uncommitted.txt")), "an uncommitted command was run");
    assert.ok(/only the committed list is run/.test(res.stderr), res.stderr);
  });

  test("an uncommitted edit does not replace the committed list: the committed one runs", () => {
    const proj = merged();
    writeConfig(proj, { cleanup_commands: [touch("committed.txt")] });
    h.commitAll(proj.root, "cleanup commands");
    recordMerge(proj);
    writeConfig(proj, { cleanup_commands: [touch("swapped.txt")] });
    const res = moveDone(proj);
    assert.deepStrictEqual(res.json.closeout.cleanup.map((c) => c.ok), [true], h.describe(res));
    assert.ok(fs.existsSync(path.join(proj.root, "committed.txt")));
    assert.ok(!fs.existsSync(path.join(proj.root, "swapped.txt")));
  });

  test("a list committed only on another branch is not run", () => {
    const proj = merged();
    recordMerge(proj);
    h.git(proj.root, "checkout", "-q", "-b", "side");
    writeConfig(proj, { cleanup_commands: [touch("side.txt")] });
    h.commitAll(proj.root, "cleanup commands on a side branch");
    const res = moveDone(proj);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.deepStrictEqual(res.json.closeout.cleanup, []);
    assert.ok(!fs.existsSync(path.join(proj.root, "side.txt")));
  });

  test("none configured: none run, and the framework's template ships none", () => {
    const proj = merged();
    recordMerge(proj);
    const res = moveDone(proj);
    assert.deepStrictEqual(res.json.closeout.cleanup, []);
    const template = JSON.parse(fs.readFileSync(path.join(h.TEMPLATES, "project-config.json"), "utf8"));
    assert.strictEqual(template.cleanup_commands, undefined);
    assert.deepStrictEqual(projectConfig.getCleanupCommands(proj.root), []);
  });
});

finish();
