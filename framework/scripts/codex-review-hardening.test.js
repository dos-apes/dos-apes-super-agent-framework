"use strict";
//
// codex-review-hardening.test.js — M-0012 Phase 1 (H1–H6): the invocation
// layer of codex-review.js.
//
// Integration tests run the real codex-review.js in a throwaway git project
// with a fake reviewer binary on PATH (fixtures/codex-review/). No real
// reviewer CLI is ever called: the harness drops PATH entries that hold one.
//
// Run:  node framework/scripts/codex-review-hardening.test.js
//

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const h = require("./fixtures/codex-review/harness.js");
const codexReview = require("./codex-review.js");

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

const SHELL_SPECIALS = "& | < > ^ % ! ( )";

// ─── H1 — prompt on stdin, always ───────────────────────────────────────────

group("H1 — the prompt goes on stdin for every invocation", () => {
  test("a small prompt is sent on stdin, never as an argument", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject({ featureText: "SMALL_DIFF_MARKER_41c9\n" });
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 0, h.describe(res));

    const calls = h.readLog(fake.log);
    assert.strictEqual(calls.length, 1, "reviewer must be invoked exactly once");
    assert.ok(calls[0].stdin.includes("SMALL_DIFF_MARKER_41c9"),
      `prompt must arrive on stdin; stdin was: ${JSON.stringify(calls[0].stdin.slice(0, 200))}`);
    assert.ok(!calls[0].argv.some((a) => a.includes("SMALL_DIFF_MARKER_41c9")),
      "no argument may carry prompt text");
    assert.ok(!calls[0].argv.some((a) => a.includes("Review this diff")),
      "no argument may carry prompt text");
  });

  test("a large prompt takes the same path", () => {
    const fake = h.installFakeReviewer("codex");
    const big = "LARGE_DIFF_LINE\n".repeat(4000) + "LARGE_DIFF_END_77aa\n";
    const proj = h.makeProject({ featureText: big });
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 0, h.describe(res));
    const calls = h.readLog(fake.log);
    assert.strictEqual(calls.length, 1);
    assert.ok(calls[0].stdin.includes("LARGE_DIFF_END_77aa"));
    assert.ok(!calls[0].argv.some((a) => a.includes("LARGE_DIFF_LINE")));
  });
});

// ─── H2 — validated settings, shell-safe arguments ──────────────────────────

group("H2 — settings are validated; shell arguments are refused when unsafe", () => {
  const HOSTILE = "x&echo INJECTED";

  for (const field of ["model", "reasoning_effort", "sandbox", "provider"]) {
    test(`a hostile ${field} refuses the run (exit 1) and names the field`, () => {
      const fake = h.installFakeReviewer("codex");
      const proj = h.makeProject({
        config: { [field]: HOSTILE },
        cache: { model: field === "model" ? HOSTILE : "gpt-6.1-sol",
                 supports_output_schema: true, verified_at: new Date().toISOString() },
      });
      const res = h.runReview(proj, { fakes: [fake] });
      assert.strictEqual(res.status, 1, h.describe(res));
      assert.ok(new RegExp(`\\b${field}\\b`).test(res.stderr),
        `stderr must name the field '${field}'; got: ${res.stderr}`);
      assert.strictEqual(h.readLog(fake.log).length, 0, "the reviewer must not be spawned");
      assert.ok(!/INJECTED/.test(res.stdout + res.stderr) || /x&echo INJECTED/.test(res.stderr),
        "the hostile value must never have been executed");
    });
  }

  test("a non-string model refuses the run and names the field", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject({ config: { model: 42 } });
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.ok(/\bmodel\b/.test(res.stderr), res.stderr);
    assert.strictEqual(h.readLog(fake.log).length, 0);
  });

  test("a diff containing & | < > ^ % ! ( ) is reviewed and arrives byte-exact on stdin", () => {
    const fake = h.installFakeReviewer("codex");
    const line = `run ${SHELL_SPECIALS} && del /q %TEMP% !x! "q" > out.txt`;
    const proj = h.makeProject({ featureText: line + "\n" });
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 0, h.describe(res));
    const calls = h.readLog(fake.log);
    assert.strictEqual(calls.length, 1);
    assert.ok(calls[0].stdin.includes(line), "the diff line must reach the reviewer unmodified");
    for (const a of calls[0].argv) {
      assert.ok(!/[&|<>^%!()]/.test(a), `argument carries a shell metacharacter: ${a}`);
    }
  });

  test("findShellUnsafeArg flags each of & | < > ^ % ! ( ) and passes clean arguments", () => {
    assert.strictEqual(typeof codexReview.findShellUnsafeArg, "function");
    for (const ch of SHELL_SPECIALS.split(" ")) {
      assert.strictEqual(codexReview.findShellUnsafeArg(["exec", `a${ch}b`, "-"]), `a${ch}b`,
        `'${ch}' must be flagged`);
    }
    assert.strictEqual(
      codexReview.findShellUnsafeArg(
        ["exec", "--model", "gpt-6.1-sol", "-c", "model_reasoning_effort=high",
         "C:\\Users\\a b\\x.json", "--available-tools=", "-"]),
      null);
  });

  if (h.IS_WINDOWS) {
    test("through a .cmd shim, an argument with a shell metacharacter refuses the run", () => {
      // The schema path is an argument; a project directory with parentheses
      // puts ( ) into it. The fake reviewer is a .cmd, so this is a shell spawn.
      const fake = h.installFakeReviewer("codex");
      const proj = h.makeProject({ dirPrefix: "l8 (x86) " });
      const res = h.runReview(proj, { fakes: [fake] });
      assert.strictEqual(res.status, 1, h.describe(res));
      assert.ok(/shell/i.test(res.stderr), `stderr must explain the shell refusal; got: ${res.stderr}`);
      assert.strictEqual(h.readLog(fake.log).length, 0, "the reviewer must not be spawned");
    });
  }
});

// ─── H2 follow-up — cmd.exe quoting (CodeQL js/incomplete-sanitization) ─────

group("H2 — quoting for cmd.exe is complete", () => {
  const providers = require("./codex-providers.js");
  const R = String.raw;
  const BS = "\\"; // one backslash

  test('findShellUnsafeArg flags a double quote', () => {
    assert.strictEqual(providers.findShellUnsafeArg(["exec", 'a"b', "-"]), 'a"b');
    assert.strictEqual(providers.findShellUnsafeArg(['"']), '"');
  });

  test("a shell spawn with a double quote in an argument is refused with zero spawns", () => {
    const fake = h.installFakeReviewer("codex");
    const shim = path.join(fake.dir, h.IS_WINDOWS ? "codex.cmd" : "codex");
    const run = providers.spawnBinary(
      { command: shim, useShell: true, found: true },
      ["exec", 'say "hi"', "-"],
      { input: "", env: { ...process.env, FAKE_REVIEWER_LOG: fake.log } }
    );
    assert.strictEqual(run.unsafeArg, 'say "hi"', JSON.stringify(run));
    assert.strictEqual(run.result, undefined, "nothing may have been spawned");
    assert.strictEqual(h.readLog(fake.log).length, 0, "the fake reviewer must not have run");
  });

  test("quoteForCmd is exported and refuses a double quote outright", () => {
    assert.strictEqual(typeof providers.quoteForCmd, "function");
    assert.throws(() => providers.quoteForCmd(R`C:\a "b"\c`), /double quote/);
  });

  // R`...` is String.raw: every backslash below is one literal backslash.
  test("C:\\some dir\\ is quoted with the trailing backslash doubled", () => {
    assert.strictEqual(providers.quoteForCmd(R`C:\some dir` + BS), R`"C:\some dir` + BS + BS + '"');
    // A run of trailing backslashes is doubled as a whole.
    assert.strictEqual(providers.quoteForCmd(R`C:\some dir` + BS + BS), R`"C:\some dir` + BS.repeat(4) + '"');
  });

  test("a backslash mid-string is unchanged, quoted or not", () => {
    assert.strictEqual(providers.quoteForCmd(R`C:\Users\a\schema.json`), R`C:\Users\a\schema.json`);
    assert.strictEqual(providers.quoteForCmd(R`C:\some dir\schema.json`), R`"C:\some dir\schema.json"`);
    assert.strictEqual(providers.quoteForCmd(R`C:\nospace` + BS), R`C:\nospace` + BS,
      "an argument that needs no quotes is passed through untouched");
    assert.strictEqual(providers.quoteForCmd("--available-tools="), "--available-tools=");
    assert.strictEqual(providers.quoteForCmd("echo ready"), '"echo ready"');
  });

  test("codex-check.js has no quoting function of its own", () => {
    const src = fs.readFileSync(path.join(__dirname, "codex-check.js"), "utf8");
    assert.ok(!/function\s+quoteArg\b/.test(src), "codex-check.js must not keep a private copy");
    assert.ok(/require\("\.\/codex-providers\.js"\)/.test(src), "it must use the one in codex-providers.js");
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "package.json"), "utf8"));
    assert.ok(pkg.files.includes("framework/scripts/codex-providers.js"));
  });

  if (h.IS_WINDOWS) {
    test("a reviewer shim in a directory with a space still runs (command path is always quoted)", () => {
      const fake = h.installFakeReviewer("codex", "fake dir ");
      const proj = h.makeProject();
      const res = h.runReview(proj, { fakes: [fake] });
      assert.strictEqual(res.status, 0, h.describe(res));
      assert.strictEqual(h.readLog(fake.log).length, 1);
    });
  }
});

// ─── H3 — failure classification ────────────────────────────────────────────

group("H3 — failures are classified into a machine-readable kind", () => {
  const classify = (r, extra) => codexReview.classifyReviewerFailure(
    { stdout: "", stderr: "", status: null, signal: null, ...r },
    { elapsedMs: 1234, timeoutMs: 300000, name: "codex", ...extra });

  test("classifyReviewerFailure is exported", () => {
    assert.strictEqual(typeof codexReview.classifyReviewerFailure, "function");
  });

  test("error.code ETIMEDOUT → timeout", () => {
    const f = classify({ error: { code: "ETIMEDOUT", message: "spawnSync codex ETIMEDOUT" }, signal: "SIGTERM" });
    assert.strictEqual(f.kind, "timeout");
  });

  test("SIGTERM without ETIMEDOUT is terminated, not timeout; message names maxBuffer", () => {
    const f = classify({ error: { code: "ENOBUFS", message: "spawnSync codex ENOBUFS" }, signal: "SIGTERM" });
    assert.strictEqual(f.kind, "terminated");
    assert.ok(/maxBuffer/.test(f.message), f.message);
  });

  test("a bare signal with no error → terminated", () => {
    const f = classify({ signal: "SIGKILL" });
    assert.strictEqual(f.kind, "terminated");
    assert.ok(/SIGKILL/.test(f.message), f.message);
  });

  test("ENOENT → launch_failed", () => {
    assert.strictEqual(classify({ error: { code: "ENOENT", message: "spawnSync codex ENOENT" } }).kind,
      "launch_failed");
  });

  test("E2BIG / ENAMETOOLONG → input_too_large", () => {
    assert.strictEqual(classify({ error: { code: "E2BIG", message: "spawn E2BIG" } }).kind, "input_too_large");
    assert.strictEqual(classify({ error: { code: "ENAMETOOLONG", message: "spawn ENAMETOOLONG" } }).kind,
      "input_too_large");
  });

  test("non-zero exit → nonzero_exit; exit 0 → no failure", () => {
    assert.strictEqual(classify({ status: 3, stderr: "boom" }).kind, "nonzero_exit");
    assert.strictEqual(classify({ status: 0 }), null);
  });

  test("every message states the observed duration, not the configured limit", () => {
    for (const r of [
      { error: { code: "ETIMEDOUT", message: "x" }, signal: "SIGTERM" },
      { error: { code: "ENOBUFS", message: "x" }, signal: "SIGTERM" },
      { error: { code: "ENOENT", message: "x" } },
      { error: { code: "E2BIG", message: "x" } },
      { status: 3 },
    ]) {
      const f = classify(r, { elapsedMs: 1234, timeoutMs: 300000 });
      assert.ok(/1\.2s/.test(f.message), `observed 1.2s missing from: ${f.message}`);
    }
  });

  test("a reviewer that outlives timeout_seconds → kind timeout with the observed duration", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject({ config: { timeout_seconds: 1 } });
    const res = h.runReview(proj, {
      fakes: [fake],
      env: { FAKE_REVIEWER_MODE: "sleep", FAKE_REVIEWER_SLEEP_MS: "4000" },
    });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.ok(res.json, `stdout must carry a JSON failure envelope; ${h.describe(res)}`);
    assert.strictEqual(res.json.kind, "timeout", h.describe(res));
    const m = /after (\d+(?:\.\d+)?)s/.exec(res.json.message);
    assert.ok(m, `message must state a duration; got: ${res.json.message}`);
    assert.ok(Number(m[1]) >= 0.9 && Number(m[1]) < 60, `observed duration out of range: ${m[1]}`);
    assert.ok(!/after 1000ms/.test(res.json.message), "must not restate the configured limit as the duration");
  });

  test("2 MiB of reviewer stderr does not kill the run (maxBuffer 64 MiB)", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject();
    const res = h.runReview(proj, {
      fakes: [fake],
      env: { FAKE_REVIEWER_MODE: "noise-then-ok", FAKE_REVIEWER_NOISE_BYTES: String(2 * 1024 * 1024) },
    });
    assert.strictEqual(res.status, 0, `exit ${res.status}\nstderr: ${res.stderr.slice(-500)}`);
    assert.strictEqual(res.json.verdict, "accept");
  });

  test("output past maxBuffer → kind terminated (never 'timed out'), message names maxBuffer", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject();
    const res = h.runReview(proj, {
      fakes: [fake],
      env: { FAKE_REVIEWER_MODE: "flood", FAKE_REVIEWER_NOISE_BYTES: String(66 * 1024 * 1024) },
    });
    assert.strictEqual(res.status, 1, `exit ${res.status}\nstderr: ${res.stderr.slice(-500)}`);
    assert.ok(res.json, `no failure envelope; stderr: ${res.stderr.slice(-500)}`);
    assert.strictEqual(res.json.kind, "terminated", res.json.message);
    assert.ok(/maxBuffer/.test(res.json.message), res.json.message);
    assert.ok(!/timed out/.test(res.json.message), res.json.message);
  });

  test("a non-zero reviewer exit → kind nonzero_exit", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject();
    const res = h.runReview(proj, {
      fakes: [fake],
      env: { FAKE_REVIEWER_MODE: "exit", FAKE_REVIEWER_EXIT: "3", FAKE_REVIEWER_STDERR: "fatal: boom" },
    });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.strictEqual(res.json && res.json.kind, "nonzero_exit", h.describe(res));
    assert.ok(/exited 3/.test(res.json.message) && /after \d+(\.\d+)?s/.test(res.json.message),
      res.json.message);
    assert.ok(/fatal: boom/.test(res.stderr), "the reviewer's own output must still reach stderr");
  });

  test("the reviewer reporting an over-long input → kind input_too_large", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject();
    const res = h.runReview(proj, {
      fakes: [fake],
      env: { FAKE_REVIEWER_MODE: "exit", FAKE_REVIEWER_EXIT: "1",
             FAKE_REVIEWER_STDERR: "error: context_length_exceeded: reduce the length of the input" },
    });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.strictEqual(res.json && res.json.kind, "input_too_large", h.describe(res));
  });

  test("no reviewer binary on PATH → kind launch_failed", () => {
    const proj = h.makeProject(); // fresh capability cache, so readiness passes
    const res = h.runReview(proj, { fakes: [] });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.strictEqual(res.json && res.json.kind, "launch_failed", h.describe(res));
  });

  test("unparseable reviewer output → kind invalid_output, no review record written", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject();
    const res = h.runReview(proj, { fakes: [fake], env: { FAKE_REVIEWER_RESPONSE: "this is not json" } });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.strictEqual(res.json && res.json.kind, "invalid_output", h.describe(res));
    assert.strictEqual(res.record, null);
  });
});

// ─── H4 — effort-rejection predicate ────────────────────────────────────────

// The predicate as it stood before M-0012, verbatim, kept here only to show
// the non-vacuity of the fix: it answered "rejected" for any output that
// mentioned model_reasoning_effort, including an echo of the reviewer's argv.
function preM0012IsReasoningEffortRejection(result) {
  const blob = ((result.stderr || "") + " " + (result.stdout || "")).toLowerCase();
  return /model_reasoning_effort/.test(blob) ||
    /unknown\s+(config|option|key|flag|argument)/.test(blob) ||
    /invalid\s+(config|key|option|argument)/.test(blob) ||
    /unrecognized/.test(blob);
}

group("H4 — the effort retry fires only on a genuine rejection", () => {
  const ARGV_ECHO = {
    status: 1, signal: null,
    stdout: "",
    stderr: "fake-reviewer argv: exec --sandbox read-only --model gpt-6.1-sol -c model_reasoning_effort=high -\n",
  };
  const isRejection = (r) => codexReview.isReasoningEffortRejection(r);

  test("isReasoningEffortRejection is exported", () => {
    assert.strictEqual(typeof codexReview.isReasoningEffortRejection, "function");
  });

  test("non-vacuity: the pre-M-0012 predicate returned true on an argv echo; the new one returns false", () => {
    assert.strictEqual(preM0012IsReasoningEffortRejection(ARGV_ECHO), true,
      "the old predicate must misfire on this input, or this test proves nothing");
    assert.strictEqual(isRejection(ARGV_ECHO), false);
  });

  test("a rejection word and model_reasoning_effort on the same line → true", () => {
    for (const line of [
      "error: unknown configuration key: model_reasoning_effort",
      "Invalid value for model_reasoning_effort: 'high'",
      "model_reasoning_effort is not supported by this model",
      "unrecognized option 'model_reasoning_effort=high'",
    ]) {
      assert.strictEqual(isRejection({ status: 2, signal: null, stdout: "", stderr: line + "\n" }), true, line);
    }
  });

  test("a rejection word on a different line from model_reasoning_effort → false", () => {
    assert.strictEqual(isRejection({
      status: 1, signal: null, stdout: "",
      stderr: "config: model_reasoning_effort=high\nerror: unknown model 'nope'\n",
    }), false);
  });

  test("a rejection word alone, with no model_reasoning_effort → false", () => {
    assert.strictEqual(isRejection({
      status: 1, signal: null, stdout: "", stderr: "error: unrecognized subcommand 'exce'\n",
    }), false);
  });

  test("never true when the result carries error or signal", () => {
    const line = "error: unknown configuration key: model_reasoning_effort\n";
    assert.strictEqual(isRejection({
      status: null, signal: "SIGTERM", stdout: "", stderr: line,
      error: { code: "ETIMEDOUT", message: "x" },
    }), false);
    assert.strictEqual(isRejection({ status: null, signal: "SIGKILL", stdout: "", stderr: line }), false);
    assert.strictEqual(isRejection({
      status: 1, signal: null, stdout: "", stderr: line, error: { code: "ENOBUFS", message: "x" },
    }), false);
  });

  test("a failing reviewer that echoes its argv is invoked once — no retry", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject();
    const res = h.runReview(proj, { fakes: [fake], env: { FAKE_REVIEWER_MODE: "echo-argv-fail" } });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.strictEqual(h.readLog(fake.log).length, 1,
      "an argv echo is not an effort rejection; the reviewer must not be re-run");
    assert.strictEqual(res.json && res.json.kind, "nonzero_exit", h.describe(res));
  });

  test("a timed-out reviewer is never retried", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject({ config: { timeout_seconds: 1 } });
    const res = h.runReview(proj, {
      fakes: [fake],
      env: { FAKE_REVIEWER_MODE: "sleep", FAKE_REVIEWER_SLEEP_MS: "3000" },
    });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.strictEqual(h.readLog(fake.log).length, 1);
  });
});

// ─── H5 — effort actually used; required missions do not downgrade ──────────

group("H5 — effort_used is recorded; codex.required forbids the downgrade", () => {
  test("a normal run records the configured effort", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject({ config: { reasoning_effort: "medium" } });
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(res.record.effort_used, "medium");
    assert.strictEqual(res.json.effort_used, "medium");
    const call = h.readLog(fake.log)[0];
    assert.ok(call.argv.includes("model_reasoning_effort=medium"), call.argv.join(" "));
  });

  test("a genuine rejection retries without the effort and records the downgrade", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject();
    const res = h.runReview(proj, { fakes: [fake], env: { FAKE_REVIEWER_MODE: "reject-effort" } });
    assert.strictEqual(res.status, 0, h.describe(res));
    const calls = h.readLog(fake.log);
    assert.strictEqual(calls.length, 2, "one rejected attempt, one retry");
    assert.ok(!calls[1].argv.some((a) => /model_reasoning_effort/.test(a)));
    assert.strictEqual(res.record.effort_used, "cli-default",
      "the record must not claim the effort that was rejected");
    assert.notStrictEqual(res.record.effort_used, "high");
  });

  test("with codex.required true, a genuine rejection fails (exit 1) instead of retrying", () => {
    const fake = h.installFakeReviewer("codex");
    // F1 (M-0014): a required review needs its settings, prompt and schema
    // tracked at the base.
    const proj = h.makeProject({
      mission: { id: "M-0001", codex: { required: true } },
      baseConfig: {},
      baseContract: { prompt: "Review this diff.\n{{DIFF}}\n", schema: h.DEFAULT_SCHEMA },
    });
    const res = h.runReview(proj, {
      fakes: [fake],
      env: { FAKE_REVIEWER_MODE: "reject-effort" },
      args: ["--mission", "M-0001"],
    });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.strictEqual(h.readLog(fake.log).length, 1, "no downgraded retry for a required mission");
    assert.ok(/codex\.required/.test(res.stderr), res.stderr);
    assert.strictEqual(res.record, null, "no review record for a refused downgrade");
  });

  test("with codex.required false, the downgrade retry still happens", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject({ mission: { id: "M-0001", codex: { required: false } } });
    const res = h.runReview(proj, {
      fakes: [fake],
      env: { FAKE_REVIEWER_MODE: "reject-effort" },
      args: ["--mission", "M-0001"],
    });
    assert.strictEqual(res.status, 0, h.describe(res));
    assert.strictEqual(h.readLog(fake.log).length, 2);
    assert.strictEqual(res.record.effort_used, "cli-default");
  });
});

// ─── H6 — settings from the base revision; sandbox forced read-only ─────────

group("H6 — reviewer settings come from the base revision", () => {
  test("a branch that edits its own reviewer config is reviewed with the base's settings", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject({
      baseConfig: { model: "base-model-1", reasoning_effort: "high" },
      config: { model: "branch-model-9", reasoning_effort: "low" },
      cache: { provider: "codex", model: "base-model-1", supports_output_schema: true,
               verified_at: new Date().toISOString() },
    });
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 0, h.describe(res));
    const call = h.readLog(fake.log)[0];
    const model = call.argv[call.argv.indexOf("--model") + 1];
    assert.strictEqual(model, "base-model-1", `reviewer ran with: ${call.argv.join(" ")}`);
    assert.ok(call.argv.includes("model_reasoning_effort=high"), call.argv.join(" "));
    assert.strictEqual(res.record.settings_source, "base");
  });

  test("with no config at the base, the working tree is used and recorded as such", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject({
      config: { model: "wt-model-3" },
      cache: { provider: "codex", model: "wt-model-3", supports_output_schema: true,
               verified_at: new Date().toISOString() },
    });
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 0, h.describe(res));
    const call = h.readLog(fake.log)[0];
    assert.strictEqual(call.argv[call.argv.indexOf("--model") + 1], "wt-model-3");
    assert.strictEqual(res.record.settings_source, "working-tree");
  });

  test("a config naming a sandbox other than read-only is refused, not ignored", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject({ config: { sandbox: "workspace-write" } });
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.ok(/sandbox/.test(res.stderr) && /read-only/.test(res.stderr), res.stderr);
    assert.strictEqual(h.readLog(fake.log).length, 0, "the reviewer must not be spawned");
  });

  test("a base config naming another sandbox is refused too", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject({
      baseConfig: { sandbox: "danger-full-access" },
      config: { sandbox: "read-only" },
    });
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.ok(/sandbox/.test(res.stderr), res.stderr);
    assert.strictEqual(h.readLog(fake.log).length, 0);
  });

  test("the reviewer is always spawned with --sandbox read-only", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject();
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 0, h.describe(res));
    const call = h.readLog(fake.log)[0];
    assert.strictEqual(call.argv[call.argv.indexOf("--sandbox") + 1], "read-only");
  });

  test("an unparseable config at the base refuses the run", () => {
    const fake = h.installFakeReviewer("codex");
    const proj = h.makeProject({ baseConfigRaw: "{ not json", config: {} });
    const res = h.runReview(proj, { fakes: [fake] });
    assert.strictEqual(res.status, 1, h.describe(res));
    assert.ok(/base/.test(res.stderr), res.stderr);
    assert.strictEqual(h.readLog(fake.log).length, 0);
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
