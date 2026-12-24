#!/usr/bin/env node
// The fork's commit message rules, on the commits a change adds (the runner lists them; upstream commits and merges
// are left out). Subject: `type: description`, a type from the rules file, at most 50 characters. No trailers
// (Co-authored-by and the like), no em or en dash, no assistant, model or vendor name, anywhere in the message.
// Usage: node scripts/fork/check-commits.mjs <file>   the file is `git log -z --format='%H%n%B'` output: a commit
// message cannot hold a NUL byte, so no message can cut a record short or run into the next one.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const TYPES = ["feat", "fix", "docs", "style", "refactor", "test", "chore"];
const SUBJECT = new RegExp(`^(${TYPES.join("|")}): \\S`);
// The names are kept as hashes (first 16 hex of sha256 of the lowercase word, or words joined by one space), so this
// file does not name them either. Checked against every word and every run of two and three words.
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
  const words = message.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  for (let i = 0; i < words.length; i++) {
    for (const size of [1, 2, 3]) {
      const run = words.slice(i, i + size);
      if (run.length === size && VENDOR_HASHES.has(hash(run.join(" ")))) return run.join(" ");
    }
  }
  return null;
}
const DASH = /[\u2013\u2014\u2015\u2e3a\u2e3b]/;
// Git reads the last paragraph of a message as trailers when its lines are `key: value` with a key of letters, digits
// and hyphens, in any case. The subject is never one, so `fix: description` is not mistaken for a trailer.
// A link (`https://...`) is not one.
const TRAILER = /^[A-Za-z0-9][A-Za-z0-9-]*\s*:(?!\/\/)\s*\S/;
// The one line of that form a message may end on: the reason for a guard change (check-guard-changes.mjs).
const GUARD = /^Guard: \S/;
// Never anywhere in a message, trailer or not.
const CO_AUTHOR = /^\s*co-authored-by\s*:/im;
function trailerLine(lines) {
  const body = lines.slice(1);
  let start = body.length;
  while (start > 0 && body[start - 1].trim()) start -= 1;
  return body.slice(start).find((line) => TRAILER.test(line) && !GUARD.test(line)) ?? null;
}

const records = readFileSync(process.argv[2], "utf8")
  .split("\0")
  .map((record) => record.replace(/^\n+/, ""))
  .filter((record) => record.trim());
let failed = 0;
for (const record of records) {
  const cut = record.indexOf("\n");
  const commit = cut < 0 ? record : record.slice(0, cut);
  const message = cut < 0 ? "" : record.slice(cut + 1);
  const lines = message.replace(/\s+$/, "").split("\n");
  const subject = lines[0] ?? "";
  const problems = [];
  if (!SUBJECT.test(subject)) problems.push(`subject is not "type: description" with a type of ${TYPES.join(", ")}`);
  if (subject.length > 50) problems.push(`subject is ${subject.length} characters, more than 50`);
  if (trailerLine(lines)) problems.push(`has a trailer line (Co-authored-by and the like): "${trailerLine(lines)}"`);
  if (CO_AUTHOR.test(message) && !trailerLine(lines)) problems.push("has a Co-authored-by line");
  if (DASH.test(message)) problems.push("has an em or en dash");
  if (vendorWord(message)) problems.push("names an assistant, model or vendor");
  for (const problem of problems) console.log(`[FAIL] commit ${commit.slice(0, 9)} "${subject}": ${problem}`);
  if (problems.length) failed += 1;
}
console.log(`Commits ${records.length} checked, ${failed} breaking the commit rules`);
process.exit(failed ? 1 : 0);
