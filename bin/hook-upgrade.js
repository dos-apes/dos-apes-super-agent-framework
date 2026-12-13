"use strict";
//
// hook-upgrade.js — upgrade the hooks a re-install finds already in place
// (M-0021 E). Used by bin/cli.js. Zero dependencies; pure functions over the
// text of the file, so the installer decides whether anything is written.
//
// The rule, for both runtimes: a hook is replaced only when it is, exactly,
// something a release of this framework wrote. bin/hook-history.json lists
// those shapes (made from the release tags by tools/build-hook-history.js).
// Anything else is the project's own and is left as it is, and reported.
//
// Antigravity, .agents/hooks.json
//   The framework owns one group, "dos-apes". It is compared as a whole:
//     this version's group            → nothing to do
//     a group some release wrote      → replaced with this version's
//     anything else (an edit)         → reported and left alone
//     no such group                   → reported and left alone: the
//                                       project removed it, or the file is
//                                       not one the framework wrote
//   Only the bytes of that one group change. Every other group keeps its
//   bytes, whatever its formatting.
//
// Claude Code, .claude/settings.json
//   There is no framework-owned group: the framework's hooks sit beside the
//   project's in the same lists. So the unit is one handler, and only one
//   whose command runs a framework script (scripts/<name>.sh or .js):
//     this version's handler          → nothing to do
//     a handler some release wrote    → replaced with this version's
//     an edited handler               → reported and left alone
//     missing                         → added only when it first shipped
//                                       after the version recorded in the
//                                       file (env.DOS_APES_VERSION): then the
//                                       file predates it. A hook that the
//                                       recorded version had was removed by
//                                       the project and is not put back. A
//                                       file that records no version gets
//                                       nothing added.
//   Only the "hooks" value and the recorded version are rewritten. The
//   permissions, the MCP servers and every other key keep their bytes.
//   Handlers that run no framework script (the session banner, the Stop
//   review prompt, the project's own) are never touched.
//

const crypto = require("crypto");

const AGY_GROUP = "dos-apes";

// ─── JSON with positions ────────────────────────────────────────────────────

// Parse JSON text into nodes that remember where they are:
//   { type, start, end, value?, members?: [{ key, keyStart, node }], items? }
// Throws on anything JSON.parse would refuse (the caller checks with
// JSON.parse first; this parser only has to agree with it on valid text).
function locate(text) {
  let i = 0;
  const ws = () => {
    while (i < text.length && /\s/.test(text[i])) i++;
  };
  const fail = (what) => {
    throw new Error(`not valid JSON at offset ${i}: ${what}`);
  };
  function string() {
    const start = i;
    i++;
    while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    if (i >= text.length) fail("unterminated string");
    i++;
    return { type: "string", start, end: i, value: JSON.parse(text.slice(start, i)) };
  }
  function value() {
    ws();
    const start = i;
    const ch = text[i];
    if (ch === "{") {
      i++;
      const members = [];
      ws();
      if (text[i] === "}") {
        i++;
        return { type: "object", start, end: i, members };
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail("expected a member name");
        const key = string();
        ws();
        if (text[i] !== ":") fail("expected ':'");
        i++;
        const node = value();
        members.push({ key: key.value, keyStart: key.start, node });
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "}") {
          i++;
          return { type: "object", start, end: i, members };
        }
        fail("expected ',' or '}'");
      }
    }
    if (ch === "[") {
      i++;
      const items = [];
      ws();
      if (text[i] === "]") {
        i++;
        return { type: "array", start, end: i, items };
      }
      for (;;) {
        items.push(value());
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "]") {
          i++;
          return { type: "array", start, end: i, items };
        }
        fail("expected ',' or ']'");
      }
    }
    if (ch === '"') return string();
    const m = /^(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i));
    if (!m) fail("unexpected character");
    i += m[0].length;
    return { type: "scalar", start, end: i, value: JSON.parse(m[0]) };
  }
  const root = value();
  ws();
  if (i !== text.length) fail("text after the end");
  return root;
}

const member = (node, key) => (node && node.type === "object" ? node.members.find((m) => m.key === key) : undefined);

// The file's own indentation unit and line ending.
function styleOf(text) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const m = /\n([ \t]+)\S/.exec(text);
  return { eol, unit: m ? m[1] : "  " };
}

// `value` as JSON in the file's style, for a member `depth` levels deep.
function render(value, style, depth) {
  const pad = style.unit.repeat(depth);
  return JSON.stringify(value, null, style.unit).split("\n").map((line, n) => (n === 0 ? line : pad + line)).join(style.eol);
}

// Apply [{ start, end, text }] replacements, which must not overlap.
function splice(text, edits) {
  let out = text;
  for (const e of [...edits].sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

// ─── Comparing ──────────────────────────────────────────────────────────────

// JSON with object keys sorted: two values are the same hook exactly when
// their canonical texts are equal.
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

const ADAPTER_RE = /node\s+(?:"[^"]*runtime-hook-adapter\.js"|\S*runtime-hook-adapter\.js)/g;

// The group with the adapter's path taken out of every command: a local
// install names it relative to the hooks file, a global one by absolute path.
function normaliseAgyGroup(group) {
  return JSON.parse(JSON.stringify(group), (key, value) =>
    key === "command" && typeof value === "string" ? value.replace(ADAPTER_RE, "node <adapter>") : value);
}

function agyGroupFingerprint(group) {
  return crypto.createHash("sha256").update(canonical(normaliseAgyGroup(group))).digest("hex");
}

function versionKey(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v || "").trim());
  return m ? m.slice(1).map((n) => n.padStart(6, "0")).join(".") : null;
}

// ─── Describing a change ────────────────────────────────────────────────────

// Every handler of an agy group as { event, label, timeout, same }.
function agyItems(group) {
  const out = [];
  for (const [event, entries] of Object.entries(group && typeof group === "object" ? group : {})) {
    for (const entry of Array.isArray(entries) ? entries : []) {
      const handlers = entry && Array.isArray(entry.hooks) ? entry.hooks : [entry];
      for (const h of handlers) {
        if (!h || typeof h !== "object") continue;
        const command = typeof h.command === "string" ? h.command : "";
        const m = /--mode\s+(\S+)(?:\s+([\w.-]+\.(?:sh|js)))?/.exec(command);
        const label = m ? (m[2] ? `${m[1]} ${m[2]}` : m[1]) : command || String(h.type);
        out.push({
          event,
          label,
          timeout: h.timeout,
          same: canonical([entry && entry.matcher, normaliseAgyGroup({ h }).h]),
        });
      }
    }
  }
  return out;
}

// Lines saying how `next` differs from `prev` (both lists of items).
function describeChanges(prev, next) {
  const lines = [];
  const id = (x) => `${x.event}\0${x.label}`;
  const before = new Map(prev.map((x) => [id(x), x]));
  const after = new Map(next.map((x) => [id(x), x]));
  for (const x of next) {
    const old = before.get(id(x));
    if (!old) lines.push(`+ ${x.event} ${x.label} (timeout ${x.timeout})`);
    else if (old.same !== x.same) {
      lines.push(old.timeout !== x.timeout
        ? `~ ${x.event} ${x.label}: timeout ${old.timeout} → ${x.timeout}`
        : `~ ${x.event} ${x.label}: command or matcher changed`);
    }
  }
  for (const x of prev) if (!after.has(id(x))) lines.push(`- ${x.event} ${x.label}`);
  return lines;
}

// ─── Antigravity: .agents/hooks.json ────────────────────────────────────────

// → { status, text, changes: [line], from: [version] }
//   status  "current"   nothing to do
//           "upgraded"  a group some release wrote was replaced
//           "absent"    the file has no framework group: left alone
//           "edited"    the group is not one any release wrote: left alone;
//                       `changes` says what this version's group would change
//           "invalid"   the file is not a JSON object: left alone
//   text    the new file text (the old text unless upgraded)
function upgradeAgyHooksText(text, { current, history }) {
  const same = { text, changes: [], from: [] };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { ...same, status: "invalid", reason: err.message };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ...same, status: "invalid", reason: "the top level is not an object" };
  }
  const root = locate(text);
  const style = styleOf(text);
  const group = member(root, AGY_GROUP);

  // No framework group: the project took it out, or the file is another
  // tool's. Nothing here is the framework's to change, so nothing is written.
  if (!group) return { ...same, status: "absent" };

  const existing = parsed[AGY_GROUP];
  if (canonical(existing) === canonical(current)) return { ...same, status: "current" };

  const changes = describeChanges(agyItems(existing), agyItems(current));
  const print = agyGroupFingerprint(existing);
  const known = ((history && history.agy && history.agy.groups) || []).find((g) => g.sha256 === print);
  const isCurrentShape = print === agyGroupFingerprint(current);
  if (!known && !isCurrentShape) return { ...same, status: "edited", changes };

  return {
    status: "upgraded",
    text: splice(text, [{ start: group.node.start, end: group.node.end, text: render(current, style, 1) }]),
    changes: changes.length ? changes : ["~ the path of scripts/runtime-hook-adapter.js"],
    from: known ? known.versions : [],
  };
}

// ─── Claude Code: .claude/settings.json ─────────────────────────────────────

// The framework script a handler runs ("scripts/guard-main-branch.sh"), or
// null. run-hook.js is the launcher, not the hook: the script it is given is.
function frameworkScript(handler) {
  if (!handler || handler.type !== "command" || typeof handler.command !== "string") return null;
  const found = handler.command.match(/scripts\/[\w.-]+\.(?:sh|js)\b/g) || [];
  const own = found.filter((s) => s !== "scripts/run-hook.js");
  return own.length ? own[own.length - 1] : null;
}

// Every handler of a settings object that runs a framework script:
// [{ event, matcher, key, handler }], in file order.
function claudeHandlers(settings) {
  const out = [];
  const hooks = settings && settings.hooks && typeof settings.hooks === "object" ? settings.hooks : {};
  for (const [event, groups] of Object.entries(hooks)) {
    for (const group of Array.isArray(groups) ? groups : []) {
      for (const handler of group && Array.isArray(group.hooks) ? group.hooks : []) {
        const key = frameworkScript(handler);
        if (key) out.push({ event, matcher: typeof group.matcher === "string" ? group.matcher : "", key, handler });
      }
    }
  }
  return out;
}

// → { status, text, changes, edited: [line], notAdded: [line], from, to }
//   status  "current" | "upgraded" | "invalid" | "newer" | "no-hooks"
//   current   this version's settings object (its hooks are the target)
//   version   this version
function upgradeClaudeSettingsText(text, { current, history, version }) {
  const result = { status: "current", text, changes: [], edited: [], notAdded: [], from: null, to: version };
  let settings;
  try {
    settings = JSON.parse(text);
  } catch (err) {
    return { ...result, status: "invalid", reason: err.message };
  }
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    return { ...result, status: "invalid", reason: "the top level is not an object" };
  }
  if (!settings.hooks || typeof settings.hooks !== "object" || Array.isArray(settings.hooks)) {
    return { ...result, status: "no-hooks" };
  }

  const recorded = settings.env && typeof settings.env.DOS_APES_VERSION === "string" ? settings.env.DOS_APES_VERSION : null;
  const recordedKey = versionKey(recorded);
  result.from = recorded;
  if (recordedKey && recordedKey > versionKey(version)) return { ...result, status: "newer" };

  const shipped = (history && history.claude && history.claude.handlers) || [];
  const hooks = JSON.parse(JSON.stringify(settings.hooks));
  const wanted = claudeHandlers(current);

  // Where each framework handler of the file is: event + key → [{ group, index }]
  const present = (event, key) => {
    const out = [];
    for (const group of Array.isArray(hooks[event]) ? hooks[event] : []) {
      if (!group || !Array.isArray(group.hooks)) continue;
      group.hooks.forEach((h, index) => {
        if (frameworkScript(h) === key) out.push({ group, index });
      });
    }
    return out;
  };

  for (const want of wanted) {
    const label = `${want.event} ${want.key}`;
    const found = present(want.event, want.key);
    if (found.length > 0) {
      for (const { group, index } of found) {
        const have = group.hooks[index];
        if (canonical(have) === canonical(want.handler)) continue;
        const wasShipped = shipped.some((s) => s.event === want.event && s.key === want.key && canonical(s.handler) === canonical(have));
        if (!wasShipped) {
          result.edited.push(`${label}: edited in this file, left alone (this version ships: ${JSON.stringify(want.handler.command)}, timeout ${want.handler.timeout})`);
          continue;
        }
        group.hooks[index] = JSON.parse(JSON.stringify(want.handler));
        result.changes.push(have.timeout !== want.handler.timeout
          ? `~ ${label}: timeout ${have.timeout} → ${want.handler.timeout}`
          : `~ ${label}: command changed`);
      }
      continue;
    }

    // Missing. Added only when the file predates the hook.
    const versions = shipped.filter((s) => s.event === want.event && s.key === want.key).flatMap((s) => s.versions);
    const first = versions.map(versionKey).filter(Boolean).sort()[0] || null;
    if (!recordedKey) {
      result.notAdded.push(`${label}: not added — the file does not record which version wrote it (env.DOS_APES_VERSION), so a hook it lacks cannot be told from one that was removed`);
      continue;
    }
    if (first && first <= recordedKey) {
      result.notAdded.push(`${label}: not added — version ${recorded} shipped it, so it was removed from this file`);
      continue;
    }
    addHandler(hooks, current, want);
    result.changes.push(`+ ${label} (timeout ${want.handler.timeout})`);
  }

  const edits = [];
  const root = locate(text);
  const style = styleOf(text);
  if (result.changes.length > 0) {
    const node = member(root, "hooks").node;
    edits.push({ start: node.start, end: node.end, text: render(hooks, style, 1) });
  }
  // The recorded version moves with the hooks: it is what says, next time,
  // that a hook missing from this file was removed here.
  if (recorded && recorded !== version) {
    const node = member(member(root, "env").node, "DOS_APES_VERSION").node;
    edits.push({ start: node.start, end: node.end, text: JSON.stringify(version) });
    result.changes.push(`~ recorded version ${recorded} → ${version}`);
  }
  if (edits.length === 0) return result;
  return { ...result, status: "upgraded", text: splice(text, edits) };
}

// Put `want.handler` into `hooks` where this version's settings have it:
// beside its neighbours when they are there, else in a group of its own.
function addHandler(hooks, current, want) {
  const fresh = JSON.parse(JSON.stringify(want.handler));
  const sourceGroup = (current.hooks[want.event] || []).find((g) => Array.isArray(g.hooks) && g.hooks.includes(want.handler));
  const siblings = sourceGroup ? sourceGroup.hooks : [want.handler];
  const at = siblings.indexOf(want.handler);
  if (!Array.isArray(hooks[want.event])) hooks[want.event] = [];
  const groups = hooks[want.event].filter((g) => g && Array.isArray(g.hooks) && (typeof g.matcher === "string" ? g.matcher : "") === want.matcher);
  const indexOf = (group, sibling) => group.hooks.findIndex((h) =>
    frameworkScript(sibling) ? frameworkScript(h) === frameworkScript(sibling) : canonical(h) === canonical(sibling));

  for (const group of groups) {
    // After the nearest neighbour that comes before it …
    for (let n = at - 1; n >= 0; n--) {
      const i = indexOf(group, siblings[n]);
      if (i !== -1) {
        group.hooks.splice(i + 1, 0, fresh);
        return;
      }
    }
    // … or before the nearest that comes after it.
    for (let n = at + 1; n < siblings.length; n++) {
      const i = indexOf(group, siblings[n]);
      if (i !== -1) {
        group.hooks.splice(i, 0, fresh);
        return;
      }
    }
  }
  // No neighbour anywhere: a group of its own, placed first when it is first
  // in this version's list (the Stop gate runs before the review prompt).
  const group = { ...(sourceGroup || {}), hooks: [fresh] };
  const sourceIndex = (current.hooks[want.event] || []).indexOf(sourceGroup);
  if (sourceIndex === 0 && at === 0) hooks[want.event].unshift(group);
  else hooks[want.event].push(group);
}

module.exports = {
  AGY_GROUP,
  locate,
  canonical,
  agyGroupFingerprint,
  normaliseAgyGroup,
  claudeHandlers,
  frameworkScript,
  describeChanges,
  upgradeAgyHooksText,
  upgradeClaudeSettingsText,
  versionKey,
};
