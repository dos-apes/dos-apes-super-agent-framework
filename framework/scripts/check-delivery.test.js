"use strict";
//
// check-delivery.test.js — M-0020 Part C: the delivery check, the done gate
// and the Stop gate.
//
//   C1  scripts/check-delivery.js: six distinct results, --wait, no log entry
//   C3  can-transition <id> done runs the live check when the base policy
//       asks for it
//   C4  the Stop gate: its trigger, and the cap of three reminders
//
// Fixtures are real git repositories with a bare repository as `origin`.
// `gh` is a stub on PATH; GitHub is never called.
//
// Run:  node framework/scripts/check-delivery.test.js
//

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const h = require("./fixtures/policy/harness.js");
const delivery = require("../lib/delivery.js");
const { MissionTracker } = require("../lib/mission-tracker.js");

const { test, group, finish } = h.suite();

const POLICY = {
  adjudication: { mode: "owner" },
  delivery: { require_pushed: true, require_ci_green: true },
};
const PUSH_ONLY = { ...POLICY, delivery: { require_pushed: true, require_ci_green: false } };
const NO_DELIVERY = { ...POLICY, delivery: { require_pushed: false, require_ci_green: false } };

const head = (proj) => h.git(proj.root, "rev-parse", proj.branch);
const push = (proj) => h.git(proj.root, "push", "-q", "-u", "origin", proj.branch);

const run = (name, conclusion = "SUCCESS", status = "COMPLETED") =>
  ({ __typename: "CheckRun", name, status, conclusion });
function pr(proj, checks, extra = {}) {
  return [{
    number: 7, url: "https://github.example/acme/widget/pull/7", state: "OPEN",
    headRefOid: head(proj), statusCheckRollup: checks, ...extra,
  }];
}
const GREEN = [run("test (ubuntu, 22)"), run("test (windows, 24)"), { __typename: "StatusContext", context: "CodeQL", state: "SUCCESS" }];

// A project whose mission branch is pushed, with `gh` answering `response`.
function delivered(options = {}, response) {
  const proj = h.makeProject({ policy: POLICY, remote: true, ...options });
  push(proj);
  proj.gh = h.installStub("gh", response === undefined ? pr(proj, GREEN) : response);
  return proj;
}

function check(proj, args = [proj.id], opts = {}) {
  return h.run(proj, "check-delivery.js", args, {
    stubs: proj.gh ? [proj.gh] : [],
    env: { DOS_APES_DELIVERY_POLL_MS: "100", ...(proj.gh ? {} : { DOS_APES_GH: "gh-is-not-installed-here" }), ...(opts.env || {}) },
  });
}

// ─── C1 ─────────────────────────────────────────────────────────────────────

group("check-delivery.js: the six results", () => {
  test("delivered: clean, pushed, a pull request, every check green — exit 0, one JSON object", () => {
    const proj = delivered();
    const res = check(proj);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.stdout.trim().split("\n").length, 1);
    assert.strictEqual(res.json.result, "delivered");
    assert.strictEqual(res.json.delivered, true);
    assert.strictEqual(res.json.id, proj.id);
    assert.strictEqual(res.json.branch, proj.branch);
    assert.strictEqual(res.json.tree_clean, true);
    assert.strictEqual(res.json.upstream, `origin/${proj.branch}`);
    assert.strictEqual(res.json.pushed, true);
    assert.strictEqual(res.json.pull_request.url, "https://github.example/acme/widget/pull/7");
    assert.strictEqual(res.json.ci.state, "green");
  });

  test("no remote: not applicable, exit 0", () => {
    const proj = h.makeProject({ policy: POLICY });
    const res = check(proj);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.result, "no-remote");
    assert.strictEqual(res.json.delivered, false);
  });

  test("not pushed: the branch is not on the remote — exit 3", () => {
    const proj = h.makeProject({ policy: POLICY, remote: true });
    proj.gh = h.installStub("gh", []);
    const res = check(proj);
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.strictEqual(res.json.result, "not-pushed");
    assert.ok(/git push/.test(res.json.reasons.join(" ")), res.stdout);
  });

  test("not pushed: commits made after the push", () => {
    const proj = delivered();
    fs.writeFileSync(path.join(proj.root, "b.txt"), "later\n");
    h.commitAll(proj.root, "later work");
    const res = check(proj);
    assert.strictEqual(res.json.result, "not-pushed");
    assert.ok(/commits to push/.test(res.json.reasons.join(" ")), res.stdout);
  });

  test("not pushed: uncommitted work, tracked or untracked", () => {
    for (const file of ["a.txt", "new-file.txt"]) {
      const proj = delivered();
      fs.writeFileSync(path.join(proj.root, file), "edited\n");
      const res = check(proj);
      assert.strictEqual(res.status, 3, h.describe(res));
      assert.strictEqual(res.json.result, "not-pushed");
      assert.strictEqual(res.json.tree_clean, false);
      assert.ok(/uncommitted/.test(res.json.reasons.join(" ")), res.stdout);
    }
  });

  test("not pushed: no pull request exists for the branch", () => {
    const proj = delivered({}, []);
    const res = check(proj);
    assert.strictEqual(res.json.result, "not-pushed");
    assert.strictEqual(res.json.pushed, true);
    assert.ok(/pull request/.test(res.json.reasons.join(" ")), res.stdout);
  });

  test("CI pending: a check has not finished — exit 3", () => {
    const proj = delivered();
    proj.gh.setResponse(pr(proj, [run("test (ubuntu, 22)"), run("test (windows, 24)", "", "IN_PROGRESS")]));
    const res = check(proj);
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.strictEqual(res.json.result, "ci-pending");
    assert.deepStrictEqual(res.json.ci.pending, ["test (windows, 24)"]);
  });

  test("CI pending: the pull request has not picked up the pushed tip yet", () => {
    const proj = delivered();
    proj.gh.setResponse(pr(proj, GREEN, { headRefOid: proj.baseSha }));
    assert.strictEqual(check(proj).json.result, "ci-pending");
  });

  test("CI failed: a failed, cancelled or timed-out check, and a failed status — exit 3", () => {
    for (const bad of [run("lint", "FAILURE"), run("lint", "CANCELLED"), run("lint", "TIMED_OUT"),
      { __typename: "StatusContext", context: "lint", state: "ERROR" }]) {
      const proj = delivered();
      proj.gh.setResponse(pr(proj, [run("test"), bad, run("slow", "", "QUEUED")]));
      const res = check(proj);
      assert.strictEqual(res.status, 3, h.describe(res));
      assert.strictEqual(res.json.result, "ci-failed", JSON.stringify(bad));
      assert.deepStrictEqual(res.json.ci.failed, ["lint"]);
    }
  });

  test("cannot verify: gh is not installed — exit 4", () => {
    const proj = h.makeProject({ policy: POLICY, remote: true });
    push(proj);
    const res = check(proj);
    assert.strictEqual(res.status, 4, h.describe(res));
    assert.strictEqual(res.json.result, "cannot-verify");
    assert.ok(/not installed/.test(res.json.reasons.join(" ")), res.stdout);
  });

  test("cannot verify: gh is not signed in", () => {
    const proj = delivered({}, { __exit: 4, __stderr: "To get started with GitHub CLI, please run:  gh auth login" });
    const res = check(proj);
    assert.strictEqual(res.status, 4, h.describe(res));
    assert.strictEqual(res.json.result, "cannot-verify");
    assert.ok(/gh auth login/.test(res.json.reasons.join(" ")), res.stdout);
  });

  test("cannot verify: the remote cannot be reached", () => {
    const proj = delivered();
    h.git(proj.root, "remote", "set-url", "origin", path.join(proj.remote, "gone"));
    proj.gh.setResponse([]);
    const res = check(proj);
    assert.strictEqual(res.json.result, "cannot-verify", h.describe(res));
  });

  test("a merged pull request at the branch tip counts as pushed after the remote branch is deleted", () => {
    const proj = delivered();
    proj.gh.setResponse(pr(proj, GREEN, { state: "MERGED" }));
    h.git(proj.root, "push", "-q", "origin", "--delete", proj.branch);
    const res = check(proj);
    assert.strictEqual(res.json.result, "delivered", h.describe(res));
    assert.strictEqual(res.json.pull_request.state, "MERGED");
  });

  test("no check reported: delivered, and the reason says so", () => {
    const proj = delivered();
    proj.gh.setResponse(pr(proj, []));
    const res = check(proj);
    assert.strictEqual(res.json.result, "delivered");
    assert.strictEqual(res.json.ci.state, "none");
    assert.ok(/no CI check/.test(res.json.reasons.join(" ")), res.stdout);
  });
});

group("check-delivery.js: arguments, --wait, and what it leaves alone", () => {
  test("with no mission ID it checks the branch the checkout is on", () => {
    const proj = delivered();
    const res = check(proj, []);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.id, null);
    assert.strictEqual(res.json.branch, proj.branch);
    assert.strictEqual(res.json.result, "delivered");
  });

  test("usage errors exit 1; an unknown mission exits 2", () => {
    const proj = delivered();
    assert.strictEqual(check(proj, ["nope"]).status, 1);
    assert.strictEqual(check(proj, [proj.id, "--wait"]).status, 1);
    assert.strictEqual(check(proj, [proj.id, "--wait", "soon"]).status, 1);
    assert.strictEqual(check(proj, [proj.id, "--surprise"]).status, 1);
    assert.strictEqual(check(proj, ["M-9999"]).status, 2);
  });

  test("--wait polls until CI finishes", () => {
    const proj = delivered();
    const pending = pr(proj, [run("test", "", "IN_PROGRESS")]);
    proj.gh.setResponse({ __sequence: [pending, pending, pr(proj, GREEN)] });
    const res = check(proj, [proj.id, "--wait", "30"]);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.result, "delivered");
    assert.strictEqual(proj.gh.calls().length, 3);
  });

  test("--wait stops at its cap and reports CI pending", () => {
    const proj = delivered();
    proj.gh.setResponse(pr(proj, [run("test", "", "IN_PROGRESS")]));
    const started = Date.now();
    const res = check(proj, [proj.id, "--wait", "1"]);
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.strictEqual(res.json.result, "ci-pending");
    assert.ok(proj.gh.calls().length >= 2, "it did not poll");
    assert.ok(Date.now() - started < 20000, "it waited far past the cap");
  });

  test("--wait does not wait on a result that will not change", () => {
    const proj = delivered();
    proj.gh.setResponse(pr(proj, [run("lint", "FAILURE")]));
    const res = check(proj, [proj.id, "--wait", "30"]);
    assert.strictEqual(res.json.result, "ci-failed");
    assert.strictEqual(proj.gh.calls().length, 1);
  });

  test("it writes no log entry and changes nothing in the work tree", () => {
    const proj = delivered();
    const before = h.git(proj.root, "status", "--porcelain");
    check(proj);
    assert.strictEqual(h.git(proj.root, "status", "--porcelain"), before);
    const logs = fs.readdirSync(path.join(proj.root, ".planning", "missions"), { recursive: true })
      .filter((f) => String(f).endsWith("verification.jsonl"));
    assert.deepStrictEqual(logs, []);
  });

  test("gh is asked for the mission branch's pull requests, open or not", () => {
    const proj = delivered();
    check(proj);
    const argv = proj.gh.calls()[0].argv;
    assert.deepStrictEqual(argv.slice(0, 6), ["pr", "list", "--head", proj.branch, "--state", "all"]);
  });
});

// ─── C3 ─────────────────────────────────────────────────────────────────────

group("the done gate runs the live check", () => {
  // A mission in review/ with nothing else between it and done.
  function inReview(policy, response) {
    const proj = h.makeProject({ policy, remote: true, state: "review" });
    new MissionTracker({ root: path.join(proj.root, ".planning", "missions") })
      .recordNoMerge(proj.id, "fixture: the delivery gate is under test");
    h.commitAll(proj.root, "record no merge");
    push(proj);
    proj.gh = h.installStub("gh", response === undefined ? pr(proj, GREEN) : response);
    return proj;
  }
  const can = (proj) => h.run(proj, "mission-cli.js", ["can-transition", proj.id, "done"],
    { stubs: proj.gh ? [proj.gh] : [], env: proj.gh ? {} : { DOS_APES_GH: "gh-is-not-installed-here" } });

  test("delivered: allowed", () => {
    const res = can(inReview(POLICY));
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.allowed, true);
  });

  test("not pushed: refused, and the reason says what is missing", () => {
    const proj = inReview(POLICY);
    fs.writeFileSync(path.join(proj.root, "b.txt"), "later\n");
    h.commitAll(proj.root, "later work");
    const res = can(proj);
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.ok(/not pushed/.test(res.json.reason) && /commits to push/.test(res.json.reason), res.json.reason);
  });

  test("CI failed and CI pending: refused when the policy requires green", () => {
    const proj = inReview(POLICY);
    proj.gh.setResponse(pr(proj, [run("lint", "FAILURE")]));
    assert.ok(/CI failed/.test(can(proj).json.reason));
    proj.gh.setResponse(pr(proj, [run("lint", "", "QUEUED")]));
    const res = can(proj);
    assert.strictEqual(res.json.allowed, false);
    assert.ok(/CI pending/.test(res.json.reason), res.json.reason);
  });

  test("require_pushed alone: a failing check does not refuse", () => {
    const proj = inReview(PUSH_ONLY);
    proj.gh.setResponse(pr(proj, [run("lint", "FAILURE")]));
    assert.strictEqual(can(proj).json.allowed, true);
  });

  test("no remote: allowed, with the reason stated", () => {
    const proj = h.makeProject({ policy: POLICY, state: "review" });
    new MissionTracker({ root: path.join(proj.root, ".planning", "missions") }).recordNoMerge(proj.id, "fixture");
    const res = can(proj);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.allowed, true);
    assert.ok(/no remote/.test(res.json.reason), res.json.reason);
  });

  test("cannot verify: refused, and the reason says how to proceed", () => {
    const proj = inReview(POLICY);
    proj.gh = null;
    const res = can(proj);
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.ok(/cannot be verified/.test(res.json.reason), res.json.reason);
    assert.ok(/gh auth login/.test(res.json.reason) && /review-policy\.json/.test(res.json.reason), res.json.reason);
  });

  test("no policy, or a policy that asks for nothing: the check does not run", () => {
    for (const policy of [null, NO_DELIVERY]) {
      const proj = inReview(policy);
      fs.writeFileSync(path.join(proj.root, "b.txt"), "later\n");
      h.commitAll(proj.root, "later work");
      const res = can(proj);
      assert.strictEqual(res.status, 0, h.describe(res));
      assert.strictEqual(res.json.reason, "ok");
      assert.strictEqual(proj.gh.calls().length, 0, "gh was called");
    }
  });

  test("a branch cannot switch the requirement off for itself", () => {
    const proj = inReview(POLICY);
    fs.writeFileSync(path.join(proj.root, ".dos-apes", "review-policy.json"), JSON.stringify(NO_DELIVERY));
    h.commitAll(proj.root, "turn the delivery gate off from the branch");
    const res = can(proj);
    assert.strictEqual(res.json.allowed, false, h.describe(res));
  });

  test("the other gates still come first: no merge record is still the refusal", () => {
    const proj = h.makeProject({ policy: POLICY, remote: true, state: "review" });
    proj.gh = h.installStub("gh", []);
    const res = can(proj);
    assert.strictEqual(res.status, 3);
    assert.ok(/merge record/.test(res.json.reason), res.json.reason);
    assert.strictEqual(proj.gh.calls().length, 0);
  });
});

// ─── C4 ─────────────────────────────────────────────────────────────────────

group("the Stop gate: when it fires", () => {
  // A mission moved to review on its own branch, the move committed.
  function atReview(options = {}) {
    const proj = h.makeProject({ policy: POLICY, remote: true, state: "review", ...options });
    proj.gh = h.installStub("gh", []);
    return proj;
  }
  const gate = (proj, extra = {}) => {
    const res = spawnSync(process.execPath, [path.join(proj.root, "scripts", "stop-delivery-gate.js")], {
      cwd: proj.root,
      input: JSON.stringify({ hook_event_name: "Stop", cwd: proj.root, stop_hook_active: false, ...extra }),
      env: { ...process.env, PATH: [proj.gh.dir, process.env.PATH].join(path.delimiter) },
      encoding: "utf8",
    });
    res.json = null;
    try { res.json = JSON.parse(res.stdout); } catch (_) { /* empty output is a pass */ }
    return res;
  };

  test("a mission in review on its branch, not pushed: the stop is held back with what to do", () => {
    const proj = atReview();
    const res = gate(proj);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.decision, "block");
    assert.ok(res.json.reason.includes(proj.id), res.json.reason);
    assert.ok(/git push/.test(res.json.reason) && /check-delivery\.js/.test(res.json.reason), res.json.reason);
    assert.ok(/reminder 1 of 3/.test(res.json.reason), res.json.reason);
  });

  test("uncommitted work, CI pending and CI failed all hold the stop back", () => {
    const dirty = atReview();
    push(dirty);
    dirty.gh.setResponse(pr(dirty, GREEN));
    fs.writeFileSync(path.join(dirty.root, "a.txt"), "edited\n");
    assert.ok(/uncommitted/.test(gate(dirty).json.reason));

    for (const [checks, word] of [[[run("t", "", "IN_PROGRESS")], /ci-pending/], [[run("t", "FAILURE")], /ci-failed/]]) {
      const proj = atReview();
      push(proj);
      proj.gh.setResponse(pr(proj, checks));
      const res = gate(proj);
      assert.strictEqual(res.json.decision, "block", h.describe(res));
      assert.ok(word.test(res.json.reason), res.json.reason);
    }
  });

  test("it holds a stop back when stop_hook_active is already true (it keeps its own count)", () => {
    const proj = atReview();
    assert.strictEqual(gate(proj, { stop_hook_active: true }).json.decision, "block");
  });

  test("an ordinary mid-mission stop passes: the mission is still in doing/", () => {
    const proj = h.makeProject({ policy: POLICY, remote: true, state: "doing" });
    proj.gh = h.installStub("gh", []);
    const res = gate(proj);
    assert.strictEqual(res.status, 0);
    assert.strictEqual(res.stdout.trim(), "");
    assert.strictEqual(proj.gh.calls().length, 0, "the live check ran on a mid-mission stop");
  });

  test("a session on the integration branch passes, whatever is in review/", () => {
    const proj = atReview({ checkout: "main" });
    assert.strictEqual(gate(proj).stdout.trim(), "");
  });

  test("a mission in review on another branch does not hold this branch's stop", () => {
    const proj = atReview();
    h.git(proj.root, "checkout", "-q", "-b", "feat/other-work");
    assert.strictEqual(gate(proj).stdout.trim(), "");
  });

  test("a merged mission passes", () => {
    const proj = atReview();
    new MissionTracker({ root: path.join(proj.root, ".planning", "missions") }).recordNoMerge(proj.id, "closed");
    assert.strictEqual(gate(proj).stdout.trim(), "");
  });

  test("delivered: passes", () => {
    const proj = atReview();
    push(proj);
    proj.gh.setResponse(pr(proj, GREEN));
    assert.strictEqual(gate(proj).stdout.trim(), "");
  });

  test("no policy, a policy that asks for nothing, no remote, and cannot-verify all pass", () => {
    for (const options of [{ policy: null }, { policy: NO_DELIVERY }, { remote: false }]) {
      const proj = atReview(options);
      assert.strictEqual(gate(proj).stdout.trim(), "", JSON.stringify(options));
    }
    const proj = atReview();
    push(proj);
    proj.gh.setResponse({ __exit: 4, __stderr: "gh auth login" });
    assert.strictEqual(gate(proj).stdout.trim(), "");
  });

  test("garbage on stdin, or a directory that is not a repository: passes, exit 0", () => {
    const proj = atReview();
    const res = spawnSync(process.execPath, [path.join(proj.root, "scripts", "stop-delivery-gate.js")],
      { cwd: proj.root, input: "not json", encoding: "utf8", env: { ...process.env, PATH: [proj.gh.dir, process.env.PATH].join(path.delimiter) } });
    assert.strictEqual(res.status, 0);
    const outside = gate(proj, { cwd: h.mkdtemp("policy-not-a-repo-") });
    assert.strictEqual(outside.status, 0);
  });
});

group("the Stop gate: at most three reminders per mission", () => {
  function atReview() {
    const proj = h.makeProject({ policy: POLICY, remote: true, state: "review" });
    proj.gh = h.installStub("gh", []);
    return proj;
  }
  const env = (proj) => ({ ...process.env, PATH: [proj.gh.dir, process.env.PATH].join(path.delimiter) });

  test("three holds, then the stop goes through with 'needs the owner', then silence", () => {
    const proj = atReview();
    const asks = [];
    for (let i = 0; i < 5; i++) asks.push(delivery.stopGate({ cwd: proj.root, env: env(proj) }));
    assert.deepStrictEqual(asks.map((a) => a.fire), [true, true, true, false, false]);
    assert.deepStrictEqual(asks.slice(0, 3).map((a) => a.attempt), [1, 2, 3]);
    assert.strictEqual(asks[3].capped, true);
    assert.ok(/needs the owner/.test(asks[3].message), asks[3].message);
    assert.strictEqual(asks[4].capped, false);
    assert.strictEqual(asks[4].message, "");
  });

  test("the fourth stop prints 'needs the owner' and does not block", () => {
    const proj = atReview();
    for (let i = 0; i < 3; i++) delivery.stopGate({ cwd: proj.root, env: env(proj) });
    const res = spawnSync(process.execPath, [path.join(proj.root, "scripts", "stop-delivery-gate.js")],
      { cwd: proj.root, input: JSON.stringify({ cwd: proj.root }), env: env(proj), encoding: "utf8" });
    assert.strictEqual(res.status, 0, h.describe(res));
    const out = JSON.parse(res.stdout);
    assert.strictEqual(out.decision, undefined, res.stdout);
    assert.ok(/needs the owner/.test(out.systemMessage), res.stdout);
    assert.ok(/needs the owner/.test(res.stderr), res.stderr);
  });

  test("the count is kept outside the work tree and is removed on delivery", () => {
    const proj = atReview();
    delivery.stopGate({ cwd: proj.root, env: env(proj) });
    assert.strictEqual(h.git(proj.root, "status", "--porcelain"), "", "the count made the tree dirty");
    const file = path.join(proj.root, ".git", "dos-apes", "delivery-stop", `${proj.id}.json`);
    assert.strictEqual(JSON.parse(fs.readFileSync(file, "utf8")).count, 1);
    push(proj);
    proj.gh.setResponse(pr(proj, GREEN));
    assert.strictEqual(delivery.stopGate({ cwd: proj.root, env: env(proj) }).fire, false);
    assert.ok(!fs.existsSync(file), "the count was not removed");
  });

  test("settings.json runs the gate on Stop, and the agy adapter asks to continue", () => {
    const settings = JSON.parse(fs.readFileSync(path.join(h.SCRIPTS, "..", "settings.json"), "utf8"));
    const commands = settings.hooks.Stop.flatMap((e) => e.hooks).map((x) => x.command).filter(Boolean);
    assert.ok(commands.some((c) => /node scripts\/stop-delivery-gate\.js/.test(c)), JSON.stringify(commands));

    const proj = atReview();
    const adapter = (extra = {}) => {
      const res = spawnSync(process.execPath,
        [path.join(proj.root, "scripts", "runtime-hook-adapter.js"), "--runtime", "agy", "--mode", "stop-review", "--deadline-ms", "20000"],
        {
          cwd: proj.root, env: env(proj), encoding: "utf8",
          input: JSON.stringify({
            hookEventName: "Stop", cwd: proj.root, workspacePaths: [proj.root], executionNum: 0,
            terminationReason: "NO_TOOL_CALL", continuationActive: false, fullyIdle: true, error: "", ...extra,
          }),
        });
      return JSON.parse(res.stdout);
    };
    const first = adapter();
    assert.strictEqual(first.decision, "continue");
    assert.ok(/check-delivery\.js/.test(first.reason), first.reason);
    // G0: agy reported continuationActive false on the stop that followed a
    // "continue", so the gate counts for itself and does not rely on it.
    assert.strictEqual(adapter({ continuationActive: true }).decision, "continue");
    assert.strictEqual(adapter().decision, "continue");
    assert.deepStrictEqual(adapter(), {}, "a fourth stop was held back");
    assert.deepStrictEqual(adapter({ terminationReason: "ERROR" }), {});
  });
});

finish();
