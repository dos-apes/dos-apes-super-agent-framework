"use strict";
//
// fake-reviewer.js — stand-in for a reviewer CLI (codex / copilot) in the L8
// runner tests (M-0012). Installed on PATH by harness.js behind a shim named
// after the real binary; never a real CLI.
//
// Every invocation appends one JSON line { argv, stdin, schemaFile } to
// $FAKE_REVIEWER_LOG, so a test can assert what the runner actually sent.
// `schemaFile` is the content of the file named by --output-schema at call
// time, or null when there is no such argument or the file is unreadable.
//
// Behaviour is selected by $FAKE_REVIEWER_MODE:
//   ok (default)    write $FAKE_REVIEWER_RESPONSE (or a canned accept) to the
//                   --output-last-message file when given, and to stdout
//   noise-then-ok   first write $FAKE_REVIEWER_NOISE_BYTES of filler to
//                   stderr, then behave as ok
//   exit            write $FAKE_REVIEWER_STDERR to stderr, exit
//                   $FAKE_REVIEWER_EXIT (default 1)
//   echo-argv-fail  echo own argv on one stderr line, exit 1
//   reject-effort   reject (exit 2) while argv carries model_reasoning_effort,
//                   behave as ok once it does not
//   sleep           wait $FAKE_REVIEWER_SLEEP_MS, then behave as ok
//   flood           write $FAKE_REVIEWER_NOISE_BYTES to stdout, never a review
//   version-fail    exit 1 on --version (otherwise ok)
//   revise-once     the first review call answers $FAKE_REVIEWER_RESPONSE and
//                   creates the marker file $FAKE_REVIEWER_STATE; every later
//                   call answers the canned accept (M-0014 B4)
//
// `--version` always answers "fake-reviewer 1.0.0" (exit 0) except in
// version-fail mode.

const fs = require("fs");

const argv = process.argv.slice(2);
const mode = process.env.FAKE_REVIEWER_MODE || "ok";

let stdin = "";
try { stdin = fs.readFileSync(0, "utf8"); } catch (_) { /* closed/empty stdin */ }

// The schema file as the reviewer saw it at call time (M-0013 C2): the runner
// may hand over a temporary copy that is gone by the time a test looks.
let schemaFile = null;
{
  const i = argv.indexOf("--output-schema");
  if (i >= 0 && argv[i + 1]) {
    try { schemaFile = fs.readFileSync(argv[i + 1], "utf8"); } catch (_) { /* unreadable */ }
  }
}

if (process.env.FAKE_REVIEWER_LOG) {
  try {
    fs.appendFileSync(process.env.FAKE_REVIEWER_LOG, JSON.stringify({ argv, stdin, schemaFile }) + "\n");
  } catch (_) { /* best-effort */ }
}

const CANNED = JSON.stringify({
  verdict: "accept",
  confidence: 0.9,
  summary: "fake reviewer: clean",
  findings: [],
});

function respondOk() {
  const payload = process.env.FAKE_REVIEWER_RESPONSE !== undefined
    ? process.env.FAKE_REVIEWER_RESPONSE
    : CANNED;
  const i = argv.indexOf("--output-last-message");
  if (i >= 0 && argv[i + 1]) {
    try { fs.writeFileSync(argv[i + 1], payload); } catch (_) {}
  }
  fs.writeSync(1, payload + "\n");
  process.exit(0);
}

function filler(fd, bytes) {
  const chunk = "x".repeat(64 * 1024 - 1) + "\n";
  let left = bytes;
  while (left > 0) {
    try { fs.writeSync(fd, chunk); } catch (_) { return; }
    left -= chunk.length;
  }
}

if (argv[0] === "--version") {
  if (mode === "version-fail") {
    fs.writeSync(2, "fake-reviewer: not installed correctly\n");
    process.exit(1);
  }
  fs.writeSync(1, "fake-reviewer 1.0.0\n");
  process.exit(0);
}

switch (mode) {
  case "noise-then-ok":
    filler(2, Number(process.env.FAKE_REVIEWER_NOISE_BYTES) || 0);
    respondOk();
    break;
  case "exit":
    fs.writeSync(2, (process.env.FAKE_REVIEWER_STDERR || "") + "\n");
    process.exit(Number(process.env.FAKE_REVIEWER_EXIT) || 1);
    break;
  case "echo-argv-fail":
    fs.writeSync(2, "fake-reviewer argv: " + argv.join(" ") + "\n");
    process.exit(1);
    break;
  case "reject-effort":
    if (argv.some((a) => /^model_reasoning_effort=/.test(a))) {
      fs.writeSync(2, "error: unknown configuration key: model_reasoning_effort\n");
      process.exit(2);
    }
    respondOk();
    break;
  case "sleep":
    setTimeout(respondOk, Number(process.env.FAKE_REVIEWER_SLEEP_MS) || 1000);
    break;
  case "flood":
    filler(1, Number(process.env.FAKE_REVIEWER_NOISE_BYTES) || 0);
    process.exit(0);
    break;
  case "revise-once": {
    const marker = process.env.FAKE_REVIEWER_STATE;
    if (marker && fs.existsSync(marker)) {
      delete process.env.FAKE_REVIEWER_RESPONSE;
    } else if (marker) {
      try { fs.writeFileSync(marker, "1"); } catch (_) {}
    }
    respondOk();
    break;
  }
  default:
    respondOk();
}
