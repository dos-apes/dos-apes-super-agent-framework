#!/usr/bin/env node
"use strict";
//
// check-pack-eol.js — publish gate (M-0018 A4).
//
// npm packs the bytes that are on disk. Most packages up to 4.2.0 were
// published from a Windows checkout whose files git had converted to CRLF;
// bash on macOS and Linux cannot run a CRLF script, so every guard crashed.
//
// This script asks npm which files it would pack from the current directory
// (npm pack --dry-run --json, the same list the packaging tests use) and
// exits 1, naming each file, if any of them contains a CR byte. It runs as
// package.json "prepublishOnly", so `npm publish` from a CRLF checkout
// stops before anything is uploaded.
//
// Zero dependencies. Lives outside framework/ and is not in the tarball.
//
// Usage:  node tools/check-pack-eol.js     (from the package root)
// Exit:   0 no packed file contains a CR byte
//         1 at least one does, or the file list could not be read
//

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const CR = 0x0d;

// packedFiles(root) → forward-slash paths, relative to root, of the files
// npm would put in the tarball. Throws when npm cannot say.
function packedFiles(root) {
  const res = spawnSync("npm pack --dry-run --json", {
    cwd: root,
    shell: true,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  let files;
  try {
    files = JSON.parse(res.stdout)[0].files;
  } catch (_) {
    files = null;
  }
  if (res.status !== 0 || !Array.isArray(files) || files.length === 0) {
    throw new Error(String(res.stderr || res.stdout || (res.error && res.error.message) || "no output").trim());
  }
  return files.map((f) => f.path.replace(/\\/g, "/")).sort();
}

// filesWithCr(root, files) → the subset of files that contain a CR byte.
function filesWithCr(root, files) {
  return files.filter((rel) => fs.readFileSync(path.join(root, rel)).includes(CR));
}

function main() {
  const root = process.cwd();
  let files;
  try {
    files = packedFiles(root);
  } catch (err) {
    process.stderr.write(`check-pack-eol: could not list the files npm would pack — refusing.\n${err.message}\n`);
    return 1;
  }
  const bad = filesWithCr(root, files);
  if (bad.length > 0) {
    process.stderr.write(
      `check-pack-eol: ${bad.length} of ${files.length} packed files contain a CR byte:\n` +
      bad.map((f) => `  ${f}`).join("\n") + "\n" +
      "Do not publish from this tree. bash on macOS and Linux cannot run a CRLF script.\n" +
      "Publish from a fresh clone (.gitattributes checks every text file out as LF) and\n" +
      "confirm `git ls-files --eol` shows no w/crlf entry.\n",
    );
    return 1;
  }
  process.stdout.write(`check-pack-eol: ${files.length} files, none contains a CR byte\n`);
  return 0;
}

if (require.main === module) {
  process.exit(main());
}

module.exports = { packedFiles, filesWithCr };
