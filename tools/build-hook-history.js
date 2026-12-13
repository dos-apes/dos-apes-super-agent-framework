#!/usr/bin/env node
//
// build-hook-history.js — writes bin/hook-history.json: every hook shape a
// release of this framework has shipped (M-0021 E).
//
//   node tools/build-hook-history.js            write the file
//   node tools/build-hook-history.js --check    exit 1 if the file is stale
//   node tools/build-hook-history.js --emit <tag> agy|claude
//                                               print the .agents/hooks.json or
//                                               .claude/settings.json a local
//                                               install of that release wrote
//                                               (how bin/fixtures/hooks-*.json
//                                               and settings-*.json were made)
//
// The installer's hook upgrade (bin/hook-upgrade.js) replaces a hook only
// when it is byte-for-byte a shape some release shipped. This tool is how
// that list is made: from the release tags of this repository, never by
// hand. Run it after tagging a release that changed framework/settings.json
// or the agy hook set, and commit the result. A release that is not in the
// file is not lost: its hooks are then "not recognised" and left alone.
//
// For each tag vX.Y.Z:
//   claude  the hooks object of framework/settings.json at that tag
//   agy     buildAntigravityHooksJson() of bin/cli.js at that tag, for the
//           tags that have it (4.2.0 and later), run from an extracted copy
//           of the tag
//
// Dev tool: not shipped (tools/ is not in package.json "files"). Zero
// dependencies. Needs git and the tags.
//
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

// Loaded on first use: --emit does not need it.
let upgradeModule = null;
const upgrade = new Proxy({}, { get: (_, k) => (upgradeModule || (upgradeModule = require("../bin/hook-upgrade.js")))[k] });

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "bin", "hook-history.json");

function git(args, opts = {}) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, ...opts });
}

function versionKey(v) {
  return v.split(".").map((n) => String(parseInt(n, 10)).padStart(6, "0")).join(".");
}

// Run `script` (node -e) in an extracted copy of the release; → stdout or null.
function atTag(tag, script) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dos-apes-hook-history-"));
  try {
    const archive = path.join(tmp, "tag.tar");
    execFileSync("git", ["archive", "--format=tar", "-o", archive, tag, "bin", "framework", "assets", "package.json"], { cwd: ROOT });
    execFileSync("tar", ["-xf", "tag.tar"], { cwd: tmp });
    const res = spawnSync(process.execPath, ["-e", script], { cwd: tmp, encoding: "utf8" });
    return res.status === 0 ? res.stdout : null;
  } catch (_) {
    return null;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const AGY_SCRIPT =
  "const path=require('path');const cli=require(path.resolve('bin/cli.js'));" +
  "if(typeof cli.buildAntigravityHooksJson!=='function'){process.stdout.write('null');process.exit(0);}" +
  "const proj=path.resolve('proj');" +
  "process.stdout.write(JSON.stringify(cli.buildAntigravityHooksJson({scope:'local'," +
  "hooksJsonPath:path.join(proj,'.agents','hooks.json'),scriptsDir:path.join(proj,'scripts')}),null,2)+'\\n');";
const CLAUDE_SCRIPT =
  "const path=require('path');const cli=require(path.resolve('bin/cli.js'));" +
  "process.stdout.write(cli.customizeSettings({}));";

function agyGroupAt(tag) {
  const out = atTag(tag, AGY_SCRIPT);
  if (!out) return null;
  try {
    const parsed = JSON.parse(out);
    return parsed && parsed[upgrade.AGY_GROUP] ? parsed[upgrade.AGY_GROUP] : null;
  } catch (_) {
    return null;
  }
}

function build() {
  const tags = git(["tag", "--list", "v*"]).split(/\r?\n/).filter((t) => /^v\d+\.\d+\.\d+$/.test(t))
    .sort((a, b) => (versionKey(a.slice(1)) < versionKey(b.slice(1)) ? -1 : 1));
  if (tags.length === 0) throw new Error("no release tags found (git tag --list 'v*'): fetch the tags first");

  const groups = new Map(); // sha256 → versions
  const handlers = new Map(); // event \0 canonical handler → { event, matcher, key, handler, versions }
  for (const tag of tags) {
    const version = tag.slice(1);
    let settings = null;
    try {
      settings = JSON.parse(git(["show", `${tag}:framework/settings.json`]));
    } catch (_) { /* a tag without the file ships no hooks */ }
    for (const item of upgrade.claudeHandlers(settings)) {
      const id = `${item.event}\0${item.matcher}\0${upgrade.canonical(item.handler)}`;
      if (!handlers.has(id)) handlers.set(id, { ...item, versions: [] });
      handlers.get(id).versions.push(version);
    }
    const group = agyGroupAt(tag);
    if (group) {
      const sha = upgrade.agyGroupFingerprint(group);
      if (!groups.has(sha)) groups.set(sha, []);
      groups.get(sha).push(version);
    }
  }
  return {
    note: "Generated by tools/build-hook-history.js from the release tags. Do not edit by hand.",
    versions: tags.map((t) => t.slice(1)),
    agy: { groups: [...groups].map(([sha256, versions]) => ({ sha256, versions })) },
    claude: { handlers: [...handlers.values()] },
  };
}

const emit = process.argv.indexOf("--emit");
if (emit !== -1) {
  const [tag, which] = process.argv.slice(emit + 1);
  const out = atTag(tag, which === "agy" ? AGY_SCRIPT : CLAUDE_SCRIPT);
  if (!out || out === "null") {
    process.stderr.write(`build-hook-history: ${tag} has no ${which} hook file to emit\n`);
    process.exit(1);
  }
  process.stdout.write(out);
  process.exit(0);
}

const text = JSON.stringify(build(), null, 2) + "\n";
if (process.argv.includes("--check")) {
  const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8").replace(/\r\n/g, "\n") : "";
  if (current !== text) {
    process.stderr.write("build-hook-history: bin/hook-history.json is stale; run node tools/build-hook-history.js\n");
    process.exit(1);
  }
  process.stdout.write("build-hook-history: bin/hook-history.json is current\n");
} else {
  fs.writeFileSync(OUT, text);
  process.stdout.write(`build-hook-history: wrote ${path.relative(ROOT, OUT)}\n`);
}
