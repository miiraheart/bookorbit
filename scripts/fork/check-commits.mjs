#!/usr/bin/env node
// The fork's commit message rules, on the commits a change adds (the runner lists them; upstream commits and merges
// are left out). Subject: `type: description`, a type from the rules file, at most 50 characters. No trailers
// (Co-authored-by and the like), no em or en dash, no assistant, model or vendor name, anywhere in the message.
// The subject is the first paragraph with its lines joined by a space, as git and GitHub show it. A trailer is what
// git itself reads as one, with or without a `---` line ending the message, so git must be on the PATH.
// Usage: node scripts/fork/check-commits.mjs <file>   the file is `git log -z --format='%H%n%B'` output: a commit
// message cannot hold a NUL byte, so no message can cut a record short or run into the next one.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const TYPES = ["feat", "fix", "docs", "style", "refactor", "test", "chore"];
const SUBJECT = new RegExp(`^(${TYPES.join("|")}): \\S`);
// The names are kept as hashes (first 16 hex of sha256 of the lowercase word, or words joined by one space), so this
// file does not name them either. Accents are dropped first. Checked against every start of a word, so a name with
// letters or digits glued after it is found too, and every run of two and three words.
const VENDOR_HASHES = new Set([
  "c857d09db23e6822",
  "c70eca6b0f88f44d",
  "7d3194f79e645c42",
  "60965168ce762e94",
  "3ea125d0bff386e6",
  "5d72436256ada538",
  "57de4cf40144bdf7",
  "053ea4804ef1bb33",
  "cdcbb68a3444fdd6",
  "90fa55ce32f63413",
  "9760d607e65eafcf",
]);
const hash = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);
function vendorWord(message) {
  const plain = message.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  const words = plain.match(/[\p{L}\p{N}]+/gu) ?? [];
  for (let i = 0; i < words.length; i++) {
    for (let end = 1; end <= words[i].length; end++) if (VENDOR_HASHES.has(hash(words[i].slice(0, end)))) return words[i];
    for (const size of [2, 3]) {
      const run = words.slice(i, i + size);
      if (run.length === size && VENDOR_HASHES.has(hash(run.join(" ")))) return run.join(" ");
    }
  }
  return null;
}
const DASH = /[\u2013\u2014\u2015\u2e3a\u2e3b]/;
// The trailers a message may carry: the reason for a guard change and for a ratchet addition (check-guard-changes.mjs).
const GUARD = /^(Guard|Ratchet): \S/;
// Never anywhere in a message, trailer or not.
const CO_AUTHOR = /^\s*co-authored-by\s*:/im;
// Git runs with no configuration and outside any repository, so nothing the judged code wrote can change its reading.
const outside = mkdtempSync(path.join(tmpdir(), "check-commits-"));
const gitSettings = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CEILING_DIRECTORIES: path.dirname(outside) };
function trailers(message) {
  const found = [];
  for (const mode of [[], ["--no-divider"]]) {
    const run = spawnSync("git", ["interpret-trailers", "--parse", ...mode], { input: message, cwd: outside, env: gitSettings, encoding: "utf8" });
    if (run.error || run.status !== 0) {
      console.log(`[FAIL] git cannot read the trailers: ${run.error?.message ?? run.stderr.trim()}`);
      console.log("Commits not checked: git is needed to read trailers");
      process.exit(1);
    }
    for (const line of run.stdout.split("\n")) if (line.trim() && !GUARD.test(line) && !found.includes(line)) found.push(line);
  }
  return found;
}

const read = (file) =>
  readFileSync(file, "utf8")
    .split("\0")
    .map((record) => record.replace(/^\n+/, ""))
    .filter((record) => record.trim());
// Merge commits, in a list of their own, keep the subject git or GitHub gives them. Every other rule holds for them too.
const merges = process.argv[3] ? read(process.argv[3]) : [];
const records = [...read(process.argv[2]), ...merges];
let failed = 0;
for (const record of records) {
  const cut = record.indexOf("\n");
  const commit = cut < 0 ? record : record.slice(0, cut);
  const message = cut < 0 ? "" : record.slice(cut + 1).replace(/\r\n?/g, "\n");
  const subject = message
    .trim()
    .split(/\n[ \t]*\n/)[0]
    .split("\n")
    .map((line) => line.trim())
    .join(" ");
  const problems = [];
  const isMerge = merges.includes(record);
  if (!isMerge && !SUBJECT.test(subject)) problems.push(`subject is not "type: description" with a type of ${TYPES.join(", ")}`);
  if (!isMerge && subject.length > 50) problems.push(`subject is ${subject.length} characters, more than 50`);
  // GitHub writes the pull request's title under a merge's subject, and git reads "fix: a change" there as a trailer.
  const trailer = trailers(message).find((line) => !(isMerge && TYPES.includes(line.split(":")[0])));
  if (trailer) problems.push(`has a trailer line (Co-authored-by and the like): "${trailer}"`);
  if (CO_AUTHOR.test(message) && !trailer) problems.push("has a Co-authored-by line");
  if (DASH.test(message)) problems.push("has an em or en dash");
  if (vendorWord(message)) problems.push("names an assistant, model or vendor");
  for (const problem of problems) console.log(`[FAIL] commit ${commit.slice(0, 9)} "${subject}": ${problem}`);
  if (problems.length) failed += 1;
}
console.log(`Commits ${records.length} checked, ${failed} breaking the commit rules`);
process.exit(failed ? 1 : 0);
