#!/usr/bin/env node
// A change to how changes are judged comes on its own, with its reason (fork rule: the gate, its lists and its
// baselines are never edited to make a change pass). A guard change is:
//   - any change to the gate and its machinery: scripts/fork/** (gate.sh, host commands, checkers, ratchets),
//     the Fork gate workflow and the setup action it runs, the checkers' configuration (knip.json,
//     .dependency-cruiser.cjs, .jscpd.json), the client scripts the gate runs or imports for wording and styles (with what they import and their specs), the lint, test and type settings of both sides,
//     ui-registry.spec.ts, and background-work.test.ts outside its two lists and its ceiling;
//   - an entry added to scripts/fork/known-*-failures.txt (the `# upstream:` line counts as one), to a ratchet
//     baseline (scripts/fork/baselines/*, client/scripts/*-baseline.json) or to the lists of background-work.test.ts
//     (UPSTREAM_WITHOUT_JOB, FORK_WITHOUT_JOB_YET), a count raised in a baseline, or FORK_DEBT_CEILING raised.
//     Removing an entry, lowering a count or lowering the ceiling (a fixed finding, a job source added) is ordinary
//     work and may travel with the code that earns it. An entry is compared by what it names (the first two columns
//     of a known-failures line, the whole line of a text baseline, a key of a JSON baseline, or the value of a list
//     in one), per file and per list, so moving an allowance from one file or list to another is an addition, and
//     rewording the reason of a known failure is not.
// The one exception: a new entry in a ratchet baseline (a line a text baseline did not hold at all, a key a JSON
// baseline did not have) may travel with the code change that causes it when a commit of the change carries a line
// `Ratchet: <reason>` (10 characters or more, read as ratchet.mjs reads it). Each one is printed under "ratchet
// additions", and the pull request description must list it on a line of its own: the runner writes the description
// to the file FORK_GATE_PR_BODY names; without it (the host runner) the check notes that it was not made. A count
// raised in a baseline stays a guard change.
// A gate file that comes unchanged from an accepted upstream release (check-upstream-files.sh) is not a guard change; it
// is printed by name.
// A change holding a guard change must (1) have a commit whose message carries a line `Guard: <reason>`, and (2)
// change nothing else apart from the rules and skills that describe it (*.md, .agents/**) and the dependency
// manifests a new checker needs (package.json, pnpm-lock.yaml).
// Usage: node check-guard-changes.mjs <diff file> <commits file> [upstream files], from the root of the tree the diff ends at.
//   diff: `git diff --no-renames -U0` from where the change starts to that tree, with the options the runners pass (plain a/ and b/ prefixes,
//   no colour, no external diff); commits: `git log -z --format='%H%n%B'` as for check-commits.mjs.
// Whatever cannot be read for certain (a line of the diff, a path, a tree that does not match the diff) fails.
// A runner that mounts reviewed copies over files of the tree, or lets the judged code run in it first, writes the
// judged commit's own lists and baselines, at the same paths, to the folder FORK_GATE_JUDGED names; the checker then
// reads them from there, never from the tree.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const GATE_MACHINERY = [
  /^scripts\/fork\/(?!baselines\/|known-[^/]+-failures\.txt$)/,
  /^\.github\/workflows\/fork-gate\.yml$/,
  /^\.github\/actions\/setup-node-pnpm\//,
  /^(knip\.json|\.dependency-cruiser\.cjs|\.jscpd\.json)$/,
  /^client\/scripts\/(validate-styles|validate-locales|palette-colours|raw-styles|raw-style-baseline|locale-(?:configuration|catalog-validation|message-validation|source-keys|protected-terms))(\.spec)?\.mjs$/,
  /^(client|server)\/(eslint\.config\.[^/]+|\.oxlintrc\.json|vitest\.config\.[^/]+|tsconfig[^/]*\.json)$/,
  /^client\/src\/__tests__\/ui-registry\.spec\.ts$/,
];
const KNOWN_FAILURES = /^scripts\/fork\/known-[^/]+-failures\.txt$/;
const RATCHETED = [/^scripts\/fork\/baselines\/[^/]+\.txt$/, /^client\/scripts\/[^/]+-baseline\.json$/];
const ADD_ONLY = [KNOWN_FAILURES, /^scripts\/fork\/baselines\//, /^client\/scripts\/[^/]+-baseline\.json$/];
const JUDGED = process.env.FORK_GATE_JUDGED;
const JOB_LISTS = "server/src/modules/architecture/background-work.test.ts";
const JOB_LIST_NAMES = ["UPSTREAM_WITHOUT_JOB", "FORK_WITHOUT_JOB_YET"];
const DESCRIBING = [/\.md$/, /^\.agents\//, /^(package\.json|pnpm-lock\.yaml)$/];
const EXTENDED_HEADER = /^(index |old mode |new mode |deleted file mode |new file mode |--- |\+\+\+ |Binary files )/;

/** A path as git writes it in a header: plain, or in double quotes with C escapes and octal bytes. */
function unquote(text) {
  if (!text.startsWith('"')) return { path: text, rest: "" };
  const bytes = [];
  const escapes = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 };
  let i = 1;
  for (; i < text.length && text[i] !== '"'; i++) {
    if (text[i] !== "\\") bytes.push(...Buffer.from(text[i]));
    else if (/[0-7]/.test(text[i + 1] ?? "")) {
      bytes.push(parseInt(text.slice(i + 1, i + 4), 8));
      i += 3;
    } else if (escapes[text[i + 1]] !== undefined) bytes.push(escapes[text[++i]]);
    else return null;
  }
  if (i >= text.length) return null;
  return { path: Buffer.from(bytes).toString("utf8"), rest: text.slice(i + 1) };
}

/** The path of `diff --git a/P b/P`: with renames off, both sides name the same file. */
function headerPath(rest) {
  if (rest.startsWith('"')) {
    const a = unquote(rest);
    const b = a && a.rest.startsWith(" ") ? unquote(a.rest.slice(1)) : null;
    if (!b || b.rest || !a.path.startsWith("a/") || !b.path.startsWith("b/") || a.path.slice(2) !== b.path.slice(2)) return null;
    return a.path.slice(2);
  }
  const half = (rest.length - 1) / 2;
  const [a, b] = [rest.slice(0, half), rest.slice(half + 1)];
  if (!Number.isInteger(half) || rest[half] !== " " || !a.startsWith("a/") || !b.startsWith("b/") || a.slice(2) !== b.slice(2)) return null;
  return a.slice(2);
}

/** The changed files and their -U0 hunks, or the first line that cannot be read for certain. */
function parseDiff(text) {
  const files = new Map();
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  let current = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const where = `line ${i + 1} of the diff`;
    if (line.startsWith("diff --git ")) {
      const path = headerPath(line.slice("diff --git ".length));
      if (path === null) return { error: `${where} names no file that can be read: ${line.slice(0, 120)}` };
      current = { path, added: [], removed: [], hunks: [] };
      files.set(path, current);
      continue;
    }
    const range = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (current && range) {
      const hunk = { newStart: Number(range[3]), newCount: range[4] === undefined ? 1 : Number(range[4]), removed: [], added: [] };
      let [oldLeft, newLeft] = [range[2] === undefined ? 1 : Number(range[2]), hunk.newCount];
      while (oldLeft + newLeft > 0) {
        const body = lines[++i];
        if (body === undefined) return { error: `the diff ends inside a hunk of ${current.path}` };
        if (body.startsWith("\\")) continue;
        if (body.startsWith("-") && oldLeft > 0) {
          hunk.removed.push(body.slice(1));
          oldLeft -= 1;
        } else if (body.startsWith("+") && newLeft > 0) {
          hunk.added.push(body.slice(1));
          newLeft -= 1;
        } else return { error: `line ${i + 1} of the diff does not belong to the hunk of ${current.path}: ${body.slice(0, 120)}` };
      }
      while ((lines[i + 1] ?? "").startsWith("\\")) i += 1;
      current.hunks.push(hunk);
      current.added.push(...hunk.added);
      current.removed.push(...hunk.removed);
      continue;
    }
    if (current && line.startsWith("Binary files ") && [...ADD_ONLY, ...RATCHETED].concat(new RegExp(`^${JOB_LISTS}$`)).some((list) => list.test(current.path)))
      return { error: `${current.path} is binary to git, so its additions cannot be read` };
    if (current && EXTENDED_HEADER.test(line)) continue;
    return { error: `${where} cannot be read: ${line.slice(0, 120)}` };
  }
  return { files };
}

/** The file before and after the change: the tree's file, and that file with each -U0 hunk put back. */
function versions(file) {
  const source = JUDGED ? path.join(JUDGED, file.path) : file.path;
  const exists = existsSync(source);
  const now = exists ? readFileSync(source, "utf8").split("\n") : [];
  for (const h of file.hunks) {
    const at = h.newCount === 0 ? h.newStart : h.newStart - 1;
    if (now.slice(at, at + h.newCount).join("\n") !== h.added.join("\n"))
      throw new Error(`the tree's ${file.path} does not match the diff at line ${h.newStart}: the diff is not of this tree`);
  }
  const lines = [...now];
  for (const h of [...file.hunks].sort((a, b) => b.newStart - a.newStart)) lines.splice(h.newCount === 0 ? h.newStart : h.newStart - 1, h.newCount, ...h.removed);
  const before = lines.join("\n");
  return { before: before.trim() ? before : null, after: exists ? now.join("\n") : null };
}

/** Each entry of a list or baseline and its count: a list line or its name columns, or a leaf of a JSON baseline. */
function entries(text, json, columns) {
  const counts = new Map();
  const add = (key, n) => counts.set(key, (counts.get(key) ?? 0) + n);
  if (!text?.trim()) return counts;
  if (json) {
    const walk = (value, key) => {
      if (typeof value === "number") add(key, value);
      else if (Array.isArray(value)) for (const item of value) typeof item === "object" && item ? walk(item, `${key}[]`) : add(`${key}[]=${JSON.stringify(item)}`, 1);
      else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) walk(v, `${key}/${k}`);
      else add(key, 1);
    };
    walk(JSON.parse(text), "");
    return counts;
  }
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (/^#\s*upstream:/.test(line)) add(line.replace(/\s+/g, " "), 1);
    else if (line && !line.startsWith("#")) add(columns ? line.split(/\s+/).slice(0, 2).join("\t") : line.replace(/\s+/g, " "), 1);
  }
  return counts;
}

const named = (keys) => `${keys[0]}${keys.length > 1 ? ` and ${keys.length - 1} more` : ""}`;

/** The entries a list or baseline gains: new ones it did not hold at all, and ones whose count went up. */
function gainedEntries(file) {
  const { before, after } = versions(file);
  const json = file.path.endsWith(".json");
  const columns = KNOWN_FAILURES.test(file.path);
  const [old, now] = [entries(before, json, columns), entries(after, json, columns)];
  const gained = [...now].filter(([key, n]) => n > (old.get(key) ?? 0)).map(([key]) => key);
  const fresh = gained.filter((key) => !old.has(key));
  const shown = fresh.flatMap((key) => (json ? [`${key.replace(/^\//, "")} = ${now.get(key)}`] : Array(now.get(key)).fill(key)));
  return { gained, fresh: shown, raised: fresh.length < gained.length };
}

/** The reasons the commits give for a baseline to gain an entry, read as ratchet.mjs reads them. */
function ratchetReasons(messages) {
  const reasons = [];
  for (const message of messages)
    for (const [, reason] of message.matchAll(/^Ratchet: (\S.*)$/gm)) {
      if (reason.trim().length >= 10) reasons.push(reason.trim());
      else console.log(`note: "Ratchet: ${reason}" is not taken, a reason needs 10 characters or more`);
    }
  return reasons;
}

/** The two lists and the ceiling of background-work.test.ts, and the rest of the file with them taken out. */
function jobCheck(text) {
  if (text === null) return null;
  let rest = text;
  const lists = {};
  for (const name of JOB_LIST_NAMES) {
    const found = rest.match(new RegExp(`(const ${name}: Record<string, string> = \\{)([^]*?)(\\};)`));
    if (!found) return null;
    const keys = [];
    for (const line of found[2].split("\n")) {
      if (!line.trim() || /^\s*\/\//.test(line)) continue;
      const entry = line.match(/^\s*'([^']+)':\s*'[^']*',?\s*$/);
      if (!entry) return null;
      keys.push(entry[1]);
    }
    lists[name] = keys;
    rest = rest.replace(found[0], `${found[1]}<${name}>${found[3]}`);
  }
  const ceiling = rest.match(/^const FORK_DEBT_CEILING = (\d+);$/m);
  if (!ceiling) return null;
  return { lists, ceiling: Number(ceiling[1]), rest: rest.replace(ceiling[0], "const FORK_DEBT_CEILING = <ceiling>;") };
}

function jobCheckChange(file) {
  const { before, after } = versions(file);
  const [old, now] = [jobCheck(before), jobCheck(after)];
  if (!now) return "the job check, its lists or its ceiling are gone or not in the form this checker reads";
  if (!old || old.rest !== now.rest) return "changes the job check itself";
  for (const name of JOB_LIST_NAMES) {
    const added = now.lists[name].filter((key) => !old.lists[name].includes(key));
    if (added.length) return `adds to the job check list ${name} (${named(added)})`;
  }
  if (now.ceiling > old.ceiling) return "raises the job debt ceiling";
  return null;
}

const [diffPath, commitsPath, upstreamPath] = process.argv.slice(2);
// The files that come unchanged from an accepted upstream release, as check-upstream-files.sh lists them.
const FROM_UPSTREAM = new Map(
  (upstreamPath ? readFileSync(upstreamPath, "utf8") : "")
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t")),
);

/** Why a changed file is a guard change, or null when it is not. New baseline entries under a reason go to `ratchet`. */
function guardReason(file, ratchet) {
  if (GATE_MACHINERY.some((pattern) => pattern.test(file.path))) {
    if (!FROM_UPSTREAM.has(file.path)) return "changes the gate or a checker";
    console.log(`[NOTE] gate file from upstream ${FROM_UPSTREAM.get(file.path)}, unchanged: ${file.path}`);
    return null;
  }
  try {
    if (ADD_ONLY.some((pattern) => pattern.test(file.path))) {
      const { gained, fresh, raised } = gainedEntries(file);
      if (!gained.length) return null;
      if (ratchet.allowed && !raised && RATCHETED.some((pattern) => pattern.test(file.path))) {
        ratchet.additions.push(...fresh.map((entry) => ({ path: file.path, entry })));
        return null;
      }
      return `adds to a list of excused failures or a baseline (${named(gained)})`;
    }
    if (file.path === JOB_LISTS) return jobCheckChange(file);
  } catch (error) {
    return `cannot read the old and new list: ${error.message}`;
  }
  return null;
}

function refuse(problem) {
  console.log(`[FAIL] ${problem}`);
  console.log("Guard changes: refused, the diff cannot be read");
  process.exit(1);
}

const diff = readFileSync(diffPath, "utf8");
const parsed = parseDiff(diff);
if (parsed.error) refuse(parsed.error);
const { files } = parsed;
if (diff.trim() && files.size === 0) refuse("the diff is not empty but names no file");
const messages = readFileSync(commitsPath, "utf8")
  .split("\0")
  .map((record) => record.replace(/^\n+/, ""))
  .map((record) => (record.includes("\n") ? record.slice(record.indexOf("\n") + 1) : ""));
const ratchet = { allowed: ratchetReasons(messages).length > 0, additions: [] };
const guard = [...files.values()].map((file) => [file.path, guardReason(file, ratchet)]).filter(([, reason]) => reason);
const problems = [];

/** A line of the description as it is compared: no carriage return, list marker, backticks or extra spaces. */
const plain = (line) =>
  line
    .replace(/\r/g, "")
    .trim()
    .replace(/^([-*+]|\d+[.)])\s+/, "")
    .replace(/`/g, "")
    .replace(/\s+/g, " ")
    .trim();
if (ratchet.additions.length) {
  console.log("ratchet additions:");
  for (const { path, entry } of ratchet.additions) console.log(`${path}: ${entry}`);
  const bodyPath = process.env.FORK_GATE_PR_BODY;
  if (!bodyPath) console.log("note: no pull request description (FORK_GATE_PR_BODY unset), so the ratchet additions were not checked against it");
  else if (!existsSync(bodyPath)) problems.push(`the pull request description ${bodyPath} (FORK_GATE_PR_BODY) cannot be read`);
  else {
    const listed = new Set(readFileSync(bodyPath, "utf8").split("\n").map(plain));
    const missing = ratchet.additions.filter(({ path, entry }) => !listed.has(plain(entry)) && !listed.has(plain(`${path}: ${entry}`)));
    if (missing.length)
      problems.push(
        `the pull request description does not list ${missing.length} ratchet additions, each on a line of its own as printed above ` +
          `(${missing.map(({ path, entry }) => `${path}: ${entry}`).join("; ")}). ` +
          "Editing the description starts no new run and a re-run reads the old one: push again after editing it",
      );
  }
}
const additions = ratchet.additions.length ? `, ${ratchet.additions.length} ratchet additions` : "";
if (guard.length === 0) {
  for (const problem of problems) console.log(`[FAIL] ${problem}`);
  console.log(`Guard changes: none in ${files.size} changed files${additions}${problems.length ? ", refused" : ""}`);
  process.exit(problems.length ? 1 : 0);
}
const ratcheted = new Set(ratchet.additions.map(({ path }) => path));
const others = [...files.keys()].filter(
  (path) => !guard.some(([g]) => g === path) && !ratcheted.has(path) && !DESCRIBING.some((pattern) => pattern.test(path)),
);
if (others.length) problems.push(`mixed with other work: a guard change comes on its own. Move these to their own change: ${others.join(", ")}`);
if (!messages.some((message) => /^Guard: \S.{9,}/m.test(message)))
  problems.push('no reason: one of its commits needs a line "Guard: <why this change to the gate is right>" (10 characters or more)');
for (const [path, reason] of guard) console.log(`guard change: ${path} (${reason})`);
for (const problem of problems) console.log(`[FAIL] ${problem}`);
console.log(`Guard changes: ${guard.length} files${additions}, ${problems.length ? "refused" : "on their own with their reason"}`);
process.exit(problems.length ? 1 : 0);
