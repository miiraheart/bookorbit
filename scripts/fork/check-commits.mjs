#!/usr/bin/env node
// The fork's commit message rules, on the commits a change adds (the runner lists them; upstream commits and merges
// are left out). Subject: `type: description`, a type from the rules file, at most 50 characters. No trailers
// (Co-authored-by and the like), no em or en dash, no assistant, model or vendor name, anywhere in the message.
// Usage: node scripts/fork/check-commits.mjs <file>   the file is `git log --format='%H%x1f%B%x1e'` output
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
const DASH = /[\u2013\u2014]/;
const TRAILER = /^[A-Z][A-Za-z]*(-[A-Za-z]+)+: \S/;

const records = readFileSync(process.argv[2], "utf8")
  .split("\x1e")
  .map((record) => record.replace(/^\n+/, ""))
  .filter((record) => record.trim());
let failed = 0;
for (const record of records) {
  const [commit, message = ""] = record.split("\x1f");
  const lines = message.replace(/\n+$/, "").split("\n");
  const subject = lines[0] ?? "";
  const problems = [];
  if (!SUBJECT.test(subject)) problems.push(`subject is not "type: description" with a type of ${TYPES.join(", ")}`);
  if (subject.length > 50) problems.push(`subject is ${subject.length} characters, more than 50`);
  if (lines.some((line) => TRAILER.test(line))) problems.push("has a trailer line (Co-authored-by and the like)");
  if (DASH.test(message)) problems.push("has an em or en dash");
  if (vendorWord(message)) problems.push("names an assistant, model or vendor");
  for (const problem of problems) console.log(`[FAIL] commit ${commit.slice(0, 9)} "${subject}": ${problem}`);
  if (problems.length) failed += 1;
}
console.log(`Commits ${records.length} checked, ${failed} breaking the commit rules`);
process.exit(failed ? 1 : 0);
