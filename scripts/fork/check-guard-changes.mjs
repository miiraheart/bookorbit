#!/usr/bin/env node
// A change to how changes are judged comes on its own, with its reason (fork rule: the gate, its lists and its
// baselines are never edited to make a change pass). A guard change is:
//   - any change to the gate and its machinery: scripts/fork/** (gate.sh, host commands, checkers, ratchets),
//     the Fork gate workflow, the checkers' configuration (knip.json, .dependency-cruiser.cjs, .jscpd.json) and
//     client/scripts/validate-styles.mjs; a rename counts by both its old and its new path;
//   - an entry added to scripts/fork/known-*-failures.txt, to a ratchet baseline (scripts/fork/baselines/*,
//     client/scripts/*-baseline.json) or to the lists of background-work.test.ts (UPSTREAM_WITHOUT_JOB,
//     FORK_WITHOUT_JOB_YET), a count raised in a baseline, or FORK_DEBT_CEILING raised. Removing an entry, lowering a
//     count or lowering the ceiling (a fixed finding, a job source added) is ordinary work and may travel with the
//     code that earns it. An entry is compared by what it names (a list line; a baseline file and utility), so moving
//     an allowance from one file to another is an addition.
// A change holding a guard change must (1) have a commit whose message carries a line `Guard: <reason>`, and (2)
// change nothing else apart from the rules and skills that describe it (*.md, .agents/**) and the dependency
// manifests a new checker needs (package.json, pnpm-lock.yaml).
// Usage: node check-guard-changes.mjs <diff file> <commits file>
//   diff: `git diff -U0 <base>...<head>`; commits: `git log -z --format='%H%n%B'` as for check-commits.mjs
import { existsSync, readFileSync } from "node:fs";

const GATE_MACHINERY = [
  /^scripts\/fork\/(?!baselines\/|known-[a-z]+-failures\.txt$)/,
  /^\.github\/workflows\/fork-gate\.yml$/,
  /^(knip\.json|\.dependency-cruiser\.cjs|\.jscpd\.json)$/,
  /^client\/scripts\/validate-styles\.mjs$/,
];
const ADD_ONLY = [/^scripts\/fork\/known-[a-z]+-failures\.txt$/, /^scripts\/fork\/baselines\//, /^client\/scripts\/[a-z-]+-baseline\.json$/];
const JOB_LISTS = "server/src/modules/architecture/background-work.test.ts";
const DESCRIBING = [/\.md$/, /^\.agents\//, /^(package\.json|pnpm-lock\.yaml)$/];

const [diffPath, commitsPath] = process.argv.slice(2);
const files = new Map();
let current = null;
let hunk = null;
for (const line of readFileSync(diffPath, "utf8").split("\n")) {
  const header = line.match(/^diff --git a\/(.+) b\/(.+)$/);
  const range = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
  if (header) {
    current = { path: header[2], from: header[1], added: [], removed: [], hunks: [] };
    files.set(current.path, current);
    hunk = null;
  } else if (current && line.startsWith("rename from ")) current.from = line.slice("rename from ".length);
  else if (current && range) {
    hunk = { newStart: Number(range[3]), newCount: range[4] === undefined ? 1 : Number(range[4]), removed: [] };
    current.hunks.push(hunk);
  } else if (hunk && line.startsWith("+")) current.added.push(line.slice(1));
  else if (hunk && line.startsWith("-")) {
    current.removed.push(line.slice(1));
    hunk.removed.push(line.slice(1));
  }
}

/** The file as it was before the change: the new file with each -U0 hunk put back. */
function before(file) {
  const now = existsSync(file.path) ? readFileSync(file.path, "utf8").split("\n") : [];
  const lines = [...now];
  for (const h of [...file.hunks].sort((a, b) => b.newStart - a.newStart)) {
    const at = h.newCount === 0 ? h.newStart : h.newStart - 1;
    lines.splice(at, h.newCount, ...h.removed);
  }
  return { before: lines.join("\n"), after: now.join("\n") };
}

/** Each entry of a list or baseline and its count: a line of a text list, or a numeric leaf of a JSON baseline. */
function entries(text, json) {
  const counts = new Map();
  const add = (key, n) => counts.set(key, (counts.get(key) ?? 0) + n);
  if (!text.trim()) return counts;
  if (json) {
    const walk = (value, key) => {
      if (typeof value === "number") add(key, value);
      else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) walk(v, `${key}/${k}`);
      else add(`${key}=${JSON.stringify(value)}`, 1);
    };
    walk(JSON.parse(text), "");
  } else for (const line of text.split("\n")) if (line.trim() && !line.startsWith("#")) add(line, 1);
  return counts;
}

function raisesEntries(file) {
  let versions;
  try {
    const { before: old, after: now } = before(file);
    const json = file.path.endsWith(".json");
    versions = [entries(old, json), entries(now, json)];
  } catch (error) {
    return `cannot read the old and new list: ${error.message}`;
  }
  const [old, now] = versions;
  const raised = [...now].filter(([key, n]) => n > (old.get(key) ?? 0));
  return raised.length ? `adds to a list of excused failures or a baseline (${raised[0][0]}${raised.length > 1 ? ` and ${raised.length - 1} more` : ""})` : null;
}

/** Why a changed file is a guard change, or null when it is not. */
function guardReason(file) {
  if (GATE_MACHINERY.some((pattern) => pattern.test(file.path) || pattern.test(file.from))) return "changes the gate or a checker";
  if (ADD_ONLY.some((pattern) => pattern.test(file.path))) return raisesEntries(file);
  if (file.path === JOB_LISTS) {
    const source = readFileSync(JOB_LISTS, "utf8");
    const listed = (name) => {
      const start = source.indexOf(`const ${name}`);
      const end = source.indexOf("};", start);
      return start < 0 ? "" : source.slice(start, end);
    };
    const lists = listed("UPSTREAM_WITHOUT_JOB") + listed("FORK_WITHOUT_JOB_YET");
    if (file.added.some((line) => line.trim() && lists.includes(line.trim()) && !file.removed.includes(line))) return "adds to the job check lists";
    const ceiling = (lines) => lines.map((line) => line.match(/FORK_DEBT_CEILING\s*=\s*(\d+)/)).find(Boolean)?.[1];
    const [was, now] = [ceiling(file.removed), ceiling(file.added)];
    if (now !== undefined && (was === undefined || Number(now) > Number(was))) return "raises the job debt ceiling";
  }
  return null;
}

const guard = [...files.values()].map((file) => [file.path, guardReason(file)]).filter(([, reason]) => reason);
if (guard.length === 0) {
  console.log(`Guard changes: none in ${files.size} changed files`);
  process.exit(0);
}
const problems = [];
const others = [...files.keys()].filter((path) => !guard.some(([g]) => g === path) && !DESCRIBING.some((pattern) => pattern.test(path)));
if (others.length) problems.push(`mixed with other work: a guard change comes on its own. Move these to their own change: ${others.join(", ")}`);
const messages = readFileSync(commitsPath, "utf8")
  .split("\0")
  .map((record) => record.replace(/^\n+/, ""))
  .map((record) => (record.includes("\n") ? record.slice(record.indexOf("\n") + 1) : ""));
if (!messages.some((message) => /^Guard: \S.{9,}/m.test(message)))
  problems.push('no reason: one of its commits needs a line "Guard: <why this change to the gate is right>" (10 characters or more)');
for (const [path, reason] of guard) console.log(`guard change: ${path} (${reason})`);
for (const problem of problems) console.log(`[FAIL] ${problem}`);
console.log(`Guard changes: ${guard.length} files, ${problems.length ? "refused" : "on their own with their reason"}`);
process.exit(problems.length ? 1 : 0);
