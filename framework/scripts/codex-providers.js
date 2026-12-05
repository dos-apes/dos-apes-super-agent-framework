// codex-providers.js — reviewer-CLI adapters for the L8 runner (M-0012).
//
// codex-review.js decides WHAT to review and what to do with the result; an
// adapter knows how to drive one reviewer CLI. The runner picks the adapter
// from the explicit config key `provider` — never from the model name.
//
// Adapter interface (every provider implements all of it):
//
//   name            the provider key ("codex" | "copilot")
//   binaryNames     executable names to look for on PATH, in order. On
//                   Windows each is tried with PATHEXT, .exe before .cmd/.bat
//   buildArgs(settings) → string[]
//                   the full argument vector. `settings` carries model,
//                   reasoning_effort (null = omit the flag), sandbox,
//                   schemaPath and outFile. The prompt is never an argument:
//                   the runner always writes it to stdin
//   preparePrompt(prompt, schemaText) → string
//                   the text that goes on stdin
//   readReview(spawnResult) → { ok:true, data } | { ok:false, message }
//                   extract the review object from a clean (exit 0) run.
//                   `spawnResult` is { stdout, stderr, status, outFile }.
//                   Shape validation is NOT the adapter's job — the runner
//                   applies one shared validator to every provider's result
//   checkReady(ctx) → { ok:true } | { ok:false, message }
//                   is this reviewer usable for ctx.settings.model? Cached in
//                   ctx.cachePath, keyed by provider + model
//   effortRejectionKey (optional)
//                   the config key whose rejection by the CLI the runner may
//                   answer with one retry at the CLI's default effort
//
// Also exported: the binary resolution and spawn helpers shared by the
// adapters and the runner. Zero dependencies — Node built-ins only.

"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const VERSION_TIMEOUT_MS = 15_000;
const CODEX_CHECK_TIMEOUT_MS = 120_000;

// cmd.exe metacharacters, plus the double quote. Any argument carrying one
// refuses a shell spawn (M-0012 H2): quoting does not neutralise % or ! under
// cmd.exe, and a double quote cannot be escaped in a way cmd.exe and the
// argument parser both honour, so the rule is refusal, not escaping.
const SHELL_UNSAFE_RE = /[&|<>^%!()"]/;

// ─── Binary resolution ──────────────────────────────────────────────────────

// Resolve a concrete executable for the first of `names` found on PATH.
// Returns { command, useShell, found }.
//
// On Windows a real .exe/.com is preferred over a .cmd/.bat shim within each
// PATH directory: a shim has to run under cmd.exe (shell:true), which is the
// only case where arguments meet a shell. `found:false` means nothing on PATH
// matched — callers report that without spawning.
//
// `platform` and `env` are injectable so both branches are testable anywhere.
function resolveBinary(names, { env = process.env, platform = process.platform } = {}) {
  const dirs = String(env.PATH || env.Path || "").split(path.delimiter).filter(Boolean);

  if (platform !== "win32") {
    for (const name of names) {
      for (const dir of dirs) {
        const candidate = path.join(dir, name);
        if (fs.existsSync(candidate)) return { command: candidate, useShell: false, found: true };
      }
    }
    return { command: names[0], useShell: false, found: false };
  }

  const pathext = String(env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  const score = (x) => (x.toUpperCase() === ".EXE" ? 0 : x.toUpperCase() === ".COM" ? 1 : 2);
  const ranked = [...pathext].sort((a, b) => score(a) - score(b));

  for (const name of names) {
    for (const dir of dirs) {
      for (const ext of ranked) {
        const candidate = path.join(dir, name + ext.toLowerCase());
        if (fs.existsSync(candidate)) {
          return { command: candidate, useShell: /\.(cmd|bat)$/i.test(candidate), found: true };
        }
      }
    }
  }
  return { command: names[0], useShell: true, found: false };
}

// ─── Spawn ──────────────────────────────────────────────────────────────────

// Wrap `value` in double quotes for a cmd.exe command line. A run of
// backslashes immediately before the closing quote is doubled: the Windows
// argument parser reads `\"` as an escaped quote, so `C:\some dir\` quoted
// naively would swallow the closing quote and run into the next argument.
// Backslashes anywhere else are literal and are left alone.
function wrapInQuotes(value) {
  return `"${value.replace(/\\+$/, (run) => run + run)}"`;
}

// Quote one argument for a shell spawn through cmd.exe. The single copy of
// this logic: codex-check.js imports it. Only call it for a shell spawn —
// with shell:false, arguments are passed as-is and must not be quoted.
//
// An argument with no whitespace is returned untouched. A double quote cannot
// be carried safely (cmd.exe and the argument parser disagree on how it is
// escaped), so it is refused rather than escaped: findShellUnsafeArg reports
// it before a spawn, and this function throws if it is reached anyway.
function quoteForCmd(arg) {
  const text = String(arg);
  if (text.includes('"')) {
    throw new Error(`refusing to quote an argument containing a double quote for cmd.exe: ${text}`);
  }
  if (!/\s/.test(text)) return text;
  return wrapInQuotes(text);
}

// First argument a shell spawn must not carry, or null.
function findShellUnsafeArg(args) {
  for (const a of args) {
    if (SHELL_UNSAFE_RE.test(String(a))) return String(a);
  }
  return null;
}

// Spawn a resolved binary. Returns { result, elapsedMs } — `result` is the
// spawnSync result — or { unsafeArg } when a shell spawn was refused.
// `opts` are passed to spawnSync (input, timeout, maxBuffer, …).
function spawnBinary(binary, args, opts = {}) {
  if (binary.useShell) {
    const unsafeArg = findShellUnsafeArg(args);
    if (unsafeArg !== null) return { unsafeArg };
  }
  const started = Date.now();
  const result = spawnSync(
    // The command path is always quoted for a shell spawn, spaces or not.
    binary.useShell ? wrapInQuotes(binary.command) : binary.command,
    binary.useShell ? args.map(quoteForCmd) : args,
    { encoding: "utf8", windowsHide: true, ...opts, shell: binary.useShell }
  );
  return { result, elapsedMs: Date.now() - started };
}

// ─── Readiness cache (one entry, keyed by provider + model) ─────────────────

// Returns the cache entry when it vouches for exactly this provider + model
// within the TTL, else null. An entry with no `provider` key was written by
// codex-check.js before M-0012 and counts as codex.
function readReadinessCache(cachePath, provider, model) {
  try {
    if (!fs.existsSync(cachePath)) return null;
    const data = JSON.parse(fs.readFileSync(cachePath, "utf8"));
    if (!data || typeof data !== "object") return null;
    if ((data.provider === undefined ? "codex" : data.provider) !== provider) return null;
    if (data.model !== model) return null;
    const verified = Date.parse(data.verified_at);
    if (!Number.isFinite(verified)) return null;
    if (Date.now() - verified > CACHE_TTL_MS) return null;
    return data;
  } catch (_) {
    return null;
  }
}

function writeReadinessCache(cachePath, entry) {
  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    fs.writeFileSync(cachePath, JSON.stringify({ ...entry, verified_at: new Date().toISOString() }, null, 2));
  } catch (_) {
    // Cache failures are non-fatal — the next run re-verifies.
  }
}

// ─── Review extraction helpers ──────────────────────────────────────────────

function parseObject(text) {
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch (_) {
    return null;
  }
}

function head(text) {
  return String(text).trim().slice(0, 200);
}

// ─── Codex ──────────────────────────────────────────────────────────────────

const codex = {
  name: "codex",
  binaryNames: ["codex"],
  effortRejectionKey: "model_reasoning_effort",

  buildArgs(settings) {
    return [
      "exec",
      "--sandbox", settings.sandbox,
      "--model", settings.model,
      "--output-schema", settings.schemaPath,
      "--output-last-message", settings.outFile,
      "--skip-git-repo-check",
      ...(settings.reasoning_effort
        ? ["-c", `model_reasoning_effort=${settings.reasoning_effort}`]
        : []),
      "-", // read the prompt from stdin
    ];
  },

  // Codex enforces the schema itself (--output-schema).
  preparePrompt(prompt) {
    return prompt;
  },

  readReview(spawnResult) {
    const outFile = spawnResult.outFile;
    if (!outFile || !fs.existsSync(outFile)) {
      return { ok: false, message: "codex did not write --output-last-message file" };
    }
    const raw = fs.readFileSync(outFile, "utf8").trim();
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      return { ok: false, message: `output is not valid JSON: ${err.message}. First 200 chars: ${head(raw)}` };
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, message: `output is not a JSON object. First 200 chars: ${head(raw)}` };
    }
    return { ok: true, data: parsed };
  },

  // Codex keeps scripts/codex-check.js: CLI present, authenticated, and the
  // model honours --output-schema (a live round-trip). The check script
  // writes the cache entry itself.
  checkReady({ settings, cachePath, checkScript }) {
    const cached = readReadinessCache(cachePath, "codex", settings.model);
    if (cached && cached.supports_output_schema === true) return { ok: true };

    if (!fs.existsSync(checkScript)) {
      return { ok: false, message: "scripts/codex-check.js not found — reinstall framework" };
    }
    const result = spawnSync(process.execPath, [checkScript, "--model", settings.model], {
      encoding: "utf8",
      timeout: CODEX_CHECK_TIMEOUT_MS,
    });
    if (result.error) {
      return { ok: false, message: `codex-check failed: ${result.error.message}` };
    }
    let parsed;
    try {
      parsed = JSON.parse((result.stdout || "").trim());
    } catch (_) {
      return { ok: false, message: "codex-check returned non-JSON output" };
    }
    if (!parsed || parsed.ok !== true) {
      return { ok: false, message: parsed && parsed.message ? parsed.message : "codex-check reported not-ready" };
    }
    return { ok: true };
  },
};

// ─── Copilot ────────────────────────────────────────────────────────────────

const COPILOT_SCHEMA_INSTRUCTION = "Return ONLY a single valid JSON object conforming to this schema.";
const FENCED_BLOCK_RE = /```[^\r\n`]*\r?\n([\s\S]*?)\r?\n?```/;

const copilot = {
  name: "copilot",
  binaryNames: ["copilot"],

  // Non-interactive, silent, no repo instructions, no MCP servers, no tools:
  // the reviewer reads the prompt and answers — it cannot touch the checkout.
  // `sandbox` has no flag here; --available-tools= (empty) is the equivalent.
  buildArgs(settings) {
    return [
      "--model", settings.model,
      "--reasoning-effort", settings.reasoning_effort,
      "-s",
      "--no-custom-instructions",
      "--disable-builtin-mcps",
      "--no-auto-update",
      "--no-ask-user",
      "--available-tools=",
    ];
  },

  // Copilot has no --output-schema: the schema travels in the prompt.
  preparePrompt(prompt, schemaText) {
    return [
      prompt.replace(/\s+$/, ""),
      "",
      "```json",
      String(schemaText).trim(),
      "```",
      "",
      COPILOT_SCHEMA_INSTRUCTION,
      "",
    ].join("\n");
  },

  // The answer is on stdout and may be wrapped in prose or a code fence. In
  // order: the whole text; the first fenced block; first "{" to last "}".
  readReview(spawnResult) {
    const text = String(spawnResult.stdout || "");

    const whole = parseObject(text.trim());
    if (whole) return { ok: true, data: whole };

    const fenced = FENCED_BLOCK_RE.exec(text);
    if (fenced) {
      const fromFence = parseObject(fenced[1].trim());
      if (fromFence) return { ok: true, data: fromFence };
    }

    const open = text.indexOf("{");
    const close = text.lastIndexOf("}");
    if (open >= 0 && close > open) {
      const fromBraces = parseObject(text.slice(open, close + 1));
      if (fromBraces) return { ok: true, data: fromBraces };
    }

    return {
      ok: false,
      message: `copilot output holds no parseable JSON object (tried whole text, first fenced block, `
        + `first "{" to last "}"). First 200 chars: ${head(text)}`,
    };
  },

  // The binary answers --version. Authentication and model availability are
  // not probed (that would cost a model call); they surface as a classified
  // failure on the review itself.
  checkReady({ settings, cachePath }) {
    if (readReadinessCache(cachePath, "copilot", settings.model)) return { ok: true };

    const binary = resolveBinary(copilot.binaryNames);
    if (!binary.found) {
      return { ok: false, message: "copilot CLI not found on PATH — install GitHub Copilot CLI and ensure it is on PATH" };
    }
    const run = spawnBinary(binary, ["--version"], { timeout: VERSION_TIMEOUT_MS, input: "" });
    if (run.unsafeArg !== undefined || !run.result) {
      return { ok: false, message: "copilot --version could not be run" };
    }
    const r = run.result;
    if (r.error || r.signal || r.status !== 0) {
      const detail = (r.error && r.error.message) || (r.stderr || r.stdout || `exit ${r.status}`).trim();
      return { ok: false, message: `copilot --version did not respond cleanly: ${detail.slice(0, 300)}` };
    }
    writeReadinessCache(cachePath, { provider: "copilot", model: settings.model });
    return { ok: true };
  },
};

// ─── Registry ───────────────────────────────────────────────────────────────

const PROVIDERS = Object.freeze({ codex, copilot });
const PROVIDER_NAMES = Object.freeze(Object.keys(PROVIDERS));
const DEFAULT_PROVIDER = "codex";

// The adapter for an exact provider key, or null. No case folding, no
// aliases, no inference: the key is explicit or the run refuses.
function getProvider(name) {
  return typeof name === "string" && Object.prototype.hasOwnProperty.call(PROVIDERS, name)
    ? PROVIDERS[name]
    : null;
}

module.exports = {
  PROVIDERS,
  PROVIDER_NAMES,
  DEFAULT_PROVIDER,
  getProvider,
  resolveBinary,
  spawnBinary,
  quoteForCmd,
  findShellUnsafeArg,
  readReadinessCache,
  writeReadinessCache,
  COPILOT_SCHEMA_INSTRUCTION,
};
