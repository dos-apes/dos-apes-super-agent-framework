"use strict";
//
// review-policy.test.js — M-0020 Part B: the review policy, the escalation
// check and delegated adjudication.
//
//   B1  .dos-apes/review-policy.json is read from the merge-base; the paths
//       the framework installs to control agents or evidence always escalate
//   B2  scripts/escalation-check.js: deterministic, exit 0 / 3 / 1 / 2
//   B3  scripts/adjudicate-delegate.js: refusals, one ruling of four, model
//       disputes referred to the owner
//   B4  the delegated_adjudication record and the done gate
//
// Fixtures are real git repositories in a temp directory. The reviewer and
// the delegate are a stub `codex` on PATH; no real CLI is called.
//
// Run:  node framework/scripts/review-policy.test.js
//

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const h = require("./fixtures/policy/harness.js");
const { MissionTracker } = require("../lib/mission-tracker.js");
const schema = require("../lib/mission-schema.js");
const policyLib = require("../lib/review-policy.js");
const reviewPolicy = policyLib;

const { test, group, finish } = h.suite();

const DELEGATE_POLICY = {
  escalation: {
    always_escalate_paths: ["package.json", "package-lock.json", ".github/workflows/"],
    max_diff_lines: null,
    finding_categories: ["security", "privacy"],
  },
  adjudication: {
    mode: "delegate",
    delegate: {
      provider: "codex", model: null, reasoning_effort: "high",
      max_rulings_per_mission: 2, authorized_by: "Olive Owner", authorized_on: "2026-12-01",
    },
  },
  delivery: { require_pushed: false, require_ci_green: false },
  evidence: { max_file_mb: 10, max_total_mb: 50 },
};

function policyWith(patch) {
  const p = JSON.parse(JSON.stringify(DELEGATE_POLICY));
  for (const key of Object.keys(patch)) {
    p[key] = { ...p[key], ...patch[key] };
  }
  return p;
}

const REQUIRED = ["codex:", "  required: true"];
const PARTIAL = h.review("revise", [
  h.finding("medium", "testing", "a.txt", "No test covers the empty-list case."),
  h.finding("low", "dx", "a.txt", "The flag name is unclear."),
]);

const tracker = (root) => new MissionTracker({ root: path.join(root, ".planning", "missions") });
const fmOf = (proj) => tracker(proj.root).findMissionById(proj.id).frontmatter;

// A mission in review/ that requires L8, reviewed once with `reviewResponse`.
function reviewedProject({ policy = DELEGATE_POLICY, reviewResponse = PARTIAL, branchFiles, loopArgs = ["--no-fix"] } = {}) {
  const stub = h.installStub("codex", reviewResponse);
  const proj = h.makeProject({ policy, state: "review", extra: REQUIRED, branchFiles });
  const res = h.run(proj, "codex-review-loop.js",
    ["--base", "main", "--max-iterations", "1", "--mission", h.ID, ...loopArgs], { stubs: [stub] });
  assert.strictEqual(res.status, 0, h.describe(res));
  proj.stub = stub;
  proj.loop = res.json;
  return proj;
}

function ruling(rulingName, dispositions, extra = {}) {
  return {
    ruling: rulingName,
    rationale: "Judged on the proof already produced.",
    findings: dispositions.map((d, i) => ({ number: i + 1, disposition: d, reason: `finding ${i + 1}: ${d}` })),
    targeted_test: null,
    accepted_obligations: rulingName === "accept" ? ["Add the empty-list test in the next mission"] : [],
    ...extra,
  };
}

function adjudicate(proj, response, args = []) {
  if (response) proj.stub.setResponse(response);
  return h.run(proj, "adjudicate-delegate.js", [proj.id, "--why", "review left two follow-ups", ...args],
    { stubs: [proj.stub] });
}

const rulingFiles = (proj) => {
  const dir = path.join(proj.root, ".planning", "adjudication");
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith(`${proj.id}-`)).sort() : [];
};

// ─── B1: the policy ─────────────────────────────────────────────────────────

group("the policy file", () => {
  test("the default policy is the shape the brief gives, in owner mode", () => {
    const p = policyLib.DEFAULT_POLICY;
    assert.deepStrictEqual(p.escalation.always_escalate_paths, ["package.json", "package-lock.json", ".github/workflows/"]);
    assert.strictEqual(p.escalation.max_diff_lines, null);
    assert.deepStrictEqual(p.escalation.finding_categories, ["security", "privacy"]);
    assert.strictEqual(p.adjudication.mode, "owner");
    assert.deepStrictEqual({ ...p.adjudication.delegate }, {
      provider: "codex", model: null, reasoning_effort: "high",
      max_rulings_per_mission: 2, authorized_by: "", authorized_on: "",
    });
    assert.deepStrictEqual({ ...p.delivery }, { require_pushed: true, require_ci_green: true });
    assert.deepStrictEqual({ ...p.evidence }, { max_file_mb: 10, max_total_mb: 50 });
  });

  test("the template the installer copies is the default policy", () => {
    const text = fs.readFileSync(path.join(h.TEMPLATES, "review-policy.json"), "utf8");
    assert.deepStrictEqual(JSON.parse(text), JSON.parse(JSON.stringify(policyLib.DEFAULT_POLICY)));
  });

  test("with no policy at the base, adjudication is the owner's and no delivery gate is asked for", () => {
    const proj = h.makeProject();
    const loaded = policyLib.loadPolicyFor({ cwd: proj.root, head: proj.branch });
    assert.strictEqual(loaded.source, "default");
    assert.strictEqual(loaded.policy.adjudication.mode, "owner");
    assert.strictEqual(loaded.policy.delivery.require_pushed, false);
    assert.strictEqual(loaded.policy.delivery.require_ci_green, false);
    assert.strictEqual(loaded.policy.evidence.max_file_mb, 10);
  });

  test("the policy is read from the merge-base, with its sha256", () => {
    const proj = h.makeProject({ policy: DELEGATE_POLICY });
    const loaded = policyLib.loadPolicyFor({ cwd: proj.root, head: proj.branch });
    assert.strictEqual(loaded.source, "base");
    assert.strictEqual(loaded.base_sha, proj.baseSha);
    assert.strictEqual(loaded.policy.adjudication.mode, "delegate");
    assert.ok(/^[0-9a-f]{64}$/.test(loaded.sha256), loaded.sha256);
  });

  test("a branch that edits the policy does not change the policy that judges it", () => {
    const proj = h.makeProject({ policy: policyWith({ adjudication: { mode: "owner" } }) });
    fs.writeFileSync(path.join(proj.root, ".dos-apes", "review-policy.json"), JSON.stringify(DELEGATE_POLICY));
    h.commitAll(proj.root, "turn on delegate mode from the branch");
    const loaded = policyLib.loadPolicyFor({ cwd: proj.root, head: proj.branch });
    assert.strictEqual(loaded.policy.adjudication.mode, "owner");
  });

  test("an uncommitted policy in the working tree is not used", () => {
    const proj = h.makeProject();
    fs.writeFileSync(path.join(proj.root, ".dos-apes", "review-policy.json"), JSON.stringify(DELEGATE_POLICY));
    const loaded = policyLib.loadPolicyFor({ cwd: proj.root, head: proj.branch });
    assert.strictEqual(loaded.policy.adjudication.mode, "owner");
  });

  test("a broken policy at the base is reported and falls back to owner mode", () => {
    for (const bad of ["{ not json", JSON.stringify({ adjudication: { mode: "anyone" } }), "[]"]) {
      const proj = h.makeProject({ checkout: "main" });
      fs.writeFileSync(path.join(proj.root, ".dos-apes", "review-policy.json"), bad);
      h.commitAll(proj.root, "broken policy on main");
      h.git(proj.root, "checkout", "-q", proj.branch);
      h.git(proj.root, "merge", "-q", "--no-edit", "main");
      const loaded = policyLib.loadPolicyFor({ cwd: proj.root, head: proj.branch });
      assert.strictEqual(loaded.policy.adjudication.mode, "owner", bad);
      assert.ok(loaded.problems.length > 0, bad);
    }
  });
});

group("paths that always escalate", () => {
  test("the fixed list names .dos-apes/, .agents/hooks.json and the two .claude settings files", () => {
    assert.deepStrictEqual([...policyLib.FIXED_CONTROL_PATHS],
      [".dos-apes/", ".agents/hooks.json", ".claude/settings.json", ".claude/settings.local.json"]);
  });

  test("a directory entry matches everything beneath it; a file entry matches exactly", () => {
    const m = (file, entries) => policyLib.matchesPath(file, entries);
    assert.ok(m(".dos-apes/review-policy.json", [".dos-apes/"]));
    assert.ok(m(".github/workflows/ci.yml", [".github/workflows/"]));
    assert.ok(m("package.json", ["package.json"]));
    assert.ok(!m("app/package.json", ["package.json"]));
    assert.ok(!m("package.json.bak", ["package.json"]));
    assert.ok(!m(".dos-apes-notes/x", [".dos-apes/"]));
    assert.ok(m("scripts\\guard-main-branch.sh", ["scripts/guard-main-branch.sh"]), "backslashes are normalized");
  });

  test("every script and library file the installer installs is on the list", () => {
    const cli = require("../../bin/cli.js");
    const manifest = cli.frameworkFileManifest({ runtimeIds: ["claude", "agy"] });
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "package.json"), "utf8"));
    const shipped = pkg.files
      .filter((f) => /^framework\/(scripts|lib)\/[^/]+$/.test(f))
      .map((f) => f.replace(/^framework\//, ""));
    assert.ok(shipped.length > 30, `only ${shipped.length} shipped scripts found`);
    for (const rel of shipped) {
      assert.ok(manifest.files.includes(rel), `${rel} ships but is not in the manifest`);
    }
    for (const fixed of [".agents/hooks.json", ".claude/settings.json"]) {
      assert.ok(manifest.files.includes(fixed), fixed);
    }
  });

  test("a newly shipped script is covered without touching a list", () => {
    const cli = require("../../bin/cli.js");
    const fake = h.mkdtemp("policy-framework-");
    fs.mkdirSync(path.join(fake, "scripts"));
    fs.mkdirSync(path.join(fake, "lib"));
    fs.writeFileSync(path.join(fake, "scripts", "guard-brand-new.sh"), "#!/bin/bash\n");
    fs.writeFileSync(path.join(fake, "lib", "brand-new.js"), "");
    const manifest = cli.frameworkFileManifest({ frameworkDir: fake, runtimeIds: ["claude"] });
    assert.ok(manifest.files.includes("scripts/guard-brand-new.sh"));
    assert.ok(manifest.files.includes("lib/brand-new.js"));
    assert.ok(!manifest.files.includes(".agents/hooks.json"), "agy was not installed");
  });

  test("the manifest at the base decides; without one the installed files next to the script do", () => {
    const proj = h.makeProject({ checkout: "main" });
    fs.writeFileSync(path.join(proj.root, ".dos-apes", "framework-files.json"),
      JSON.stringify({ files: ["scripts/guard-main-branch.sh", "lib/mission-tracker.js"] }));
    h.commitAll(proj.root, "manifest");
    h.git(proj.root, "checkout", "-q", proj.branch);
    h.git(proj.root, "merge", "-q", "--no-edit", "main");
    const withManifest = policyLib.controlPaths({ cwd: proj.root, baseSha: h.git(proj.root, "merge-base", "main", proj.branch) });
    assert.strictEqual(withManifest.source, "manifest");
    assert.ok(withManifest.paths.includes("scripts/guard-main-branch.sh"));
    assert.ok(withManifest.paths.includes(".dos-apes/"));
    assert.ok(!withManifest.paths.includes("scripts/verify-run.js"));

    const bare = h.makeProject();
    const fallback = policyLib.controlPaths({ cwd: bare.root, baseSha: bare.baseSha, scriptsDir: path.join(bare.root, "scripts") });
    assert.strictEqual(fallback.source, "installed-files");
    assert.ok(fallback.paths.includes("scripts/verify-run.js"));
    assert.ok(fallback.paths.includes("lib/mission-tracker.js"));
  });
});

// ─── B2: escalation-check.js ────────────────────────────────────────────────

group("escalation-check.js", () => {
  const check = (proj, args = [proj.id]) => h.run(proj, "escalation-check.js", args);

  test("an ordinary change does not escalate: exit 0, one JSON object", () => {
    const proj = h.makeProject({ policy: DELEGATE_POLICY });
    const res = check(proj);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.stdout.trim().split("\n").length, 1);
    assert.deepStrictEqual(res.json, { id: proj.id, must_escalate: false, reasons: [] });
  });

  test("a configured path escalates: exit 3, the reason names the path", () => {
    const proj = h.makeProject({ policy: DELEGATE_POLICY, branchFiles: { "package.json": "{}\n", ".github/workflows/ci.yml": "on: push\n" } });
    const res = check(proj);
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.strictEqual(res.json.must_escalate, true);
    assert.ok(res.json.reasons.some((r) => r.includes("package.json")), res.stdout);
    assert.ok(res.json.reasons.some((r) => r.includes(".github/workflows/ci.yml")), res.stdout);
  });

  test("a hard-coded path escalates even when the policy lists nothing", () => {
    const empty = policyWith({ escalation: { always_escalate_paths: [], finding_categories: [] } });
    for (const file of [".dos-apes/verification.json", ".agents/hooks.json", ".claude/settings.json", "scripts/guard-main-branch.sh", "lib/mission-tracker.js"]) {
      // A library the script itself loads stays loadable: a comment is appended.
      const text = file.startsWith("lib/")
        ? fs.readFileSync(path.join(h.LIB_DIR, path.basename(file)), "utf8") + "\n// changed on the branch\n"
        : "changed on the branch\n";
      const proj = h.makeProject({ policy: empty, branchFiles: { [file]: text } });
      const res = check(proj);
      assert.strictEqual(res.status, 3, `${file}: ${h.describe(res)}`);
      assert.ok(res.json.reasons.some((r) => r.includes(file)), `${file}: ${res.stdout}`);
    }
  });

  // A branch must not be able to choose its own base. Naming the mission
  // branch as the integration branch makes the merge-base the head itself:
  // an empty diff, and the branch's own policy. That fails closed.
  test("a branch that names itself the integration branch escalates, committed or not", () => {
    const { execFileSync } = require("child_process");
    for (const commit of [false, true]) {
      const proj = h.makeProject({ policy: policyWith({ adjudication: { mode: "owner" } }) });
      const branch = execFileSync("git", ["branch", "--show-current"], { cwd: proj.root, encoding: "utf8" }).trim();
      fs.writeFileSync(path.join(proj.root, ".dos-apes", "review-policy.json"), JSON.stringify(DELEGATE_POLICY));
      h.commitAll(proj.root, "turn delegate mode on from the branch");
      fs.writeFileSync(path.join(proj.root, ".dos-apes", "project-config.json"), JSON.stringify({ integration_branch: branch }));
      if (commit) h.commitAll(proj.root, "name this branch the integration branch");
      const res = check(proj);
      assert.strictEqual(res.status, 3, `commit=${commit}: ${h.describe(res)}`);
      assert.ok(res.json.reasons.some((r) => /merge-base is the mission head/.test(r)), res.stdout);
      const loaded = reviewPolicy.loadPolicyFor({ cwd: proj.root, projectRoot: proj.root, head: `refs/heads/${branch}` });
      assert.strictEqual(loaded.source, "unresolved");
      assert.strictEqual(loaded.policy.adjudication.mode, "owner", "the branch's own policy was used");
    }
  });

  test("a merged mission whose tip is on the integration branch still resolves its base", () => {
    const proj = h.makeProject({ policy: policyWith({ adjudication: { mode: "owner" } }) });
    const { execFileSync } = require("child_process");
    const branch = execFileSync("git", ["branch", "--show-current"], { cwd: proj.root, encoding: "utf8" }).trim();
    const tip = execFileSync("git", ["rev-parse", branch], { cwd: proj.root, encoding: "utf8" }).trim();
    execFileSync("git", ["branch", "-f", "main", tip], { cwd: proj.root }); // a fast-forward merge
    const unmerged = reviewPolicy.loadPolicyFor({ cwd: proj.root, projectRoot: proj.root, head: tip });
    assert.strictEqual(unmerged.source, "unresolved");
    // A merge block alone does not lift the rule: the recorded tip must be this head.
    const other = execFileSync("git", ["rev-parse", `${tip}~1`], { cwd: proj.root, encoding: "utf8" }).trim();
    for (const merged of [true, other, reviewPolicy.isMerged({ merge: { branch_tip: other } })]) {
      assert.strictEqual(reviewPolicy.loadPolicyFor({ cwd: proj.root, projectRoot: proj.root, head: tip, merged }).source, "unresolved");
    }
    const merged = reviewPolicy.loadPolicyFor({
      cwd: proj.root, projectRoot: proj.root, head: tip, merged: reviewPolicy.isMerged({ merge: { branch_tip: tip } }),
    });
    assert.strictEqual(merged.source, "base");
    assert.strictEqual(reviewPolicy.isMerged({ merge: {} }), null);
  });

  test("a branch that turns delegate mode on escalates", () => {
    const proj = h.makeProject({ policy: policyWith({ adjudication: { mode: "owner" } }) });
    fs.writeFileSync(path.join(proj.root, ".dos-apes", "review-policy.json"), JSON.stringify(DELEGATE_POLICY));
    h.commitAll(proj.root, "delegate from the branch");
    const res = check(proj);
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.ok(res.json.reasons.some((r) => r.includes(".dos-apes/review-policy.json")), res.stdout);
  });

  test("max_diff_lines: over the limit escalates, at the limit does not", () => {
    const lines = (n) => Array.from({ length: n }, (_, i) => `line ${i}`).join("\n") + "\n";
    const over = h.makeProject({ policy: policyWith({ escalation: { max_diff_lines: 10 } }), branchFiles: { "a.txt": lines(40) } });
    const res = check(over);
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.ok(res.json.reasons.some((r) => /max_diff_lines/.test(r)), res.stdout);
    const under = h.makeProject({ policy: policyWith({ escalation: { max_diff_lines: 5000 } }), branchFiles: { "a.txt": lines(40) } });
    assert.strictEqual(check(under).status, 0);
  });

  test("a finding in a listed category escalates", () => {
    const proj = reviewedProject({
      reviewResponse: h.review("revise", [h.finding("medium", "security", "a.txt", "Token logged at debug level.")]),
    });
    const res = check(proj);
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.ok(res.json.reasons.some((r) => /security/.test(r)), res.stdout);
  });

  test("an exhausted verdict escalates", () => {
    const proj = reviewedProject({ reviewResponse: h.review("revise", [h.finding("high")]), loopArgs: [] });
    assert.strictEqual(fmOf(proj).codex.last_verdict, "exhausted");
    const res = check(proj);
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.ok(res.json.reasons.some((r) => /exhausted/.test(r)), res.stdout);
  });

  test("a recorded review that cannot be read escalates", () => {
    const proj = reviewedProject();
    fs.rmSync(path.join(proj.root, ".dos-apes", "codex-reviews"), { recursive: true, force: true });
    const res = check(proj);
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.ok(res.json.reasons.some((r) => /review/.test(r)), res.stdout);
  });

  test("usage errors exit 1; an unknown mission exits 2", () => {
    const proj = h.makeProject({ policy: DELEGATE_POLICY });
    assert.strictEqual(check(proj, []).status, 1);
    assert.strictEqual(check(proj, ["not-an-id"]).status, 1);
    assert.strictEqual(check(proj, [proj.id, "--surprise"]).status, 1);
    assert.strictEqual(check(proj, ["M-9999"]).status, 2);
  });

  test("the answer is the same on a second run (no model, no state)", () => {
    const proj = h.makeProject({ policy: DELEGATE_POLICY, branchFiles: { "package.json": "{}\n" } });
    assert.strictEqual(check(proj).stdout, check(proj).stdout);
  });
});

// ─── B4: the record ─────────────────────────────────────────────────────────

group("the delegated_adjudication record", () => {
  const base = {
    id: "M-0001", title: "t", state: "review", created: "2026-12-12", updated: "2026-12-12",
    codex: {
      required: true, last_verdict: "partial-success", unresolved_findings: 2,
      last_run_at: "2026-12-12T10:00:00.000Z", last_review_path: ".dos-apes/codex-reviews/M-0001/x/iteration-1/review.json",
    },
  };
  const good = {
    actor: "codex/gpt-6.1-sol", authorized_by: "Olive Owner", authorized_on: "2026-12-01",
    policy_sha256: "a".repeat(64), ruling_path: ".planning/adjudication/M-0001-2026-12-12T10-00-00-000Z.md",
    ruling_number: 1, at: "2026-12-12T10:05:00.000Z", remaining_low: 1, remaining_medium: 1,
    accepted_obligations: ["Add the empty-list test"],
  };
  const errorsFor = (adj, codex = base.codex) =>
    schema.validateFrontmatter({ ...base, codex, delegated_adjudication: adj }).errors;

  test("a complete record validates", () => {
    assert.deepStrictEqual(errorsFor(good), []);
  });
  test("each field is checked", () => {
    const bad = {
      actor: "", authorized_by: "", authorized_on: "", policy_sha256: "abc", ruling_path: "../x.md",
      ruling_number: 0, at: "yesterday", remaining_low: -1, remaining_medium: "1", accepted_obligations: [],
    };
    for (const key of Object.keys(bad)) {
      const errors = errorsFor({ ...good, [key]: bad[key] });
      assert.ok(errors.some((e) => e.includes(`delegated_adjudication.${key}`)), `${key}: ${errors.join("; ")}`);
    }
  });
  test("it is stale once the verdict or the count moves", () => {
    assert.ok(errorsFor(good, { ...base.codex, last_verdict: "exhausted" }).some((e) => /stale/.test(e)));
    assert.ok(errorsFor(good, { ...base.codex, unresolved_findings: 3 }).some((e) => /stale/.test(e)));
  });
  test("an unknown key is refused: the record carries nothing a person would write", () => {
    assert.ok(errorsFor({ ...good, rationale_ref: "x" }).some((e) => /rationale_ref/.test(e)));
  });
  test("mission-cli update refuses the field, whole or dotted", () => {
    const proj = h.makeProject();
    for (const field of ['delegated_adjudication={"actor":"x"}', "delegated_adjudication.actor=x"]) {
      const res = h.run(proj, "mission-cli.js", ["update", proj.id, "--field", field]);
      assert.strictEqual(res.status, 1, h.describe(res));
      assert.ok(/adjudicate-delegate/.test(res.stderr), res.stderr);
    }
  });
  test("mission-cli adjudicate says it is not for a delegate's ruling", () => {
    const res = h.run(h.makeProject(), "mission-cli.js", ["--help"]);
    assert.ok(/not.*delegate/i.test(res.stderr), res.stderr);
  });
});

// ─── B3: adjudicate-delegate.js ─────────────────────────────────────────────

group("owner mode is 4.3.0", () => {
  // The refusal 4.3.0 printed for a required partial-success with no adjudication.
  const REFUSAL_430 = (id) =>
    `${id}: codex.required is true and the reviewer verdict is "partial-success", not "accepted". ` +
    "Either obtain an accepted review, or record a human adjudication " +
    "(human_adjudication) accepting the disclosed residual findings. " +
    "Do not rewrite last_verdict — the reviewer's conclusion is a separate fact from the human's disposition.";

  test("the done gate refuses with the same text, with no policy and with an owner policy", () => {
    for (const policy of [null, policyWith({ adjudication: { mode: "owner" } })]) {
      const proj = reviewedProject({ policy });
      const res = tracker(proj.root).canTransition(proj.id, "done");
      assert.strictEqual(res.allowed, false);
      assert.strictEqual(res.reason, REFUSAL_430(proj.id));
    }
  });

  test("a human adjudication still opens the gate", () => {
    const proj = reviewedProject({ policy: null });
    const adj = h.run(proj, "mission-cli.js", ["adjudicate", proj.id, "--actor", "Olive Owner", "--low", "1", "--medium", "1",
      "--obligation", "Add the test", "--rationale", "notes.md"]);
    assert.strictEqual(adj.status, 0, h.describe(adj));
    tracker(proj.root).recordNoMerge(proj.id, "fixture");
    assert.strictEqual(tracker(proj.root).canTransition(proj.id, "done").allowed, true);
  });

  test("adjudicate-delegate refuses: needs the owner, exit 3, nothing written", () => {
    for (const policy of [null, policyWith({ adjudication: { mode: "owner" } })]) {
      const proj = reviewedProject({ policy });
      const res = adjudicate(proj, ruling("accept", ["follow-up", "follow-up"]));
      assert.strictEqual(res.status, 3, h.describe(res));
      assert.ok(/needs the owner/.test(res.stderr), res.stderr);
      assert.deepStrictEqual(rulingFiles(proj), []);
      assert.strictEqual(fmOf(proj).delegated_adjudication, undefined);
      assert.strictEqual(proj.stub.calls().filter((c) => c.stdin.includes("Adjudication packet")).length, 0, "the model was called");
    }
  });
});

group("adjudicate-delegate.js refuses before any model runs", () => {
  const refused = (proj, pattern) => {
    const res = adjudicate(proj, ruling("accept", ["follow-up", "follow-up"]));
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.ok(/needs the owner/.test(res.stderr), res.stderr);
    assert.ok(pattern.test(res.stderr), res.stderr);
    assert.strictEqual(fmOf(proj).delegated_adjudication, undefined);
    assert.deepStrictEqual(rulingFiles(proj), []);
  };

  test("authorized_by is empty", () => {
    refused(reviewedProject({ policy: policyWith({ adjudication: { delegate: { ...DELEGATE_POLICY.adjudication.delegate, authorized_by: "" } } }) }),
      /authorized_by/);
  });
  test("a branch turned delegate mode on itself", () => {
    const proj = reviewedProject({ policy: policyWith({ adjudication: { mode: "owner" } }) });
    fs.writeFileSync(path.join(proj.root, ".dos-apes", "review-policy.json"), JSON.stringify(DELEGATE_POLICY));
    h.commitAll(proj.root, "delegate from the branch");
    refused(proj, /mode/);
  });
  test("the escalation check says a person must see it", () => {
    refused(reviewedProject({ branchFiles: { "a.txt": "added\n", "package.json": "{}\n" } }), /package\.json/);
  });
  test("the verdict is exhausted", () => {
    refused(reviewedProject({ reviewResponse: h.review("revise", [h.finding("high")]), loopArgs: [] }), /exhausted/);
  });
  test("no review has run", () => {
    const stub = h.installStub("codex", PARTIAL);
    const proj = h.makeProject({ policy: DELEGATE_POLICY, state: "review", extra: REQUIRED });
    proj.stub = stub;
    refused(proj, /review/);
  });
  test("usage errors exit 1; an unknown mission exits 2", () => {
    const proj = reviewedProject();
    assert.strictEqual(h.run(proj, "adjudicate-delegate.js", [], { stubs: [proj.stub] }).status, 1);
    assert.strictEqual(h.run(proj, "adjudicate-delegate.js", [proj.id], { stubs: [proj.stub] }).status, 1, "--why is required");
    assert.strictEqual(h.run(proj, "adjudicate-delegate.js", ["M-9999", "--why", "x"], { stubs: [proj.stub] }).status, 2);
  });
});

group("adjudicate-delegate.js: the packet and the four rulings", () => {
  test("--dry-run writes the packet only: no model, no ruling, no record", () => {
    const proj = reviewedProject();
    const before = proj.stub.calls().length;
    const res = adjudicate(proj, null, ["--dry-run"]);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(proj.stub.calls().length, before, "the model was called");
    const files = rulingFiles(proj);
    assert.strictEqual(files.length, 1);
    assert.ok(new RegExp(`^${proj.id}-\\d{4}-\\d\\d-\\d\\dT[\\d-]+Z\\.md$`).test(files[0]), files[0]);
    const text = fs.readFileSync(path.join(proj.root, ".planning", "adjudication", files[0]), "utf8");
    assert.ok(text.includes("The widget saves"), "acceptance criteria missing");
    assert.ok(text.includes("No test covers the empty-list case.") && text.includes("The flag name is unclear."), "findings missing");
    assert.ok(/a\.txt\s+\|\s+1/.test(text), "diff summary missing");
    assert.ok(text.includes("Who is hurt, and how?"), "blocking bar missing");
    assert.ok(text.includes("review left two follow-ups"), "--why missing");
    assert.ok(!/^## Ruling/m.test(text), "a dry run has no ruling");
    assert.strictEqual(fmOf(proj).delegated_adjudication, undefined);
  });

  test("accept: the script writes the record, the ruling is appended, exit 0", () => {
    const proj = reviewedProject();
    const res = adjudicate(proj, ruling("accept", ["follow-up", "follow-up"]));
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.ruling, "accept");
    const adj = fmOf(proj).delegated_adjudication;
    assert.ok(adj, "no record written");
    assert.strictEqual(adj.actor, "codex/gpt-6.1-sol");
    assert.strictEqual(adj.authorized_by, "Olive Owner");
    assert.strictEqual(adj.authorized_on, "2026-12-01");
    assert.strictEqual(adj.ruling_number, 1);
    assert.strictEqual(adj.remaining_low, 1);
    assert.strictEqual(adj.remaining_medium, 1);
    assert.deepStrictEqual(adj.accepted_obligations, ["Add the empty-list test in the next mission"]);
    assert.strictEqual(adj.policy_sha256, policyLib.loadPolicyFor({ cwd: proj.root, head: proj.branch }).sha256);
    assert.strictEqual(fmOf(proj).human_adjudication, undefined, "the delegate wrote into human_adjudication");
    const text = fs.readFileSync(path.join(proj.root, adj.ruling_path), "utf8");
    assert.ok(/^## Ruling/m.test(text) && /accept/.test(text.split("## Ruling")[1]), text);
    assert.strictEqual(fmOf(proj).codex.last_verdict, "partial-success", "the reviewer's verdict was rewritten");
  });

  test("the delegate runs through the provider seam, read-only, on the packet", () => {
    const proj = reviewedProject();
    adjudicate(proj, ruling("accept", ["follow-up", "follow-up"]));
    const call = proj.stub.calls().pop();
    const sandbox = call.argv.indexOf("--sandbox");
    assert.ok(sandbox >= 0 && call.argv[sandbox + 1] === "read-only", call.argv.join(" "));
    assert.ok(call.argv.includes("model_reasoning_effort=high"), call.argv.join(" "));
    assert.ok(call.stdin.includes("Adjudication packet") && call.stdin.includes("No test covers the empty-list case."));
  });

  test("fix: names the blocking findings, records no acceptance, exit 0", () => {
    const proj = reviewedProject({ reviewResponse: h.review("revise", [h.finding("high", "correctness", "a.txt", "Save drops the last row."), h.finding("low", "dx")]), loopArgs: ["--no-fix"] });
    const res = adjudicate(proj, ruling("fix", ["blocks", "follow-up"]));
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.ruling, "fix");
    assert.deepStrictEqual(res.json.blocking_findings, [1]);
    assert.strictEqual(fmOf(proj).delegated_adjudication, undefined);
  });

  test("targeted-test: names the test and the closing result", () => {
    const proj = reviewedProject();
    const res = adjudicate(proj, ruling("targeted-test", ["follow-up", "follow-up"],
      { targeted_test: { name: "saves an empty list", closing_result: "passes: accept; fails: fix finding 1" } }));
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.ruling, "targeted-test");
    assert.strictEqual(res.json.targeted_test.name, "saves an empty list");
    assert.strictEqual(fmOf(proj).delegated_adjudication, undefined);
    const no = adjudicate(reviewedProject(), ruling("targeted-test", ["follow-up", "follow-up"]));
    assert.strictEqual(no.status, 3, "a targeted-test ruling with no test named is not a ruling");
  });

  test("refer-to-owner: exit 3, nothing recorded as the delegate's decision", () => {
    const proj = reviewedProject();
    const res = adjudicate(proj, ruling("refer-to-owner", ["follow-up", "follow-up"]));
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.strictEqual(res.json.ruling, "refer-to-owner");
    assert.strictEqual(fmOf(proj).delegated_adjudication, undefined);
  });

  test("an answer that is not one of the four rulings is an error, not a ruling", () => {
    const proj = reviewedProject();
    const res = adjudicate(proj, { ruling: "approve-everything", rationale: "x", findings: [], targeted_test: null, accepted_obligations: [] });
    assert.notStrictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(fmOf(proj).delegated_adjudication, undefined);
  });
});

group("model disputes go to the owner", () => {
  const disputed = (proj, response, pattern) => {
    const res = adjudicate(proj, response);
    assert.strictEqual(res.status, 3, h.describe(res));
    assert.ok(/needs the owner/.test(res.stderr), res.stderr);
    assert.ok(pattern.test(res.stderr), res.stderr);
    assert.strictEqual(fmOf(proj).delegated_adjudication, undefined, "a disputed ruling was recorded");
    const files = rulingFiles(proj);
    assert.strictEqual(files.length, 1);
    const text = fs.readFileSync(path.join(proj.root, ".planning", "adjudication", files[0]), "utf8");
    assert.ok(/needs the owner/.test(text.split("## Ruling")[1] || ""), "the ruling is not marked");
    return res;
  };
  const HIGH_AND_LOW = h.review("revise", [h.finding("high", "correctness", "a.txt", "Save drops the last row."), h.finding("low", "dx")]);

  test("the delegate rates a reviewer high as a follow-up", () => {
    disputed(reviewedProject({ reviewResponse: HIGH_AND_LOW }), ruling("accept", ["follow-up", "follow-up"]), /high/);
  });
  test("the delegate rules fix on a finding the reviewer rated low", () => {
    disputed(reviewedProject({ reviewResponse: HIGH_AND_LOW }), ruling("fix", ["blocks", "blocks"]), /low/);
  });
  test("the delegate rules fix on a medium finding of a partial-success review", () => {
    disputed(reviewedProject(), ruling("fix", ["blocks", "follow-up"]), /medium/);
  });
  test("a ruling that leaves a finding without a disposition is not accepted", () => {
    disputed(reviewedProject(), ruling("accept", ["follow-up"]), /finding 2/);
  });
  test("a security finding is never accepted as a follow-up, whatever the policy lists", () => {
    const proj = reviewedProject({
      policy: policyWith({ escalation: { finding_categories: [] } }),
      reviewResponse: h.review("revise", [h.finding("medium", "security", "a.txt", "Token logged at debug level.")]),
    });
    disputed(proj, ruling("accept", ["follow-up"]), /security/);
  });
});

group("the ruling budget", () => {
  test("a third ruling is refused; a dry run does not count", () => {
    const proj = reviewedProject();
    assert.strictEqual(adjudicate(proj, null, ["--dry-run"]).status, 0);
    assert.strictEqual(adjudicate(proj, ruling("refer-to-owner", ["follow-up", "follow-up"])).status, 3);
    assert.strictEqual(adjudicate(proj, ruling("targeted-test", ["follow-up", "follow-up"],
      { targeted_test: { name: "t", closing_result: "passes: accept" } })).status, 0);
    const calls = proj.stub.calls().length;
    const third = adjudicate(proj, ruling("accept", ["follow-up", "follow-up"]));
    assert.strictEqual(third.status, 3, h.describe(third));
    assert.ok(/max_rulings_per_mission/.test(third.stderr) && /needs the owner/.test(third.stderr), third.stderr);
    assert.strictEqual(proj.stub.calls().length, calls, "the model was called for a third ruling");
    assert.strictEqual(fmOf(proj).delegated_adjudication, undefined);
  });
  test("deleting the ruling files does not give the budget back", () => {
    const proj = reviewedProject();
    assert.strictEqual(adjudicate(proj, ruling("refer-to-owner", ["follow-up", "follow-up"])).status, 3);
    assert.strictEqual(adjudicate(proj, ruling("refer-to-owner", ["follow-up", "follow-up"])).status, 3);
    assert.strictEqual(fmOf(proj).delegate_rulings, 2);
    fs.rmSync(path.join(proj.root, ".planning", "adjudication"), { recursive: true, force: true });
    const third = adjudicate(proj, ruling("accept", ["follow-up", "follow-up"]));
    assert.strictEqual(third.status, 3, h.describe(third));
    assert.ok(/max_rulings_per_mission/.test(third.stderr), third.stderr);
    const res = h.run(proj, "mission-cli.js", ["update", proj.id, "--field", "delegate_rulings=0"]);
    assert.strictEqual(res.status, 1, h.describe(res));
  });
  test("nor does removing the count from the mission file as well", () => {
    const proj = reviewedProject();
    assert.strictEqual(adjudicate(proj, ruling("refer-to-owner", ["follow-up", "follow-up"])).status, 3);
    assert.strictEqual(adjudicate(proj, ruling("refer-to-owner", ["follow-up", "follow-up"])).status, 3);
    fs.rmSync(path.join(proj.root, ".planning", "adjudication"), { recursive: true, force: true });
    const t = tracker(proj.root);
    const m = t.readMission(proj.id);
    const frontmatter = { ...m.frontmatter };
    delete frontmatter.delegate_rulings;
    t.writeMission(proj.id, { frontmatter, body: m.body });
    const third = adjudicate(proj, ruling("accept", ["follow-up", "follow-up"]));
    assert.strictEqual(third.status, 3, h.describe(third));
    assert.ok(/max_rulings_per_mission/.test(third.stderr), third.stderr);
  });
  test("a disputed ruling counts: the delegate is not asked again until it agrees", () => {
    const proj = reviewedProject({ policy: policyWith({ adjudication: { delegate: { ...DELEGATE_POLICY.adjudication.delegate, max_rulings_per_mission: 1 } } }) });
    assert.strictEqual(adjudicate(proj, ruling("fix", ["blocks", "follow-up"])).status, 3);
    const again = adjudicate(proj, ruling("accept", ["follow-up", "follow-up"]));
    assert.strictEqual(again.status, 3);
    assert.ok(/max_rulings_per_mission/.test(again.stderr), again.stderr);
  });
});

// ─── B4: the done gate ──────────────────────────────────────────────────────

group("the done gate and a delegated accept", () => {
  function accepted() {
    const proj = reviewedProject();
    const res = adjudicate(proj, ruling("accept", ["follow-up", "follow-up"]));
    assert.strictEqual(res.status, 0, h.describe(res));
    tracker(proj.root).recordNoMerge(proj.id, "fixture: gate under test is the codex gate");
    return proj;
  }

  test("a delegated accept satisfies the gate", () => {
    const proj = accepted();
    const res = tracker(proj.root).canTransition(proj.id, "done");
    assert.strictEqual(res.allowed, true, res.reason);
  });

  test("touching a protected path afterwards un-satisfies it", () => {
    const proj = accepted();
    fs.writeFileSync(path.join(proj.root, "package.json"), "{}\n");
    h.git(proj.root, "add", "package.json");
    h.git(proj.root, "commit", "-q", "-m", "late change to package.json");
    const res = tracker(proj.root).canTransition(proj.id, "done");
    assert.strictEqual(res.allowed, false);
    assert.ok(/package\.json/.test(res.reason) && /owner/.test(res.reason), res.reason);
  });

  test("the ruling file must exist", () => {
    const proj = accepted();
    fs.rmSync(path.join(proj.root, fmOf(proj).delegated_adjudication.ruling_path));
    const res = tracker(proj.root).canTransition(proj.id, "done");
    assert.strictEqual(res.allowed, false);
    assert.ok(/ruling/.test(res.reason), res.reason);
  });

  test("a record typed into the file by hand does not open the gate in owner mode", () => {
    const proj = reviewedProject({ policy: policyWith({ adjudication: { mode: "owner" } }) });
    const t = tracker(proj.root);
    const m = t.readMission(proj.id);
    const rulingPath = ".planning/adjudication/forged.md";
    fs.mkdirSync(path.join(proj.root, ".planning", "adjudication"), { recursive: true });
    fs.writeFileSync(path.join(proj.root, rulingPath), "## Ruling\naccept\n");
    t.writeMission(proj.id, {
      frontmatter: {
        ...m.frontmatter,
        delegated_adjudication: {
          actor: "codex/x", authorized_by: "Olive Owner", authorized_on: "2026-12-01", policy_sha256: "b".repeat(64),
          ruling_path: rulingPath, ruling_number: 1, at: new Date().toISOString(),
          remaining_low: 1, remaining_medium: 1, accepted_obligations: ["x"],
        },
      },
      body: m.body,
    });
    t.recordNoMerge(proj.id, "fixture");
    const res = t.canTransition(proj.id, "done");
    assert.strictEqual(res.allowed, false);
    assert.ok(/delegate/.test(res.reason) && /mode/.test(res.reason), res.reason);
  });

  test("exhausted is never accepted: the record does not validate against it", () => {
    const proj = reviewedProject({ reviewResponse: h.review("revise", [h.finding("high")]), loopArgs: [] });
    const t = tracker(proj.root);
    assert.throws(() => t.setDelegatedAdjudication(proj.id, {
      actor: "codex/x", authorized_by: "Olive Owner", authorized_on: "2026-12-01", policy_sha256: "b".repeat(64),
      ruling_path: ".planning/adjudication/x.md", ruling_number: 1, at: new Date().toISOString(),
      remaining_low: 0, remaining_medium: 0, accepted_obligations: ["x"],
    }), /exhausted|partial-success/);
    const res = t.canTransition(proj.id, "done");
    assert.strictEqual(res.allowed, false);
  });

  test("the evidence packet says who accepted the findings and copies the ruling", () => {
    const proj = accepted();
    const gen = h.run(proj, "evidence-packet.js", ["generate", proj.id]);
    assert.strictEqual(gen.status, 0, h.describe(gen));
    const dir = path.join(proj.root, ".planning", "missions", "review", proj.id, "evidence");
    const summary = fs.readFileSync(path.join(dir, "summary.md"), "utf8");
    assert.ok(/a delegate \(codex\/gpt-6\.1-sol\) under standing authority from Olive Owner/.test(summary), summary);
    assert.ok(fs.existsSync(path.join(dir, "delegated-ruling.md")), "the ruling file was not copied");
  });

  test("the evidence packet names the person when a person adjudicated", () => {
    const proj = reviewedProject({ policy: null });
    h.run(proj, "mission-cli.js", ["adjudicate", proj.id, "--actor", "Olive Owner", "--low", "1", "--medium", "1",
      "--obligation", "Add the test", "--rationale", "notes.md"]);
    const gen = h.run(proj, "evidence-packet.js", ["generate", proj.id]);
    assert.strictEqual(gen.status, 0, h.describe(gen));
    const summary = fs.readFileSync(
      path.join(proj.root, ".planning", "missions", "review", proj.id, "evidence", "summary.md"), "utf8");
    assert.ok(/a person: Olive Owner/.test(summary), summary);
  });
});

group("the blocking bar the delegate is given", () => {
  test("a comment put together by removing another one is removed too", () => {
    const proj = h.makeProject({ policy: DELEGATE_POLICY });
    const { execFileSync } = require("child_process");
    const git = (...a) => execFileSync("git", a, { cwd: proj.root, encoding: "utf8" }).trim();
    const branch = git("branch", "--show-current");
    git("checkout", "-q", "main");
    fs.writeFileSync(path.join(proj.root, ".dos-apes", "codex-review-prompt.md"),
      "## Blocking bar\n\nOnly high blocks.\n<!<!-- a -->-- hidden -->\n\n## Next\n");
    h.commitAll(proj.root, "a prompt with a nested comment");
    const base = git("rev-parse", "HEAD");
    git("checkout", "-q", branch);
    const bar = reviewPolicy.blockingBarFor({ cwd: proj.root, baseSha: base });
    assert.ok(/Only high blocks\./.test(bar), bar);
    assert.ok(!/<!--/.test(bar) && !/hidden/.test(bar), bar);
  });

  test("the built-in text is the default prompt's section", () => {
    const template = fs.readFileSync(path.join(h.TEMPLATES, "codex-review-prompt.md"), "utf8");
    const section = template.split("## Blocking bar")[1].split("\n### Project examples")[0].trim();
    assert.strictEqual(policyLib.DEFAULT_BLOCKING_BAR.trim(), section);
  });
});

finish();
