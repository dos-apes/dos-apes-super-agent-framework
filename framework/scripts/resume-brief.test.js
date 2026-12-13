"use strict";
//
// resume-brief.test.js — M-0021 Part B: mission-cli.js resume-brief <id>.
//
// The brief is a read-only statement of where an interrupted mission stands
// and which apes-build mission-mode step to continue from. Cases: clean
// mid-build, uncommitted work, a missing worktree, unpushed commits, a
// mission in review awaiting delivery, and the two refusals.
//
// Fixtures are real git repositories; `gh` is a stub on PATH.
//
// Run:  node framework/scripts/resume-brief.test.js
//

const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const h = require("./fixtures/policy/harness.js");

const { test, group, finish } = h.suite();

const GB = 1024 * 1024 * 1024;
const ENV = { DOS_APES_DISK_FREE_BYTES: String(50 * GB), DOS_APES_GH: "gh-is-not-installed-here" };
const REQUIRED = ["verification:", "  required_levels:", "    - L0", "    - L2"];

// A mission in `state` with its worktree on disk. The main checkout holds
// the mission file in `mainState` (what Step 2 commits before the worktree
// exists); the worktree's copy is the live one.
function building(options = {}) {
  const state = options.state || "doing";
  const proj = h.makeProject({ state, extra: REQUIRED.concat(options.extra || []), ...options });
  h.git(proj.root, "checkout", "-q", "main");
  const dir = path.join(proj.root, ".planning", "missions", "doing");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${proj.id}-policy.md`), h.missionText({ state: "doing", extra: REQUIRED }));
  fs.appendFileSync(path.join(proj.root, ".gitignore"), ".worktrees/\n");
  h.commitAll(proj.root, "mission on main");
  if (options.remote) h.git(proj.root, "push", "-q", "origin", "main");
  proj.worktree = path.join(proj.root, ".worktrees", proj.id);
  if (options.worktree !== false) h.git(proj.root, "worktree", "add", "-q", proj.worktree, proj.branch);
  proj.missionDir = path.join(proj.worktree, ".planning", "missions", state, proj.id);
  return proj;
}

// A runner entry the packet generator would mark verified.
function runnerEntry(proj, level, check, exitCode, at = new Date()) {
  const dir = path.join(proj.missionDir, "verification");
  fs.mkdirSync(dir, { recursive: true });
  const name = `${level}-${check}-${at.toISOString().replace(/[-:.]/g, "")}.log`;
  const body = `${check} output ${exitCode}\n`;
  fs.writeFileSync(path.join(dir, name), body);
  const entry = {
    timestamp: at.toISOString().replace(/\.\d{3}Z$/, "Z"), level, level_name: level,
    outcome: exitCode === 0 ? "pass" : "fail", duration_ms: 5, details: {}, summary: `${check} exited ${exitCode}`,
    source: "runner", check, command: "true", exit_code: exitCode,
    started_at: at.toISOString(), ended_at: at.toISOString(),
    output_path: `verification/${name}`,
    output_sha256: crypto.createHash("sha256").update(body).digest("hex"),
  };
  fs.appendFileSync(path.join(proj.missionDir, "verification.jsonl"), JSON.stringify(entry) + "\n");
}

function brief(proj, args = [proj.id], opts = {}) {
  return h.run(proj, "mission-cli.js", ["resume-brief", ...args], {
    stubs: proj.gh ? [proj.gh] : [],
    env: { ...ENV, ...(proj.gh ? { DOS_APES_GH: "" } : {}), ...(opts.env || {}) },
    cwd: opts.cwd,
  });
}

function snapshot(proj) {
  const out = [h.git(proj.root, "status", "--porcelain"), h.git(proj.root, "rev-parse", "HEAD"), h.git(proj.root, "stash", "list")];
  if (fs.existsSync(proj.worktree)) {
    out.push(h.git(proj.worktree, "status", "--porcelain", "--untracked-files=all"), h.git(proj.worktree, "rev-parse", "HEAD"));
  }
  return out.join("\n--\n");
}

// ─── Shape ──────────────────────────────────────────────────────────────────

group("resume-brief: a clean mission mid-build", () => {
  const proj = building();
  const res = brief(proj);

  test("exit 0, one JSON object on stdout, a readable summary on stderr", () => {
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.stdout.trim().split("\n").length, 1);
    assert.ok(res.json && res.json.id === proj.id, res.stdout);
    assert.ok(/Resume brief for M-0201/.test(res.stderr), res.stderr);
    assert.ok(/Next step/.test(res.stderr), res.stderr);
  });

  test("mission state and file, read from the worktree's copy", () => {
    assert.strictEqual(res.json.state, "doing");
    assert.strictEqual(res.json.mission.source, "mission-worktree");
    assert.ok(res.json.mission.file.endsWith(`.planning/missions/doing/${proj.id}-policy.md`), res.json.mission.file);
    assert.ok(res.json.mission.file.startsWith(".worktrees/"), res.json.mission.file);
  });

  test("worktree path and that it exists", () => {
    assert.strictEqual(res.json.worktree.path, `.worktrees/${proj.id}`);
    assert.strictEqual(res.json.worktree.exists, true);
    assert.strictEqual(res.json.worktree.is_worktree, true);
  });

  test("branch, HEAD, upstream and ahead/behind", () => {
    assert.strictEqual(res.json.branch.name, proj.branch);
    assert.strictEqual(res.json.branch.exists, true);
    assert.strictEqual(res.json.branch.head, h.git(proj.root, "rev-parse", proj.branch));
    assert.strictEqual(res.json.branch.upstream, null);
    assert.strictEqual(res.json.branch.ahead, null);
    assert.strictEqual(res.json.branch.behind, null);
    assert.strictEqual(res.json.branch.commits_on_branch, 1);
  });

  test("no uncommitted and no untracked files", () => {
    assert.deepStrictEqual(res.json.uncommitted, []);
    assert.deepStrictEqual(res.json.untracked, []);
  });

  test("required levels that still lack a verified pass", () => {
    assert.deepStrictEqual(res.json.verification.required_levels, ["L0", "L2"]);
    assert.deepStrictEqual(res.json.verification.lacking, ["L0", "L2"]);
  });

  test("the codex block, the delivery result and the disk result are present", () => {
    assert.strictEqual(res.json.codex, null);
    assert.strictEqual(res.json.delivery.result, "no-remote");
    assert.strictEqual(res.json.disk.result, "ok");
  });

  test("next_step is Step 4: the worktree exists and required levels are not verified", () => {
    assert.strictEqual(res.json.next_step.step, "4");
    assert.ok(/L0, L2/.test(res.json.next_step.reason), res.json.next_step.reason);
  });

  test("it is deterministic: a second run prints the same object", () => {
    const again = brief(proj);
    assert.deepStrictEqual(again.json, res.json);
  });

  test("it is read-only: nothing in either checkout changes", () => {
    const before = snapshot(proj);
    const missionFile = path.join(proj.worktree, ".planning", "missions", "doing", `${proj.id}-policy.md`);
    const bytes = fs.readFileSync(missionFile);
    brief(proj);
    brief(proj, [proj.id], { cwd: proj.worktree });
    assert.strictEqual(snapshot(proj), before);
    assert.ok(fs.readFileSync(missionFile).equals(bytes));
  });

  test("run from inside the worktree, it reports the same facts", () => {
    const inside = brief(proj, [proj.id], { cwd: proj.worktree });
    assert.strictEqual(inside.status, 0, h.describe(inside));
    assert.strictEqual(inside.json.mission.file, res.json.mission.file);
    assert.deepStrictEqual(inside.json.next_step, res.json.next_step);
  });
});

group("resume-brief: the last workpad entries", () => {
  test("the most recent entries, newest last, with their timestamps", () => {
    const proj = building();
    for (let i = 1; i <= 7; i++) {
      const r = h.run(proj, "mission-cli.js", ["workpad", proj.id, `note ${i}`], { cwd: proj.worktree });
      assert.strictEqual(r.status, 0, h.describe(r));
    }
    const res = brief(proj);
    assert.strictEqual(res.json.workpad.total, 7);
    assert.deepStrictEqual(res.json.workpad.last.map((e) => e.text), ["note 3", "note 4", "note 5", "note 6", "note 7"]);
    assert.ok(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(res.json.workpad.last[0].at), JSON.stringify(res.json.workpad.last[0]));
    assert.ok(/note 7/.test(res.stderr), res.stderr);
  });
});

// ─── The cases ──────────────────────────────────────────────────────────────

group("resume-brief: uncommitted work (the crash case)", () => {
  const proj = building();
  runnerEntry(proj, "L0", "build", 0, new Date(Date.now() - 3600 * 1000));
  fs.writeFileSync(path.join(proj.worktree, "a.txt"), "half-finished edit\n");
  fs.mkdirSync(path.join(proj.worktree, "src"));
  fs.writeFileSync(path.join(proj.worktree, "src", "new.js"), "// not committed\n");
  const res = brief(proj);

  test("modified and untracked files are listed separately", () => {
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.deepStrictEqual(res.json.uncommitted, ["a.txt"]);
    assert.ok(res.json.untracked.includes("src/new.js"), JSON.stringify(res.json.untracked));
    assert.ok(/a\.txt/.test(res.stderr) && /src\/new\.js/.test(res.stderr), res.stderr);
  });

  test("the verified result per level is reported", () => {
    const l0 = res.json.verification.levels.find((l) => l.level === "L0");
    assert.strictEqual(l0.outcome, "pass");
    assert.deepStrictEqual(res.json.verification.lacking, ["L2"]);
  });

  test("a pass that predates the uncommitted changes is named, so the check is run again", () => {
    assert.deepStrictEqual(res.json.verification.predates_uncommitted, ["L0"]);
    assert.ok(/L0/.test(res.json.next_step.actions.join(" ")), JSON.stringify(res.json.next_step));
  });

  test("next_step is Step 4, and it says to keep the uncommitted work", () => {
    assert.strictEqual(res.json.next_step.step, "4");
    assert.ok(/uncommitted/.test(res.json.next_step.reason), res.json.next_step.reason);
    assert.ok(res.json.next_step.actions.some((a) => /do not (discard|stash|reset)/i.test(a)), JSON.stringify(res.json.next_step.actions));
  });

  test("the evidence files the runner wrote do not count as a change that outdates a result", () => {
    const only = building();
    runnerEntry(only, "L0", "build", 0);
    runnerEntry(only, "L2", "unit", 0);
    const r = brief(only);
    assert.deepStrictEqual(r.json.verification.predates_uncommitted, []);
    assert.deepStrictEqual(r.json.verification.lacking, []);
  });
});

group("resume-brief: every required level verified", () => {
  test("L8 enabled and no verdict yet: next_step is Step 4.5", () => {
    const proj = building();
    runnerEntry(proj, "L0", "build", 0);
    runnerEntry(proj, "L2", "unit", 0);
    const res = brief(proj);
    assert.deepStrictEqual(res.json.verification.lacking, []);
    assert.strictEqual(res.json.next_step.step, "4.5", JSON.stringify(res.json.next_step));
  });

  test("L8 disabled: next_step is Step 5", () => {
    const proj = building();
    fs.writeFileSync(path.join(proj.worktree, ".dos-apes", "codex-review-config.json"), JSON.stringify({ enabled: false }));
    h.commitAll(proj.worktree, "turn L8 off");
    runnerEntry(proj, "L0", "build", 0);
    runnerEntry(proj, "L2", "unit", 0);
    const res = brief(proj);
    assert.strictEqual(res.json.next_step.step, "5", JSON.stringify(res.json.next_step));
  });

  test("a recorded verdict: the codex block is in the brief and next_step is Step 5", () => {
    const proj = building({ extra: ["codex:", "  last_verdict: accepted", "  unresolved_findings: 0"] });
    runnerEntry(proj, "L0", "build", 0);
    runnerEntry(proj, "L2", "unit", 0);
    const res = brief(proj);
    assert.strictEqual(res.json.codex.last_verdict, "accepted");
    assert.strictEqual(res.json.next_step.step, "5", JSON.stringify(res.json.next_step));
  });

  test("a failing level is lacking, whatever passed before it", () => {
    const proj = building();
    runnerEntry(proj, "L0", "build", 0, new Date(Date.now() - 5000));
    runnerEntry(proj, "L2", "unit", 0, new Date(Date.now() - 4000));
    runnerEntry(proj, "L2", "unit", 1, new Date(Date.now() - 3000));
    const res = brief(proj);
    assert.deepStrictEqual(res.json.verification.lacking, ["L2"]);
    assert.strictEqual(res.json.verification.levels.find((l) => l.level === "L2").outcome, "fail");
    assert.strictEqual(res.json.next_step.step, "4");
  });

  test("a hand-written pass does not count", () => {
    const proj = building();
    runnerEntry(proj, "L0", "build", 0);
    fs.appendFileSync(path.join(proj.missionDir, "verification.jsonl"),
      JSON.stringify({ timestamp: "2026-12-13T00:00:00Z", level: "L2", outcome: "pass", summary: "trust me", source: "manual" }) + "\n");
    const res = brief(proj);
    assert.deepStrictEqual(res.json.verification.lacking, ["L2"]);
  });
});

group("resume-brief: a missing worktree", () => {
  const proj = building({ worktree: false });
  const res = brief(proj);

  test("the worktree is reported missing; the mission is read from the main checkout", () => {
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.worktree.exists, false);
    assert.strictEqual(res.json.mission.source, "project-root");
    assert.strictEqual(res.json.state, "doing");
  });

  test("the branch and its commits are still reported", () => {
    assert.strictEqual(res.json.branch.exists, true);
    assert.strictEqual(res.json.branch.commits_on_branch, 1);
  });

  test("next_step is Step 3: create the worktree on the existing branch", () => {
    assert.strictEqual(res.json.next_step.step, "3");
    assert.ok(res.json.next_step.actions.some((a) => a.includes(`node scripts/mission-worktree.js create ${proj.id}`)),
      JSON.stringify(res.json.next_step.actions));
  });

  test("with too little disk space the brief says so before the worktree is created", () => {
    const low = brief(proj, [proj.id], { env: { DOS_APES_DISK_FREE_BYTES: String(GB) } });
    assert.strictEqual(low.status, 0, h.describe(low));
    assert.strictEqual(low.json.disk.result, "low");
    assert.strictEqual(low.json.next_step.step, "3");
    assert.ok(/disk/.test(low.json.next_step.reason), low.json.next_step.reason);
  });

  test("a plain directory at the worktree path is not taken for a worktree", () => {
    const stray = building({ worktree: false });
    fs.mkdirSync(stray.worktree, { recursive: true });
    fs.writeFileSync(path.join(stray.worktree, "file.txt"), "x");
    const r = brief(stray);
    assert.strictEqual(r.json.worktree.exists, true);
    assert.strictEqual(r.json.worktree.is_worktree, false);
    assert.strictEqual(r.json.next_step.step, "stop", JSON.stringify(r.json.next_step));
  });
});

group("resume-brief: unpushed commits", () => {
  const proj = building({ remote: true });
  h.git(proj.worktree, "push", "-q", "-u", "origin", proj.branch);
  fs.writeFileSync(path.join(proj.worktree, "b.txt"), "second\n");
  h.commitAll(proj.worktree, "second commit");
  fs.writeFileSync(path.join(proj.worktree, "c.txt"), "third\n");
  h.commitAll(proj.worktree, "third commit");
  proj.gh = h.installStub("gh", []);
  const res = brief(proj);

  test("upstream is named and the branch is 2 ahead, 0 behind", () => {
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.branch.upstream, `origin/${proj.branch}`);
    assert.strictEqual(res.json.branch.ahead, 2);
    assert.strictEqual(res.json.branch.behind, 0);
    assert.ok(/2 ahead/.test(res.stderr), res.stderr);
  });

  test("a branch with no upstream reports the commits no remote has", () => {
    const local = building({ remote: true });
    const r = brief(local);
    assert.strictEqual(r.json.branch.upstream, null);
    assert.strictEqual(r.json.branch.unpushed, 1);
  });

  test("still Step 4 while the mission is in doing: pushing belongs to Step 5", () => {
    assert.strictEqual(res.json.next_step.step, "4");
  });
});

group("resume-brief: a mission in review awaiting delivery", () => {
  const run = (name) => ({ __typename: "CheckRun", name, status: "COMPLETED", conclusion: "SUCCESS" });

  test("not pushed: next_step is Step 5, deliver the work", () => {
    const proj = building({ state: "review", remote: true });
    proj.gh = h.installStub("gh", []);
    const res = brief(proj);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.state, "review");
    assert.strictEqual(res.json.delivery.result, "not-pushed");
    assert.strictEqual(res.json.next_step.step, "5");
    assert.ok(/deliver/i.test(res.json.next_step.title), res.json.next_step.title);
    assert.ok(res.json.next_step.actions.some((a) => a.includes("check-delivery.js")), JSON.stringify(res.json.next_step.actions));
  });

  test("delivered: nothing is left for the builder; closeout is the owner's", () => {
    const proj = building({ state: "review", remote: true });
    h.git(proj.worktree, "push", "-q", "-u", "origin", proj.branch);
    proj.gh = h.installStub("gh", [{
      number: 7, url: "https://github.example/acme/widget/pull/7", state: "OPEN",
      headRefOid: h.git(proj.root, "rev-parse", proj.branch), statusCheckRollup: [run("test")],
    }]);
    const res = brief(proj);
    assert.strictEqual(res.json.delivery.result, "delivered", h.describe(res));
    assert.strictEqual(res.json.next_step.step, "none");
    assert.ok(/record-merge/.test(res.json.next_step.actions.join(" ")), JSON.stringify(res.json.next_step.actions));
  });

  test("cannot verify: Step 5, and it needs the owner", () => {
    const proj = building({ state: "review", remote: true });
    h.git(proj.worktree, "push", "-q", "-u", "origin", proj.branch);
    const res = brief(proj);
    assert.strictEqual(res.json.delivery.result, "cannot-verify", h.describe(res));
    assert.strictEqual(res.json.next_step.step, "5");
    assert.ok(/owner/.test(res.json.next_step.reason), res.json.next_step.reason);
  });

  test("uncommitted work in a mission that is in review is not covered by the rules: stop and report", () => {
    const proj = building({ state: "review" });
    fs.writeFileSync(path.join(proj.worktree, "a.txt"), "changed after the packet\n");
    const res = brief(proj);
    assert.strictEqual(res.json.next_step.step, "stop", JSON.stringify(res.json.next_step));
  });
});

// ─── Refusals ───────────────────────────────────────────────────────────────

group("resume-brief: refusals", () => {
  test("a mission that does not exist: exit 2", () => {
    const proj = building();
    const res = brief(proj, ["M-9999"]);
    assert.strictEqual(res.status, 2, h.describe(res));
    assert.ok(/M-9999 not found/.test(res.stderr), res.stderr);
    assert.strictEqual(res.stdout.trim(), "");
  });

  test("a mission that is not in doing/ or review/: exit 3, naming its state", () => {
    for (const state of ["todo", "done", "canceled"]) {
      const proj = h.makeProject({ state });
      const res = brief(proj);
      assert.strictEqual(res.status, 3, `${state}: ${h.describe(res)}`);
      assert.ok(new RegExp(`is in ${state}`).test(res.stderr), res.stderr);
    }
  });

  test("a missing or malformed ID, or an extra argument: exit 1", () => {
    const proj = building();
    assert.strictEqual(brief(proj, []).status, 1);
    assert.strictEqual(brief(proj, ["M-1"]).status, 1);
    assert.strictEqual(brief(proj, [proj.id, "extra"]).status, 1);
    assert.strictEqual(brief(proj, [proj.id, "--fix"]).status, 1);
  });
});

finish();
