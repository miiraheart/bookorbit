#!/usr/bin/env node
// A change to how changes are judged comes on its own, with its reason (fork rule: the gate, its lists and its
// baselines are never edited to make a change pass). A guard change is:
//   - any change to the gate and its machinery: scripts/fork/** (gate.sh, host commands, checkers, ratchets),
//     the Fork gate workflow, the checkers' configuration (knip.json, .dependency-cruiser.cjs, .jscpd.json) and
//     client/scripts/validate-styles.mjs;
//   - a line added to scripts/fork/known-*-failures.txt, to a ratchet baseline (scripts/fork/baselines/*,
//     client/scripts/*-baseline.json) or to the lists of background-work.test.ts (UPSTREAM_WITHOUT_JOB,
//     FORK_WITHOUT_JOB_YET, FORK_DEBT_CEILING). Removing a line (a fixed finding, a job source added) is ordinary
//     work and may travel with the code that earns it.
// A change holding a guard change must (1) have a commit whose message carries a line `Guard: <reason>`, and (2)
// change nothing else apart from the rules and skills that describe it (*.md, .agents/**) and the dependency
// manifests a new checker needs (package.json, pnpm-lock.yaml).
// Usage: node check-guard-changes.mjs <diff file> <commits file>
//   diff: `git diff -U0 <base>...<head>`; commits: `git log --format='%H%x1f%B%x1e'` as for check-commits.mjs
import { readFileSync } from "node:fs";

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
for (const line of readFileSync(diffPath, "utf8").split("\n")) {
  const header = line.match(/^diff --git a\/(.+) b\/(.+)$/);
  if (header) {
    current = { path: header[2], added: [], removed: [], hunks: [] };
    files.set(current.path, current);
  } else if (current && line.startsWith("@@")) current.hunks.push(line);
  else if (current && line.startsWith("+") && !line.startsWith("+++")) current.added.push(line.slice(1));
  else if (current && line.startsWith("-") && !line.startsWith("---")) current.removed.push(line.slice(1));
}

/** Why a changed file is a guard change, or null when it is not. */
function guardReason(file) {
  if (GATE_MACHINERY.some((pattern) => pattern.test(file.path))) return "changes the gate or a checker";
  if (ADD_ONLY.some((pattern) => pattern.test(file.path)) && file.added.some((line) => line.trim() && !line.startsWith("#"))) {
    const removedSet = new Set(file.removed);
    if (file.added.some((line) => line.trim() && !removedSet.has(line))) return "adds to a list of excused failures or a baseline";
  }
  if (file.path === JOB_LISTS) {
    const source = readFileSync(JOB_LISTS, "utf8");
    const listed = (name) => {
      const start = source.indexOf(`const ${name}`);
      const end = source.indexOf("};", start);
      return start < 0 ? "" : source.slice(start, end);
    };
    const lists = listed("UPSTREAM_WITHOUT_JOB") + listed("FORK_WITHOUT_JOB_YET");
    if (file.added.some((line) => line.trim() && lists.includes(line.trim()) && !file.removed.includes(line))) return "adds to the job check lists";
    if (file.added.some((line) => /FORK_DEBT_CEILING\s*=/.test(line))) return "changes the job debt ceiling";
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
  .split("\x1e")
  .map((record) => record.split("\x1f")[1] ?? "");
if (!messages.some((message) => /^Guard: \S.{9,}/m.test(message)))
  problems.push('no reason: one of its commits needs a line "Guard: <why this change to the gate is right>" (10 characters or more)');
for (const [path, reason] of guard) console.log(`guard change: ${path} (${reason})`);
for (const problem of problems) console.log(`[FAIL] ${problem}`);
console.log(`Guard changes: ${guard.length} files, ${problems.length ? "refused" : "on their own with their reason"}`);
process.exit(problems.length ? 1 : 0);
