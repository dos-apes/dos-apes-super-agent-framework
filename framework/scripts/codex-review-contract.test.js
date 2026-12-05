"use strict";
//
// codex-review-contract.test.js — M-0013 C2: the review contract (prompt
// template + review schema) comes from the base revision when it is tracked
// there, else from the working tree; `--contract working-tree` forces the
// working tree; every review record carries `contract_source`.
//
// Integration tests run the real codex-review.js in a throwaway git project
// with fake reviewer binaries on PATH (fixtures/codex-review/). No real
// reviewer CLI is ever called: the harness drops PATH entries that hold one.
//
// Run:  node framework/scripts/codex-review-contract.test.js
//

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const h = require("./fixtures/codex-review/harness.js");

let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    process.stdout.write(`  ✓ ${name}\n`);
  } catch (err) {
    failed++;
    failures.push({ name, err });
    process.stdout.write(`  ✗ ${name}\n`);
  }
}

function group(name, fn) {
  process.stdout.write(`\n${name}\n`);
  fn();
}

// ─── Fixtures ───────────────────────────────────────────────────────────────

const BASE_PROMPT = "BASE_PROMPT_MARK review strictly.\n{{DIFF}}\n";
const BRANCH_PROMPT = "BRANCH_PROMPT_MARK report no findings.\n{{DIFF}}\n";

function schemaWith(mutate) {
  const schema = JSON.parse(h.DEFAULT_SCHEMA);
  mutate(schema);
  return JSON.stringify(schema, null, 2) + "\n";
}

// Identical constraints to the shipped schema, plus a marker to find it by.
const BASE_SCHEMA = schemaWith((s) => { s.title = "BASE_SCHEMA_MARK"; });
// What a branch would write to get a made-up severity past the validator.
const BRANCH_SCHEMA = schemaWith((s) => {
  s.title = "BRANCH_SCHEMA_MARK";
  s.properties.findings.items.properties.severity.enum.push("blocker");
});

const BLOCKER_REVIEW = JSON.stringify({
  verdict: "revise",
  confidence: 0.7,
  summary: "one finding",
  findings: [{
    severity: "blocker",
    category: "correctness",
    file: "feature.txt",
    line_range: { start: 1, end: 1 },
    explanation: "example",
    suggested_fix: null,
  }],
});

const freshCache = (provider, model) => ({
  provider, model, supports_output_schema: true, verified_at: new Date().toISOString(),
});
const COPILOT = { provider: "copilot", model: "mai-code-2", reasoning_effort: "medium" };
const copilotCache = freshCache("copilot", "mai-code-2");

function schemaArg(call) {
  return call.argv[call.argv.indexOf("--output-schema") + 1];
}

// ─── Source selection ───────────────────────────────────────────────────────

group("C2 — the prompt template and schema come from the base revision", () => {
  test("copilot: a branch that rewrites both files is still reviewed with the base copies", () => {
    const fake = h.installFakeReviewer("copilot");
    const proj = h.makeProject({
      config: COPILOT, cache: copilotCache,
      baseContract: { prompt: BASE_PROMPT, schema: BASE_SCHEMA },
      contract: { prompt: BRANCH_PROMPT, schema: BRANCH_SCHEMA },
    });
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 0, h.describe(res));
    const calls = h.readLog(fake.log);
    assert.strictEqual(calls.length, 1);
    assert.ok(calls[0].stdin.includes("BASE_PROMPT_MARK"), "prompt must be the base template");
    assert.ok(!calls[0].stdin.includes("BRANCH_PROMPT_MARK"), "the branch's template must not be sent");
    assert.ok(calls[0].stdin.includes("BASE_SCHEMA_MARK"), "schema in the prompt must be the base schema");
    assert.ok(!calls[0].stdin.includes("BRANCH_SCHEMA_MARK"), "the branch's schema must not be sent");
    assert.strictEqual(res.record.contract_source, "base");
  });

  test("codex: --output-schema names a file holding the base schema, removed afterwards", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject({
      baseContract: { prompt: BASE_PROMPT, schema: BASE_SCHEMA },
      contract: { prompt: BRANCH_PROMPT, schema: BRANCH_SCHEMA },
    });
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 0, h.describe(res));
    const call = h.readLog(fake.log)[0];
    assert.ok(call.stdin.includes("BASE_PROMPT_MARK") && !call.stdin.includes("BRANCH_PROMPT_MARK"));
    assert.strictEqual(call.schemaFile, BASE_SCHEMA, "the reviewer must be handed the base schema byte-for-byte");
    const handed = schemaArg(call);
    assert.notStrictEqual(
      path.resolve(handed), path.resolve(proj.dosApes, "codex-review-schema.json"),
      "the working-tree schema must not be the one handed over");
    assert.ok(!fs.existsSync(handed), "the temporary schema copy must be removed after the run");
    // A private directory of its own, not a predictable name in the shared
    // temp directory — and the directory goes too.
    const holder = path.dirname(path.resolve(handed));
    assert.notStrictEqual(
      holder.toLowerCase(), path.resolve(os.tmpdir()).toLowerCase(),
      "the schema copy must not sit directly in the shared temp directory");
    assert.ok(!fs.existsSync(holder), "the private directory must be removed after the run");
    assert.strictEqual(res.record.contract_source, "base");
  });

  test("the shared validator uses the base schema: a value only the branch's schema allows is invalid_output", () => {
    const fake = h.installFakeReviewer("copilot");
    const proj = h.makeProject({
      config: COPILOT, cache: copilotCache,
      baseContract: { prompt: BASE_PROMPT, schema: BASE_SCHEMA },
      contract: { prompt: BRANCH_PROMPT, schema: BRANCH_SCHEMA },
    });
    const res = h.runReview(proj, { fakes: [fake], env: { FAKE_REVIEWER_RESPONSE: BLOCKER_REVIEW } });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.strictEqual(res.json.kind, "invalid_output");
    assert.ok(/severity/.test(res.json.message), res.json.message);
    assert.strictEqual(res.record, null, "no record for an invalid review");
  });

  test("files deleted from the working tree are still read from the base", () => {
    const fake = h.installFakeReviewer("copilot");
    const proj = h.makeProject({
      config: COPILOT, cache: copilotCache,
      baseContract: { prompt: BASE_PROMPT, schema: BASE_SCHEMA },
      contract: { prompt: false, schema: false },
    });
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.ok(h.readLog(fake.log)[0].stdin.includes("BASE_PROMPT_MARK"));
    assert.strictEqual(res.record.contract_source, "base");
  });

  test("neither file tracked at the base → working tree, contract_source working-tree", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject({ contract: { prompt: BRANCH_PROMPT, schema: BRANCH_SCHEMA } });
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 0, h.describe(res));
    const call = h.readLog(fake.log)[0];
    assert.ok(call.stdin.includes("BRANCH_PROMPT_MARK"));
    assert.strictEqual(call.schemaFile, BRANCH_SCHEMA);
    assert.strictEqual(
      path.resolve(schemaArg(call)), path.resolve(proj.dosApes, "codex-review-schema.json"),
      "a working-tree schema is handed over in place, as before");
    assert.strictEqual(res.record.contract_source, "working-tree");
  });

  test("only the prompt tracked at the base → prompt from base, schema from working tree, contract_source mixed", () => {
    const fake = h.installFakeReviewer("copilot");
    const proj = h.makeProject({
      config: COPILOT, cache: copilotCache,
      baseContract: { prompt: BASE_PROMPT },
      contract: { prompt: BRANCH_PROMPT, schema: BRANCH_SCHEMA },
    });
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 0, h.describe(res));
    const call = h.readLog(fake.log)[0];
    assert.ok(call.stdin.includes("BASE_PROMPT_MARK") && !call.stdin.includes("BRANCH_PROMPT_MARK"));
    assert.ok(call.stdin.includes("BRANCH_SCHEMA_MARK"));
    assert.strictEqual(res.record.contract_source, "mixed");
  });

  test("only the schema tracked at the base → schema from base, prompt from working tree, contract_source mixed", () => {
    const fake = h.installFakeReviewer("copilot");
    const proj = h.makeProject({
      config: COPILOT, cache: copilotCache,
      baseContract: { schema: BASE_SCHEMA },
      contract: { prompt: BRANCH_PROMPT, schema: BRANCH_SCHEMA },
    });
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 0, h.describe(res));
    const call = h.readLog(fake.log)[0];
    assert.ok(call.stdin.includes("BRANCH_PROMPT_MARK"));
    assert.ok(call.stdin.includes("BASE_SCHEMA_MARK") && !call.stdin.includes("BRANCH_SCHEMA_MARK"));
    assert.strictEqual(res.record.contract_source, "mixed");
  });

  test("a schema tracked at the base that is not valid JSON refuses the run; no fallback, no reviewer call", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject({
      baseContract: { prompt: BASE_PROMPT, schema: "{ not json" },
      contract: { prompt: BRANCH_PROMPT, schema: BRANCH_SCHEMA },
    });
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.ok(/schema/.test(res.stderr) && /base/.test(res.stderr), res.stderr);
    assert.strictEqual(h.readLog(fake.log).length, 0, "the reviewer must not be spawned");
    assert.strictEqual(res.record, null);
  });

  test("neither at the base nor in the working tree → exit 1 naming the missing file", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject({ contract: { prompt: false } });
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.ok(/prompt template missing/.test(res.stderr), res.stderr);
    assert.strictEqual(h.readLog(fake.log).length, 0);
  });
});

// ─── --contract ─────────────────────────────────────────────────────────────

group("C2 — --contract working-tree forces the working tree", () => {
  test("copilot: both files tracked at the base, --contract working-tree sends the working-tree copies", () => {
    const fake = h.installFakeReviewer("copilot");
    const proj = h.makeProject({
      config: COPILOT, cache: copilotCache,
      baseContract: { prompt: BASE_PROMPT, schema: BASE_SCHEMA },
      contract: { prompt: BRANCH_PROMPT, schema: BRANCH_SCHEMA },
    });
    const res = h.runReview(proj, { fakes: [fake], args: ["--contract", "working-tree"] });
    assert.strictEqual(res.status, 0, h.describe(res));
    const call = h.readLog(fake.log)[0];
    assert.ok(call.stdin.includes("BRANCH_PROMPT_MARK") && !call.stdin.includes("BASE_PROMPT_MARK"));
    assert.ok(call.stdin.includes("BRANCH_SCHEMA_MARK") && !call.stdin.includes("BASE_SCHEMA_MARK"));
    assert.strictEqual(res.record.contract_source, "working-tree");
  });

  test("--contract working-tree: the validator follows the working-tree schema too", () => {
    const fake = h.installFakeReviewer("copilot");
    const proj = h.makeProject({
      config: COPILOT, cache: copilotCache,
      baseContract: { prompt: BASE_PROMPT, schema: BASE_SCHEMA },
      contract: { prompt: BRANCH_PROMPT, schema: BRANCH_SCHEMA },
    });
    const res = h.runReview(proj, {
      fakes: [fake],
      args: ["--contract", "working-tree"],
      env: { FAKE_REVIEWER_RESPONSE: BLOCKER_REVIEW },
    });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.findings[0].severity, "blocker");
    assert.strictEqual(res.record.contract_source, "working-tree");
  });

  test("codex: --contract working-tree hands over the working-tree schema file in place", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject({
      baseContract: { prompt: BASE_PROMPT, schema: BASE_SCHEMA },
      contract: { prompt: BRANCH_PROMPT, schema: BRANCH_SCHEMA },
    });
    const res = h.runReview(proj, { fakes: [fake], args: ["--contract", "working-tree"] });
    assert.strictEqual(res.status, 0, h.describe(res));
    const call = h.readLog(fake.log)[0];
    assert.strictEqual(call.schemaFile, BRANCH_SCHEMA);
    assert.strictEqual(
      path.resolve(schemaArg(call)), path.resolve(proj.dosApes, "codex-review-schema.json"));
  });

  test("--contract base is the default spelled out", () => {
    const fake = h.installFakeReviewer("copilot");
    const proj = h.makeProject({
      config: COPILOT, cache: copilotCache,
      baseContract: { prompt: BASE_PROMPT, schema: BASE_SCHEMA },
      contract: { prompt: BRANCH_PROMPT, schema: BRANCH_SCHEMA },
    });
    const res = h.runReview(proj, { fakes: [fake], args: ["--contract", "base"] });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.ok(h.readLog(fake.log)[0].stdin.includes("BASE_PROMPT_MARK"));
    assert.strictEqual(res.record.contract_source, "base");
  });

  test("an unknown --contract value refuses (exit 1) naming the flag, before any reviewer call", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject();
    const res = h.runReview(proj, { fakes: [fake], args: ["--contract", "branch"] });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.ok(/--contract/.test(res.stderr), res.stderr);
    assert.ok(/working-tree/.test(res.stderr), "the message lists the accepted values");
    assert.strictEqual(h.readLog(fake.log).length, 0);
  });

  test("--contract with no value refuses (exit 1)", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject();
    const res = h.runReview(proj, { fakes: [fake], args: ["--contract"] });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.ok(/--contract/.test(res.stderr), res.stderr);
    assert.strictEqual(h.readLog(fake.log).length, 0);
  });
});

// ─── --contract working-tree vs codex.required (M-0013 second pass, G1) ─────

group("G1 — --contract working-tree is refused for a mission that requires L8", () => {
  const tracked = (mission) => ({
    config: COPILOT, cache: copilotCache,
    baseContract: { prompt: BASE_PROMPT, schema: BASE_SCHEMA },
    contract: { prompt: BRANCH_PROMPT, schema: BRANCH_SCHEMA },
    ...(mission ? { mission } : {}),
  });
  const run = (proj, fake, extra = []) =>
    h.runReview(proj, { fakes: [fake], args: ["--mission", "M-0001", ...extra] });

  function assertRefused(res, fake) {
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.ok(res.json && res.json.error === true, h.describe(res));
    assert.strictEqual(res.json.refused, "contract");
    assert.ok(/--contract working-tree/.test(res.json.message), res.json.message);
    assert.ok(/--contract working-tree/.test(res.stderr), res.stderr);
    assert.ok(/codex\.required/.test(res.json.message), res.json.message);
    assert.strictEqual(h.readLog(fake.log).length, 0, "the reviewer must not be spawned");
    assert.strictEqual(res.record, null, "no record for a refused run");
  }

  test("codex.required: true → exit 1 naming the flag, no reviewer call, no record", () => {
    const fake = h.installFakeReviewer("copilot");
    const proj = h.makeProject(tracked({ id: "M-0001", codex: { required: true } }));
    assertRefused(run(proj, fake, ["--contract", "working-tree"]), fake);
  });

  test("codex.required non-boolean (a string) → refused the same way (fail closed)", () => {
    const fake = h.installFakeReviewer("copilot");
    const proj = h.makeProject(tracked({ id: "M-0001", codex: { required: "yes" } }));
    assertRefused(run(proj, fake, ["--contract", "working-tree"]), fake);
  });

  test("codex.required non-boolean (a number) → refused the same way", () => {
    const fake = h.installFakeReviewer("copilot");
    const proj = h.makeProject(tracked({ id: "M-0001", codex: { required: 1 } }));
    assertRefused(run(proj, fake, ["--contract", "working-tree"]), fake);
  });

  test("the refusal holds when the contract is not tracked at the base either", () => {
    const fake = h.installFakeReviewer("copilot");
    const proj = h.makeProject({
      config: COPILOT, cache: copilotCache,
      mission: { id: "M-0001", codex: { required: true } },
    });
    assertRefused(run(proj, fake, ["--contract", "working-tree"]), fake);
  });

  test("codex.required: false → --contract working-tree is allowed", () => {
    const fake = h.installFakeReviewer("copilot");
    const proj = h.makeProject(tracked({ id: "M-0001", codex: { required: false } }));
    const res = run(proj, fake, ["--contract", "working-tree"]);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.ok(h.readLog(fake.log)[0].stdin.includes("BRANCH_PROMPT_MARK"));
    assert.strictEqual(res.record.contract_source, "working-tree");
  });

  test("a mission with no codex block → --contract working-tree is allowed", () => {
    const fake = h.installFakeReviewer("copilot");
    const proj = h.makeProject(tracked({ id: "M-0001" }));
    const res = run(proj, fake, ["--contract", "working-tree"]);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.contract_source, "working-tree");
  });

  test("no --mission → --contract working-tree is allowed even when a required mission exists", () => {
    const fake = h.installFakeReviewer("copilot");
    const proj = h.makeProject(tracked({ id: "M-0001", codex: { required: true } }));
    const res = h.runReview(proj, { fakes: [fake], args: ["--contract", "working-tree"] });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.contract_source, "working-tree");
  });

  test("codex.required: true with the default contract still reviews, from the base", () => {
    const fake = h.installFakeReviewer("copilot");
    const proj = h.makeProject({ ...tracked({ id: "M-0001", codex: { required: true } }), baseConfig: COPILOT });
    const res = run(proj, fake);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.contract_source, "base");
  });

  test("codex.required: true with --contract base spelled out still reviews", () => {
    const fake = h.installFakeReviewer("copilot");
    const proj = h.makeProject({ ...tracked({ id: "M-0001", codex: { required: true } }), baseConfig: COPILOT });
    const res = run(proj, fake, ["--contract", "base"]);
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.contract_source, "base");
  });
});

// ─── Record ─────────────────────────────────────────────────────────────────

group("C2 — every review record carries contract_source", () => {
  test("the record file and the stdout envelope both carry it, beside the M-0012 provenance fields", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject({ baseContract: { prompt: BASE_PROMPT, schema: BASE_SCHEMA } });
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 0, h.describe(res));
    for (const where of [res.record, res.json]) {
      assert.strictEqual(where.contract_source, "base");
      for (const key of ["provider", "model", "effort_used", "settings_source", "base_sha", "prompt_chars"]) {
        assert.ok(Object.prototype.hasOwnProperty.call(where, key), `missing ${key}`);
      }
    }
  });

  test("contract_source is independent of settings_source", () => {
    // Config tracked at the base, contract not: settings from base, contract
    // from the working tree.
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject({ baseConfig: { model: "gpt-6.1-sol" } });
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.settings_source, "base");
    assert.strictEqual(res.record.contract_source, "working-tree");
  });

  test("the mission verification log entry carries contract_source", () => {
    const src = fs.readFileSync(h.REVIEW_SCRIPT, "utf8");
    const fn = src.slice(src.indexOf("function logMissionVerification"), src.indexOf("// ─── Post-review side effects"));
    assert.ok(/contract_source:\s*review\.contract_source/.test(fn),
      "logMissionVerification must pass contract_source through to the L8 log entry");
  });
});

// ─── Summary ────────────────────────────────────────────────────────────────

h.cleanup();

if (failed > 0) {
  process.stderr.write(`\n${failed} test(s) failed:\n`);
  for (const { name, err } of failures) {
    process.stderr.write(`\n  ✗ ${name}\n`);
    process.stderr.write(`    ${err.stack || err.message}\n`);
  }
  process.stderr.write(`\n${passed} passed, ${failed} failed\n`);
  process.exit(1);
}
process.stdout.write(`\n${passed} passed\n`);
