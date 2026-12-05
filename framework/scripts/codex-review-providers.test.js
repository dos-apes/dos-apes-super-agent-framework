"use strict";
//
// codex-review-providers.test.js — M-0012 Phase 2 (A1–A7): the provider seam
// and the Copilot CLI adapter.
//
// Integration tests run the real codex-review.js in a throwaway git project
// with fake reviewer binaries on PATH (fixtures/codex-review/). No real
// reviewer CLI is ever called: the harness drops PATH entries that hold one.
//
// Run:  node framework/scripts/codex-review-providers.test.js
//

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const h = require("./fixtures/codex-review/harness.js");
const codexReview = require("./codex-review.js");

const FRAMEWORK_DIR = path.join(__dirname, "..");
const REPO_ROOT = path.join(FRAMEWORK_DIR, "..");

// Loaded lazily so a missing module fails the tests that need it, not the file.
function providers() {
  return require("./codex-providers.js");
}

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

const COPILOT_ARGS = (model, effort) => [
  "--model", model,
  "--reasoning-effort", effort,
  "-s",
  "--no-custom-instructions",
  "--disable-builtin-mcps",
  "--no-auto-update",
  "--no-ask-user",
  "--available-tools=",
];

const SENTENCE = "Return ONLY a single valid JSON object conforming to this schema.";

const FINDING = {
  severity: "high",
  category: "correctness",
  file: "feature.txt",
  line_range: { start: 1, end: 1 },
  explanation: "example",
  suggested_fix: null,
};
const REVISE = { verdict: "revise", confidence: 0.7, summary: "one finding", findings: [FINDING] };

const freshCache = (provider, model) => ({
  provider, model, supports_output_schema: true, verified_at: new Date().toISOString(),
});

// ─── A1 — provider selection ────────────────────────────────────────────────

group("A1 — provider is an explicit config key", () => {
  test("no provider key → codex, even when the model name looks like another vendor's", () => {
    const codex = h.installFakeReviewer("codex");
    const copilot = h.installFakeReviewer("copilot");
    const proj = h.makeProject({
      config: { model: "copilot-mai-code-2" },
      cache: freshCache("codex", "copilot-mai-code-2"),
    });
    const res = h.runReview(proj, { fakes: [codex, copilot], env: { FAKE_REVIEWER_LOG: codex.log } });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.provider, "codex", "provider must never be inferred from the model");
    const call = h.readLog(codex.log)[0];
    assert.strictEqual(call.argv[0], "exec", `the codex adapter must have built the command; got ${call.argv.join(" ")}`);
  });

  test('provider "copilot" runs the copilot binary, not codex', () => {
    const codex = h.installFakeReviewer("codex");
    const copilot = h.installFakeReviewer("copilot");
    const proj = h.makeProject({
      config: { provider: "copilot", model: "mai-code-2", reasoning_effort: "medium" },
      cache: freshCache("copilot", "mai-code-2"),
    });
    // Both fakes log to one file; the adapter-specific argv tells them apart.
    const res = h.runReview(proj, { fakes: [codex, copilot], env: { FAKE_REVIEWER_LOG: copilot.log } });
    assert.strictEqual(res.status, 0, h.describe(res));
    const calls = h.readLog(copilot.log);
    assert.strictEqual(calls.length, 1);
    assert.deepStrictEqual(calls[0].argv, COPILOT_ARGS("mai-code-2", "medium"));
    assert.strictEqual(res.record.provider, "copilot");
  });

  for (const bad of ["gemini", "Codex", "COPILOT"]) {
    test(`unknown provider "${bad}" refuses the run and names the field`, () => {
      const codex = h.installFakeReviewer("codex");
      const proj = h.makeProject({ config: { provider: bad } });
      const res = h.runReview(proj, { fakes: [codex] });
      assert.strictEqual(res.status, 1, h.describe(res));
      assert.ok(/\bprovider\b/.test(res.stderr), res.stderr);
      assert.ok(/codex/.test(res.stderr) && /copilot/.test(res.stderr),
        `the refusal must list the known providers; got: ${res.stderr}`);
      assert.strictEqual(h.readLog(codex.log).length, 0, "no reviewer may be spawned");
    });
  }
});

// ─── A2 — adapter interface ─────────────────────────────────────────────────

group("A2 — one adapter interface per provider", () => {
  test("codex-providers.js exposes codex and copilot adapters with the full interface", () => {
    const p = providers();
    assert.deepStrictEqual([...p.PROVIDER_NAMES].sort(), ["codex", "copilot"]);
    for (const name of p.PROVIDER_NAMES) {
      const a = p.getProvider(name);
      assert.ok(a, `no adapter for ${name}`);
      assert.strictEqual(a.name, name);
      assert.ok(Array.isArray(a.binaryNames) && a.binaryNames.length > 0, `${name}.binaryNames`);
      for (const fn of ["buildArgs", "preparePrompt", "readReview", "checkReady"]) {
        assert.strictEqual(typeof a[fn], "function", `${name}.${fn} must be a function`);
      }
    }
    assert.strictEqual(p.getProvider("gemini"), null);
    assert.strictEqual(p.getProvider("toString"), null, "prototype keys are not providers");
  });

  test("codex adapter: buildArgs is the pre-existing command with the prompt on stdin", () => {
    const codex = providers().getProvider("codex");
    const settings = {
      model: "gpt-6.1-sol", reasoning_effort: "high", sandbox: "read-only",
      schemaPath: "/p/.dos-apes/codex-review-schema.json", outFile: "/tmp/out.json",
    };
    assert.deepStrictEqual(codex.buildArgs(settings), [
      "exec",
      "--sandbox", "read-only",
      "--model", "gpt-6.1-sol",
      "--output-schema", "/p/.dos-apes/codex-review-schema.json",
      "--output-last-message", "/tmp/out.json",
      "--skip-git-repo-check",
      "-c", "model_reasoning_effort=high",
      "-",
    ]);
    // Downgrade retry: no effort flag at all.
    assert.ok(!codex.buildArgs({ ...settings, reasoning_effort: null })
      .some((a) => /model_reasoning_effort/.test(a)));
  });

  test("codex adapter: preparePrompt leaves the prompt untouched", () => {
    const codex = providers().getProvider("codex");
    assert.strictEqual(codex.preparePrompt("PROMPT $& {{DIFF}}", '{"type":"object"}'), "PROMPT $& {{DIFF}}");
  });

  test("codex adapter: readReview reads the --output-last-message file, not stdout", () => {
    const codex = providers().getProvider("codex");
    const dir = h.mkdtemp("codex-read-");
    const outFile = path.join(dir, "out.json");
    fs.writeFileSync(outFile, JSON.stringify(REVISE));
    const ok = codex.readReview({ stdout: "progress chatter, not json", stderr: "", status: 0, outFile });
    assert.strictEqual(ok.ok, true, JSON.stringify(ok));
    assert.deepStrictEqual(ok.data, REVISE);
    const missing = codex.readReview({ stdout: JSON.stringify(REVISE), stderr: "", status: 0,
                                       outFile: path.join(dir, "absent.json") });
    assert.strictEqual(missing.ok, false);
  });

  test("resolveBinary: on Windows a .exe wins over a .cmd shim, and only a shim needs a shell", () => {
    const { resolveBinary } = providers();
    const dir = h.mkdtemp("resolve-bin-");
    const shimOnly = path.join(dir, "shim");
    const both = path.join(dir, "both");
    fs.mkdirSync(shimOnly); fs.mkdirSync(both);
    fs.writeFileSync(path.join(shimOnly, "copilot.cmd"), "");
    fs.writeFileSync(path.join(both, "copilot.cmd"), "");
    fs.writeFileSync(path.join(both, "copilot.exe"), "");
    const win = (PATH) => resolveBinary(["copilot"], { platform: "win32", env: { PATH, PATHEXT: ".COM;.EXE;.BAT;.CMD" } });

    const exe = win(both);
    assert.strictEqual(exe.found, true);
    assert.ok(/copilot\.exe$/i.test(exe.command), exe.command);
    assert.strictEqual(exe.useShell, false);

    const shim = win(shimOnly);
    assert.ok(/copilot\.cmd$/i.test(shim.command), shim.command);
    assert.strictEqual(shim.useShell, true);

    const none = win(path.join(dir, "nowhere"));
    assert.strictEqual(none.found, false);
  });

  test("resolveBinary: on POSIX the bare name is resolved on PATH without a shell", () => {
    const { resolveBinary } = providers();
    const dir = h.mkdtemp("resolve-posix-");
    fs.writeFileSync(path.join(dir, "codex"), "");
    const r = resolveBinary(["codex"], { platform: "linux", env: { PATH: dir } });
    assert.strictEqual(r.found, true);
    assert.strictEqual(r.command, path.join(dir, "codex"));
    assert.strictEqual(r.useShell, false);
  });

  test("every module codex-review.js requires from framework/ ships in the npm package", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
    const src = fs.readFileSync(path.join(__dirname, "codex-review.js"), "utf8");
    const rel = [...src.matchAll(/require\("(\.\.?\/[^"]+)"\)/g)].map((m) => m[1]);
    assert.ok(rel.includes("./codex-providers.js"), "codex-review.js must load the adapters from codex-providers.js");
    for (const r of rel) {
      const shipped = path.posix.join("framework/scripts", r);
      assert.ok(pkg.files.includes(shipped), `${shipped} is required at runtime but missing from package.json files`);
    }
  });
});

// ─── A3 — Copilot adapter ───────────────────────────────────────────────────

group("A3 — Copilot adapter", () => {
  test("buildArgs is exactly the specified argument list", () => {
    const copilot = providers().getProvider("copilot");
    assert.deepStrictEqual(
      copilot.buildArgs({ model: "mai-code-2", reasoning_effort: "medium", sandbox: "read-only",
                          schemaPath: "/x/schema.json", outFile: "/tmp/o.json" }),
      COPILOT_ARGS("mai-code-2", "medium"));
  });

  test("preparePrompt appends the schema in a fenced json block plus the instruction sentence", () => {
    const copilot = providers().getProvider("copilot");
    const schemaText = '{\n  "type": "object"\n}\n';
    const out = copilot.preparePrompt("PROMPT BODY", schemaText);
    assert.ok(out.startsWith("PROMPT BODY"), "the prompt must come first, unmodified");
    assert.ok(out.includes("```json\n" + schemaText.trim() + "\n```"), `no fenced schema block in: ${out}`);
    assert.ok(out.trimEnd().endsWith(SENTENCE), `must end with the instruction sentence; got: ${out.slice(-120)}`);
    assert.ok(out.indexOf("```json") > out.indexOf("PROMPT BODY"));
    assert.ok(out.indexOf(SENTENCE) > out.lastIndexOf("```"));
  });

  test("readReview: the whole of stdout as JSON", () => {
    const copilot = providers().getProvider("copilot");
    const r = copilot.readReview({ stdout: "\n" + JSON.stringify(REVISE) + "\n", stderr: "", status: 0 });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.deepStrictEqual(r.data, REVISE);
  });

  test("readReview: the first fenced block when stdout is not JSON as a whole", () => {
    const copilot = providers().getProvider("copilot");
    const other = { ...REVISE, summary: "second block" };
    const stdout = [
      "Here is my review:", "",
      "```json", JSON.stringify(REVISE, null, 2), "```", "",
      "And an alternative:", "",
      "```json", JSON.stringify(other), "```",
    ].join("\n");
    const r = copilot.readReview({ stdout, stderr: "", status: 0 });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.data.summary, "one finding", "the FIRST fenced block wins");
  });

  test("readReview: a fenced block with no language tag, CRLF line endings", () => {
    const copilot = providers().getProvider("copilot");
    const stdout = ["Review:", "```", JSON.stringify(REVISE), "```", ""].join("\r\n");
    const r = copilot.readReview({ stdout, stderr: "", status: 0 });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.deepStrictEqual(r.data, REVISE);
  });

  test('readReview: first "{" to last "}" when there is no usable fenced block', () => {
    const copilot = providers().getProvider("copilot");
    const r = copilot.readReview({
      stdout: `Sure. ${JSON.stringify(REVISE)} Let me know if you need more.`, stderr: "", status: 0,
    });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.deepStrictEqual(r.data, REVISE);
  });

  test("readReview: an unparseable first fenced block falls through to the brace scan", () => {
    const copilot = providers().getProvider("copilot");
    const stdout = "```\nnot json\n```\n" + JSON.stringify(REVISE) + "\n";
    const r = copilot.readReview({ stdout, stderr: "", status: 0 });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.deepStrictEqual(r.data, REVISE);
  });

  test("readReview: nothing parseable → not ok; a JSON scalar or array is not a review", () => {
    const copilot = providers().getProvider("copilot");
    for (const stdout of ["", "I could not review this.", "42", "[1,2,3]", "{ broken", "} {"]) {
      const r = copilot.readReview({ stdout, stderr: "", status: 0 });
      assert.strictEqual(r.ok, false, `expected failure for ${JSON.stringify(stdout)}`);
      assert.ok(typeof r.message === "string" && r.message.length > 0);
    }
  });

  test("end to end: exact argv, prompt + schema + sentence on stdin, fenced reply parsed", () => {
    const copilot = h.installFakeReviewer("copilot");
    const proj = h.makeProject({
      config: { provider: "copilot", model: "mai-code-2", reasoning_effort: "medium" },
      cache: freshCache("copilot", "mai-code-2"),
      featureText: "COPILOT_DIFF_MARKER_19be & | < > ^ % ! ( )\n",
    });
    const reply = "Review follows.\n\n```json\n" + JSON.stringify(REVISE, null, 2) + "\n```\n";
    const res = h.runReview(proj, { fakes: [copilot], env: { FAKE_REVIEWER_RESPONSE: reply } });
    assert.strictEqual(res.status, 0, h.describe(res));

    const calls = h.readLog(copilot.log);
    assert.strictEqual(calls.length, 1);
    assert.deepStrictEqual(calls[0].argv, COPILOT_ARGS("mai-code-2", "medium"));
    const stdin = calls[0].stdin;
    assert.ok(stdin.includes("COPILOT_DIFF_MARKER_19be & | < > ^ % ! ( )"), "diff must be on stdin, byte-exact");
    assert.ok(stdin.includes("```json\n" + h.DEFAULT_SCHEMA.trim() + "\n```"), "schema must be embedded, fenced");
    assert.ok(stdin.trimEnd().endsWith(SENTENCE));

    assert.strictEqual(res.record.verdict, "revise");
    assert.deepStrictEqual(res.record.findings, [FINDING]);
  });

  test("end to end: an unparseable reply → kind invalid_output, one invocation", () => {
    const copilot = h.installFakeReviewer("copilot");
    const proj = h.makeProject({
      config: { provider: "copilot", model: "mai-code-2" },
      cache: freshCache("copilot", "mai-code-2"),
    });
    const res = h.runReview(proj, {
      fakes: [copilot], env: { FAKE_REVIEWER_RESPONSE: "I was unable to produce a review." },
    });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.strictEqual(res.json && res.json.kind, "invalid_output", h.describe(res));
    assert.strictEqual(h.readLog(copilot.log).length, 1);
    assert.strictEqual(res.record, null);
  });

  test("copilot is never retried without its effort (the retry is codex's flag only)", () => {
    const copilot = h.installFakeReviewer("copilot");
    const proj = h.makeProject({
      config: { provider: "copilot", model: "mai-code-2" },
      cache: freshCache("copilot", "mai-code-2"),
    });
    const res = h.runReview(proj, {
      fakes: [copilot],
      env: { FAKE_REVIEWER_MODE: "exit", FAKE_REVIEWER_EXIT: "2",
             FAKE_REVIEWER_STDERR: "error: unknown option model_reasoning_effort" },
    });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.strictEqual(res.json && res.json.kind, "nonzero_exit", h.describe(res));
    assert.strictEqual(h.readLog(copilot.log).length, 1);
  });
});

// ─── A4 — shared validator ──────────────────────────────────────────────────

group("A4 — one validator for every provider", () => {
  const schema = JSON.parse(h.DEFAULT_SCHEMA);
  const validate = (data) => codexReview.validateReview(data, schema);

  test("validateReview is exported; a conforming review passes", () => {
    assert.strictEqual(typeof codexReview.validateReview, "function");
    assert.strictEqual(validate(REVISE), null);
    assert.strictEqual(validate({ verdict: "accept", confidence: 1, summary: "ok", findings: [] }), null);
  });

  test("each missing top-level key is reported by name", () => {
    for (const key of ["verdict", "confidence", "summary", "findings"]) {
      const data = { ...REVISE };
      delete data[key];
      const msg = validate(data);
      assert.ok(msg && msg.includes(`'${key}'`), `expected a message naming '${key}'; got: ${msg}`);
    }
  });

  test("verdict must be accept, revise or reject", () => {
    for (const v of ["approve", "ACCEPT", "", null, 1]) {
      assert.ok(/verdict/.test(validate({ ...REVISE, verdict: v }) || ""), `verdict ${JSON.stringify(v)} must fail`);
    }
    for (const v of ["accept", "revise", "reject"]) {
      assert.strictEqual(validate({ ...REVISE, verdict: v }), null);
    }
  });

  test("findings must be an array", () => {
    assert.ok(/findings/.test(validate({ ...REVISE, findings: { 0: FINDING } }) || ""));
    assert.ok(/findings/.test(validate({ ...REVISE, findings: "none" }) || ""));
  });

  test("each finding must carry every key the schema requires", () => {
    const required = schema.properties.findings.items.required;
    assert.ok(required.length >= 6, "fixture schema must declare per-finding required keys");
    for (const key of required) {
      const f = { ...FINDING };
      delete f[key];
      const msg = validate({ ...REVISE, findings: [FINDING, f] });
      assert.ok(msg && msg.includes(`'${key}'`) && /findings\[1\]/.test(msg),
        `expected findings[1] / '${key}' in: ${msg}`);
    }
    assert.ok(/findings\[0\]/.test(validate({ ...REVISE, findings: ["oops"] }) || ""));
    assert.ok(/findings\[0\]/.test(validate({ ...REVISE, findings: [null] }) || ""));
  });

  test("a non-object review fails", () => {
    for (const d of [null, 7, "x", [REVISE]]) assert.ok(validate(d));
  });

  test("codex: an out-of-enum verdict → invalid_output, no retry, no record", () => {
    const codex = h.installFakeReviewer("codex");
    const proj = h.makeProject();
    const res = h.runReview(proj, {
      fakes: [codex], env: { FAKE_REVIEWER_RESPONSE: JSON.stringify({ ...REVISE, verdict: "wibble" }) },
    });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.strictEqual(res.json && res.json.kind, "invalid_output", h.describe(res));
    assert.ok(/verdict/.test(res.json.message), res.json.message);
    assert.strictEqual(h.readLog(codex.log).length, 1, "validation failure must not trigger a retry");
    assert.strictEqual(res.record, null);
  });

  test("copilot: a finding missing a required key → invalid_output, no retry, no record", () => {
    const copilot = h.installFakeReviewer("copilot");
    const proj = h.makeProject({
      config: { provider: "copilot", model: "mai-code-2" },
      cache: freshCache("copilot", "mai-code-2"),
    });
    const bad = { ...FINDING };
    delete bad.line_range;
    const res = h.runReview(proj, {
      fakes: [copilot], env: { FAKE_REVIEWER_RESPONSE: JSON.stringify({ ...REVISE, findings: [bad] }) },
    });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.strictEqual(res.json && res.json.kind, "invalid_output", h.describe(res));
    assert.ok(/line_range/.test(res.json.message), res.json.message);
    assert.strictEqual(h.readLog(copilot.log).length, 1);
    assert.strictEqual(res.record, null);
  });
});

// ─── F1 — the validator enforces values, not just presence ─────────────────

group("F1 — validateReview enforces the schema's value constraints", () => {
  const schema = JSON.parse(h.DEFAULT_SCHEMA);
  const validate = (data, sch = schema) => codexReview.validateReview(data, sch);
  const withFinding = (patch) => ({ ...REVISE, findings: [FINDING, { ...FINDING, ...patch }] });

  // name, review, text the message must contain
  const VIOLATIONS = [
    ['severity "HIGH" (enum is case-sensitive)', withFinding({ severity: "HIGH" }), "findings[1].severity"],
    ['severity "blocker" (not in the enum)', withFinding({ severity: "blocker" }), "findings[1].severity"],
    ["category outside the enum", withFinding({ category: "style" }), "findings[1].category"],
    ["confidence as a string", { ...REVISE, confidence: "0.7" }, "confidence"],
    ["confidence above the maximum", { ...REVISE, confidence: 1.5 }, "confidence"],
    ["confidence below the minimum", { ...REVISE, confidence: -0.1 }, "confidence"],
    ["non-string summary", { ...REVISE, summary: { text: "x" } }, "summary"],
    ["line_range.start as a string", withFinding({ line_range: { start: "1", end: 2 } }), "findings[1].line_range.start"],
    ["line_range.end not an integer", withFinding({ line_range: { start: 1, end: 2.5 } }), "findings[1].line_range.end"],
    ["line_range.start below the minimum", withFinding({ line_range: { start: 0, end: 2 } }), "findings[1].line_range.start"],
    ["line_range missing end", withFinding({ line_range: { start: 1 } }), "findings[1].line_range"],
    ["line_range not an object", withFinding({ line_range: "1-2" }), "findings[1].line_range"],
    ["line_range.start > line_range.end", withFinding({ line_range: { start: 9, end: 3 } }), "findings[1].line_range"],
    ["non-string file", withFinding({ file: 7 }), "findings[1].file"],
    ["suggested_fix of a type outside string|null", withFinding({ suggested_fix: 5 }), "findings[1].suggested_fix"],
  ];

  for (const [name, review, where] of VIOLATIONS) {
    test(`rejects ${name}`, () => {
      const msg = validate(review);
      assert.ok(typeof msg === "string" && msg.length > 0, "expected a violation message, got null");
      assert.ok(msg.includes(where), `message must name ${where}; got: ${msg}`);
    });
  }

  test("a fully valid review passes, including null suggested_fix and start == end", () => {
    assert.strictEqual(validate(REVISE), null);
    assert.strictEqual(validate({ verdict: "accept", confidence: 0, summary: "", findings: [] }), null);
    assert.strictEqual(validate({ verdict: "reject", confidence: 1, summary: "s", findings: [
      { ...FINDING, severity: "critical", suggested_fix: "do x", line_range: { start: 3, end: 40 } },
    ] }), null);
  });

  test("constraints come from the schema file, not from constants in the runner", () => {
    const custom = JSON.parse(h.DEFAULT_SCHEMA);
    custom.properties.findings.items.properties.severity.enum = ["blocker", "nit"];
    custom.properties.confidence.maximum = 100;
    assert.strictEqual(validate({ ...withFinding({ severity: "blocker" }), findings: [{ ...FINDING, severity: "blocker" }], confidence: 55 }, custom), null);
    assert.ok(validate(REVISE, custom).includes("findings[0].severity"), "'high' is not in the custom enum");
  });

  test("unknown schema keywords are ignored", () => {
    const custom = JSON.parse(h.DEFAULT_SCHEMA);
    custom.properties.summary.pattern = "^never-matches$";
    custom.properties.summary.maxLength = 1;
    custom.properties.findings.maxItems = 0;
    custom["x-vendor"] = { anything: true };
    assert.strictEqual(validate(REVISE, custom), null);
    // additionalProperties is not one of the enforced keywords either.
    assert.strictEqual(validate({ ...REVISE, extra: 1 }, custom), null);
  });

  test("a schema that declares nothing still gets the built-in floor (keys, verdict, findings array)", () => {
    const bare = { type: "object" };
    assert.strictEqual(validate(REVISE, bare), null);
    assert.ok(validate({ ...REVISE, verdict: "wibble" }, bare));
    assert.ok(validate({ ...REVISE, findings: {} }, bare));
    assert.ok(/line_range/.test(validate(withFinding({ line_range: { start: 9, end: 3 } }), bare) || ""),
      "start <= end holds whatever the schema says");
  });

  const END_TO_END = [
    ['severity "HIGH"', withFinding({ severity: "HIGH" }), /severity/],
    ["confidence as a string", { ...REVISE, confidence: "0.7" }, /confidence/],
    ["start > end", withFinding({ line_range: { start: 9, end: 3 } }), /line_range/],
  ];
  const PROVIDER_SETUP = {
    codex: () => ({}),
    copilot: () => ({ config: { provider: "copilot", model: "mai-code-2" }, cache: freshCache("copilot", "mai-code-2") }),
  };

  for (const provider of ["codex", "copilot"]) {
    for (const [name, review, re] of END_TO_END) {
      test(`${provider}: ${name} → invalid_output, one invocation, no record`, () => {
        const fake = h.installFakeReviewer(provider);
        const proj = h.makeProject(PROVIDER_SETUP[provider]());
        const res = h.runReview(proj, { fakes: [fake], env: { FAKE_REVIEWER_RESPONSE: JSON.stringify(review) } });
        assert.strictEqual(res.status, 1, h.describe(res));
        assert.strictEqual(res.json && res.json.kind, "invalid_output", h.describe(res));
        assert.ok(re.test(res.json.message), res.json.message);
        assert.strictEqual(h.readLog(fake.log).length, 1, "a validation failure must not be retried");
        assert.strictEqual(res.record, null, "no record for an invalid review");
      });
    }

    test(`${provider}: a fully valid review with findings still passes`, () => {
      const fake = h.installFakeReviewer(provider);
      const proj = h.makeProject(PROVIDER_SETUP[provider]());
      const res = h.runReview(proj, { fakes: [fake], env: { FAKE_REVIEWER_RESPONSE: JSON.stringify(REVISE) } });
      assert.strictEqual(res.status, 0, h.describe(res));
      assert.strictEqual(res.record.verdict, "revise");
      assert.deepStrictEqual(res.record.findings, [FINDING]);
      assert.strictEqual(res.record.provider, provider);
    });
  }
});

// ─── A5 — readiness per provider ────────────────────────────────────────────

group("A5 — readiness check per provider, cache keyed by provider+model", () => {
  const cachePath = (proj) => path.join(proj.dosApes, "codex-capabilities.json");
  const copilotConfig = { provider: "copilot", model: "mai-code-2" };

  test("copilot with no cache: --version is probed, then the cache is written for provider+model", () => {
    const copilot = h.installFakeReviewer("copilot");
    const proj = h.makeProject({ config: copilotConfig, cache: false });
    const res = h.runReview(proj, { fakes: [copilot] });
    assert.strictEqual(res.status, 0, h.describe(res));
    const calls = h.readLog(copilot.log);
    assert.deepStrictEqual(calls.map((c) => c.argv[0]), ["--version", "--model"],
      "one --version probe, then the review");
    const cache = JSON.parse(fs.readFileSync(cachePath(proj), "utf8"));
    assert.strictEqual(cache.provider, "copilot");
    assert.strictEqual(cache.model, "mai-code-2");
    assert.ok(Number.isFinite(Date.parse(cache.verified_at)));
  });

  test("copilot with a fresh cache for the same provider+model: no probe", () => {
    const copilot = h.installFakeReviewer("copilot");
    const proj = h.makeProject({ config: copilotConfig, cache: freshCache("copilot", "mai-code-2") });
    const res = h.runReview(proj, { fakes: [copilot] });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.deepStrictEqual(h.readLog(copilot.log).map((c) => c.argv[0]), ["--model"]);
  });

  test("a codex cache entry for the same model does not satisfy copilot", () => {
    const copilot = h.installFakeReviewer("copilot");
    const proj = h.makeProject({ config: copilotConfig, cache: freshCache("codex", "mai-code-2") });
    const res = h.runReview(proj, { fakes: [copilot] });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(h.readLog(copilot.log)[0].argv[0], "--version", "the cache must be keyed by provider too");
  });

  test("a copilot cache entry for another model does not satisfy this model", () => {
    const copilot = h.installFakeReviewer("copilot");
    const proj = h.makeProject({ config: copilotConfig, cache: freshCache("copilot", "other-model") });
    const res = h.runReview(proj, { fakes: [copilot] });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(h.readLog(copilot.log)[0].argv[0], "--version");
  });

  test("a copilot cache entry does not satisfy codex", () => {
    const codex = h.installFakeReviewer("codex");
    // codex-check.js is not installed in the fixture, so a cache miss skips.
    const proj = h.makeProject({ config: { model: "mai-code-2" }, cache: freshCache("copilot", "mai-code-2") });
    const res = h.runReview(proj, { fakes: [codex] });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.skipped, true, h.describe(res));
    assert.strictEqual(h.readLog(codex.log).length, 0);
  });

  test("a pre-M-0012 cache entry (no provider key) still satisfies codex", () => {
    const codex = h.installFakeReviewer("codex");
    const proj = h.makeProject({
      cache: { model: "gpt-6.1-sol", supports_output_schema: true, verified_at: new Date().toISOString() },
    });
    const res = h.runReview(proj, { fakes: [codex] });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.verdict, "accept", h.describe(res));
  });

  test("copilot --version failing → skipped (fail-open), no review, no cache", () => {
    const copilot = h.installFakeReviewer("copilot");
    const proj = h.makeProject({ config: copilotConfig, cache: false });
    const res = h.runReview(proj, { fakes: [copilot], env: { FAKE_REVIEWER_MODE: "version-fail" } });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.skipped, true, h.describe(res));
    assert.ok(/copilot/.test(res.json.reason), res.json.reason);
    assert.deepStrictEqual(h.readLog(copilot.log).map((c) => c.argv[0]), ["--version"]);
    assert.ok(!fs.existsSync(cachePath(proj)), "a failed probe must not be cached");
  });

  test("copilot binary missing → skipped with a reason naming copilot", () => {
    const proj = h.makeProject({ config: copilotConfig, cache: false });
    const res = h.runReview(proj, { fakes: [] });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.json.skipped, true, h.describe(res));
    assert.ok(/copilot/.test(res.json.reason), res.json.reason);
  });

  // codex keeps codex-check.js. It now stamps its cache entry with the
  // provider, checks the model it is told to, and refuses a model that is not
  // a plain token before the value can reach a shell.
  function runCodexCheck(proj, fake, args = []) {
    const PATH = [fake.dir, h.pathWithoutRealReviewers()].join(path.delimiter);
    return spawnSync(process.execPath, [path.join(__dirname, "codex-check.js"), ...args], {
      cwd: proj.root, encoding: "utf8",
      env: { ...process.env, PATH, FAKE_REVIEWER_LOG: fake.log, FAKE_REVIEWER_RESPONSE: '{"ok":true}' },
    });
  }

  test("codex-check.js writes a cache entry stamped provider codex, for the --model it was given", () => {
    const codex = h.installFakeReviewer("codex");
    const proj = h.makeProject({ cache: false });
    const res = runCodexCheck(proj, codex, ["--model", "base-model-1"]);
    assert.strictEqual(res.status, 0, `exit ${res.status}\n${res.stdout}\n${res.stderr}`);
    const cache = JSON.parse(fs.readFileSync(cachePath(proj), "utf8"));
    assert.strictEqual(cache.provider, "codex");
    assert.strictEqual(cache.model, "base-model-1");
    assert.strictEqual(cache.supports_output_schema, true);
  });

  test("codex-check.js refuses a model that is not a plain token, before spawning anything", () => {
    const codex = h.installFakeReviewer("codex");
    const proj = h.makeProject({ config: { model: "x&echo INJECTED" }, cache: false });
    const res = runCodexCheck(proj, codex);
    assert.strictEqual(res.status, 5, `exit ${res.status}\n${res.stdout}\n${res.stderr}`);
    const out = JSON.parse(res.stdout.trim());
    assert.strictEqual(out.ok, false);
    assert.ok(/model/.test(out.message), out.message);
    assert.strictEqual(h.readLog(codex.log).length, 0, "nothing may be spawned with an unvalidated model");
  });
});

// ─── A6 — review record provenance ──────────────────────────────────────────

group("A6 — every review record says what produced it", () => {
  const FIELDS = ["provider", "model", "effort_used", "settings_source", "base_sha", "prompt_chars"];

  test("codex record and stdout envelope carry all six fields", () => {
    const codex = h.installFakeReviewer("codex");
    const proj = h.makeProject();
    const res = h.runReview(proj, { fakes: [codex] });
    assert.strictEqual(res.status, 0, h.describe(res));
    const stdin = h.readLog(codex.log)[0].stdin;
    for (const target of [res.record, res.json]) {
      for (const f of FIELDS) assert.ok(f in target, `missing ${f}`);
      assert.strictEqual(target.provider, "codex");
      assert.strictEqual(target.model, "gpt-6.1-sol");
      assert.strictEqual(target.effort_used, "high");
      assert.strictEqual(target.settings_source, "working-tree");
      assert.strictEqual(target.base_sha, proj.baseSha);
      assert.strictEqual(target.prompt_chars, stdin.length);
    }
  });

  test("copilot record: prompt_chars counts the prompt actually sent, schema included", () => {
    const copilot = h.installFakeReviewer("copilot");
    const proj = h.makeProject({
      baseConfig: { provider: "copilot", model: "mai-code-2", reasoning_effort: "medium" },
      config: { provider: "copilot", model: "mai-code-2", reasoning_effort: "medium" },
      cache: freshCache("copilot", "mai-code-2"),
    });
    const res = h.runReview(proj, { fakes: [copilot] });
    assert.strictEqual(res.status, 0, h.describe(res));
    const stdin = h.readLog(copilot.log)[0].stdin;
    assert.strictEqual(res.record.provider, "copilot");
    assert.strictEqual(res.record.model, "mai-code-2");
    assert.strictEqual(res.record.effort_used, "medium");
    assert.strictEqual(res.record.settings_source, "base");
    assert.strictEqual(res.record.base_sha, proj.baseSha);
    assert.strictEqual(res.record.prompt_chars, stdin.length);
    assert.ok(res.record.prompt_chars > h.DEFAULT_SCHEMA.trim().length);
  });

  test("the reviewer's own verdict fields survive alongside the provenance fields", () => {
    const codex = h.installFakeReviewer("codex");
    const proj = h.makeProject();
    const res = h.runReview(proj, { fakes: [codex], env: { FAKE_REVIEWER_RESPONSE: JSON.stringify(REVISE) } });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.verdict, "revise");
    assert.strictEqual(res.record.confidence, 0.7);
    assert.deepStrictEqual(res.record.findings, [FINDING]);
  });
});

// ─── A7 — docs ──────────────────────────────────────────────────────────────

group("A7 — docs state the provider key and the comparability rule", () => {
  const read = (...p) => fs.readFileSync(path.join(...p), "utf8");
  const NOT_COMPARABLE = /not\s+comparable/i;

  test("config template declares provider codex", () => {
    const template = JSON.parse(read(FRAMEWORK_DIR, "templates", "codex-review-config.json"));
    assert.strictEqual(template.provider, "codex");
    assert.strictEqual(template.enabled, false, "still ships disabled");
  });

  test("config README documents provider, both values, and settings-from-base", () => {
    const readme = read(FRAMEWORK_DIR, "templates", "codex-review-config.README.md");
    assert.ok(/### `provider`/.test(readme), "provider field heading");
    assert.ok(/"codex"/.test(readme) && /"copilot"/.test(readme));
    assert.ok(NOT_COMPARABLE.test(readme), "must state verdicts are not comparable across providers/models");
    assert.ok(/settings_source/.test(readme), "must explain where settings are read from");
  });

  test("cross-model-review skill states the comparability rule", () => {
    const dir = path.join(FRAMEWORK_DIR, "skills");
    const file = fs.existsSync(path.join(dir, "cross-model-review.md"))
      ? path.join(dir, "cross-model-review.md")
      : path.join(dir, "cross-model-review", "SKILL.md");
    const skill = fs.readFileSync(file, "utf8");
    assert.ok(NOT_COMPARABLE.test(skill));
    assert.ok(/copilot/i.test(skill));
  });

  test("/apes-codex-review documents the provider key and the comparability rule", () => {
    const cmd = read(FRAMEWORK_DIR, "commands", "apes-codex-review.md");
    assert.ok(/provider/.test(cmd) && /copilot/i.test(cmd));
    assert.ok(NOT_COMPARABLE.test(cmd));
  });

  test("CHANGELOG records M-0012 with the comparability rule", () => {
    const changelog = read(REPO_ROOT, "CHANGELOG.md");
    assert.ok(/M-0012/.test(changelog));
    assert.ok(NOT_COMPARABLE.test(changelog));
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
