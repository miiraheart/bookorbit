#!/usr/bin/env node
// A ratchet over a checker's findings: today's findings are written down in scripts/fork/baselines/<tool>.txt, and
// only a new one fails. A finding that is gone fails too until its line is removed, so the baseline only shrinks.
// Usage: node scripts/fork/ratchet.mjs <tool> <report.json>           check
//        node scripts/fork/ratchet.mjs <tool> <report.json> --update  rewrite the baseline (a change of its own)
// FORK_GATE_TRUSTED_BASELINES names a folder holding the live branch's baselines: a judged baseline that holds a
// line the live one does not fails, so a change cannot excuse its own new finding by writing it down. The one way
// through: a commit of the change carries a line `Ratchet: <reason>` (10 characters or more). Each line it lets in
// is printed as [RATCHET] with the reason, and counted in the summary. FORK_GATE_COMMITS names the change's commit
// list (`git log -z --format='%H%n%B'`, as for check-commits.mjs); without it the comparison stays strict.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [tool, reportPath, flag] = process.argv.slice(2);

/** Each checker's report as stable lines: no line numbers, so moving code does not churn the baseline. */
const findings = {
  knip(report) {
    const lines = [];
    for (const issue of report.issues) {
      for (const [type, value] of Object.entries(issue)) {
        if (type === "file" || type === "owners" || !value) continue;
        if (type === "files") {
          if (value === true || (Array.isArray(value) && value.length)) lines.push(`files ${issue.file}`);
          continue;
        }
        const items = Array.isArray(value) ? value : Object.values(value);
        for (const item of items) {
          // Duplicates in a stable order, and an enum or namespace member with its parent, so two do not share a line.
          const name = Array.isArray(item) ? item.map((part) => part.name).sort().join("+") : (item?.namespace ? `${item.namespace}.${item.name}` : (item?.name ?? String(item)));
          lines.push(`${type} ${issue.file} ${name}`);
        }
      }
    }
    return lines;
  },
  jscpd(report) {
    const root = `${process.cwd()}/`;
    return report.duplicates.map((clone) => {
      const files = [clone.firstFile.name, clone.secondFile.name].map((name) => name.replace(root, "")).sort();
      // The fragment holds the first file's whole lines; the clone runs from the start column of its first line to
      // the end column of its last, both counted in bytes. Code beside the clone on those lines is not part of it.
      const bytes = Buffer.from(clone.fragment);
      const lastLine = bytes.lastIndexOf(10) + 1;
      const copied = bytes.subarray(clone.firstFile.startLoc.column, lastLine + clone.firstFile.endLoc.column).toString();
      const text = copied.replace(/\s+/g, " ").trim();
      return `${files[0]} <-> ${files[1]} ${createHash("sha1").update(text).digest("hex").slice(0, 12)}`;
    });
  },
  depcruise(report) {
    return report.summary.violations.map((v) => `${v.rule.name} ${v.from} -> ${v.to}`);
  },
};

if (!findings[tool] || !reportPath) {
  console.error(`usage: ratchet.mjs <${Object.keys(findings).join("|")}> <report.json> [--update]`);
  process.exit(2);
}
// Repeats are kept: a clone that gains another copy in the same files is one more line, so it fails as new.
const current = findings[tool](JSON.parse(readFileSync(reportPath, "utf8"))).sort();
const baselinePath = join("scripts", "fork", "baselines", `${tool}.txt`);
const read = (path) =>
  existsSync(path)
    ? readFileSync(path, "utf8")
        .split("\n")
        .filter((line) => line && !line.startsWith("#"))
    : null;
const header = `# ${tool} findings that predate the ratchet. Only a new finding fails; remove a line once it is fixed.\n`;

if (flag === "--update") {
  writeFileSync(baselinePath, header + current.join("\n") + "\n");
  console.log(`${baselinePath}: ${current.length} findings written`);
  process.exit(0);
}

const counts = (lines) => lines.reduce((map, line) => map.set(line, (map.get(line) ?? 0) + 1), new Map());
/** The lines of `lines` beyond what `allowed` holds, each repeat counted. */
const beyond = (lines, allowed) => {
  const left = counts(allowed);
  return lines.filter((line) => {
    const n = left.get(line) ?? 0;
    left.set(line, n - 1);
    return n <= 0;
  });
};
const baseline = read(baselinePath) ?? [];
const added = beyond(current, baseline);
const gone = beyond(baseline, current);
let failed = false;
for (const line of added) console.log(`[FAIL] new ${tool} finding: ${line}`);
for (const line of gone) console.log(`[FAIL] ${tool} finding fixed, remove it from ${baselinePath}: ${line}`);
failed = added.length > 0 || gone.length > 0;

/** The reasons the change's commits give for a baseline to gain lines: each `Ratchet: <reason>` line. */
function ratchetReasons(commitsPath) {
  if (!commitsPath) {
    console.log("note: no commit list (FORK_GATE_COMMITS unset), so no Ratchet: line can let the baseline gain a line");
    return [];
  }
  if (!existsSync(commitsPath)) {
    console.log(`[FAIL] the commit list ${commitsPath} (FORK_GATE_COMMITS) cannot be read`);
    failed = true;
    return [];
  }
  const reasons = [];
  for (const record of readFileSync(commitsPath, "utf8").split("\0")) {
    const text = record.replace(/^\n+/, "");
    const message = text.includes("\n") ? text.slice(text.indexOf("\n") + 1) : "";
    for (const [, reason] of message.matchAll(/^Ratchet: (\S.*)$/gm)) {
      if (reason.trim().length >= 10) reasons.push(reason.trim());
      else console.log(`note: "Ratchet: ${reason}" is not taken, a reason needs 10 characters or more`);
    }
  }
  return reasons;
}

let ratcheted = 0;
const trustedDir = process.env.FORK_GATE_TRUSTED_BASELINES;
const reasons = ratchetReasons(process.env.FORK_GATE_COMMITS);
if (trustedDir) {
  const trusted = read(join(trustedDir, `${tool}.txt`));
  if (trusted === null) console.log(`note: the live branch has no ${tool} baseline yet, so this one is taken as it is`);
  else {
    const gained = beyond(baseline, trusted);
    for (const line of gained) {
      if (reasons.length) console.log(`[RATCHET] ${baselinePath} gains: ${line} (Ratchet: ${reasons.join("; ")})`);
      else console.log(`[FAIL] ${baselinePath} gained a line the live branch does not have: ${line}`);
    }
    if (reasons.length) ratcheted = gained.length;
    else if (gained.length) {
      console.log('only a commit line "Ratchet: <why the baseline gains it>" (10 characters or more) lets it in');
      failed = true;
    }
  }
} else console.log("note: no live baseline to compare with (FORK_GATE_TRUSTED_BASELINES unset)");

console.log(
  `${tool}: ${current.length} findings, ${baseline.length} in the baseline, ${added.length} new, ${gone.length} fixed, ${ratcheted} ratchet additions`,
);
process.exit(failed ? 1 : 0);
