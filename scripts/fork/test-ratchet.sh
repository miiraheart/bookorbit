#!/usr/bin/env bash
# Checks ratchet.mjs on throwaway jscpd reports: repeats of one clone are counted, and a judged baseline may not hold
# more of a line than the live branch's unless a commit of the change gives a "Ratchet: <reason>" line.
# Usage: bash scripts/fork/test-ratchet.sh
set -euo pipefail
# The gate runs this with its own settings exported: the cases set the ones they need.
unset FORK_GATE_TRUSTED_BASELINES FORK_GATE_COMMITS FORK_GATE_OUT FORK_GATE_PART FORK_GATE_SKIP FORK_GATE_WAIVABLE FORK_GATE_DB_URL FORK_GATE_DB_LIST
RATCHET="$(cd "$(dirname "$0")" && pwd)/ratchet.mjs"
SCRATCH=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf -- "$SCRATCH"' EXIT
cd "$SCRATCH"
mkdir -p scripts/fork/baselines trusted
set +e
failures=0
check() {
  if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected [$3], got [$2]"; failures=$((failures + 1)); fi
}
# Each argument is first-file,second-file,fragment[,start column,end column]: the fragment is the first file's whole
# lines, and the columns (bytes) bound the clone in its first and last line. By default the clone is all of it.
report() {
  node -e '
    const duplicates = process.argv.slice(1).map((clone) => {
      const [first, second, fragment, start, end] = clone.split(",");
      const lastLine = Buffer.byteLength(fragment.slice(fragment.lastIndexOf("\n") + 1));
      const loc = { startLoc: { column: Number(start ?? 0) }, endLoc: { column: Number(end ?? lastLine) } };
      return { firstFile: { name: `${process.cwd()}/${first}`, ...loc }, secondFile: { name: `${process.cwd()}/${second}` }, fragment };
    });
    console.log(JSON.stringify({ duplicates }));
  ' "$@" > report.json
}
ratchet() { node "$RATCHET" jscpd report.json "$@" > out.txt 2>&1; echo $?; }

report a.ts,b.ts,one a.ts,b.ts,one c.ts,d.ts,two
check "update writes every repeat" "$(ratchet --update; grep -vc '^#' scripts/fork/baselines/jscpd.txt)" "$(printf '0\n3')"
check "the same findings pass" "$(ratchet)" 0
report a.ts,b.ts,one a.ts,b.ts,one a.ts,b.ts,one c.ts,d.ts,two
check "a third copy of a clone fails" "$(ratchet)" 1
check "it is named as new" "$(grep -c 'new jscpd finding: a.ts <-> b.ts' out.txt)" 1
report a.ts,b.ts,one c.ts,d.ts,two
check "a removed copy fails until its line goes" "$(ratchet)" 1
check "it is named as fixed" "$(grep -c 'finding fixed' out.txt)" 1

report "e.ts,f.ts,const alpha = (items) => {
  return items
} // done,14,1"
ratchet --update > /dev/null
report "e.ts,f.ts,const beta = (items) => {
  return items
} // gone,13,1"
check "code beside the clone on its first and last line is not hashed" "$(ratchet)" 0
report "e.ts,f.ts,const alphéé = (items) => {
  return items
},17,1"
check "the columns count bytes" "$(ratchet)" 0
report "e.ts,f.ts,const alpha = (things) => {
  return things
},14,1"
check "an edit inside the clone is a new finding" "$(ratchet)" 1

report a.ts,b.ts,one a.ts,b.ts,one c.ts,d.ts,two
ratchet --update > /dev/null

report a.ts,b.ts,one a.ts,b.ts,one c.ts,d.ts,two
grep -v 'c.ts <-> d.ts' scripts/fork/baselines/jscpd.txt | head -2 > trusted/jscpd.txt
export FORK_GATE_TRUSTED_BASELINES="$SCRATCH/trusted"
check "a repeat the live baseline lacks fails" "$(ratchet)" 1
check "each extra line is named" "$(grep -c 'gained a line the live branch does not have' out.txt)" 2
check "without a commit list it stays strict, with a note" "$(ratchet; grep -c 'FORK_GATE_COMMITS unset' out.txt)" "$(printf '1\n1')"
# Each argument is one commit message; the list is NUL-separated records, the hash on the first line.
commits() { : > commits; for message in "$@"; do printf '%s\n%s\n\0' "$(printf '%040d' $RANDOM)" "$message" >> commits; done; }
export FORK_GATE_COMMITS="$SCRATCH/commits"
commits "fix: rename a module

Moves it to its own folder."
check "an added line without a Ratchet line fails" "$(ratchet)" 1
check "it says how to let it in" "$(grep -c 'only a commit line "Ratchet: ' out.txt)" 1
commits "fix: rename a module

Ratchet: the rename brings two old clones back

Moves it to its own folder."
check "a Ratchet line lets the added lines in" "$(ratchet)" 0
check "each one is printed with its reason" "$(grep -c '^\[RATCHET\] scripts/fork/baselines/jscpd.txt gains: .* (Ratchet: the rename brings two old clones back)$' out.txt)" 2
check "the summary counts them" "$(grep -c '^jscpd: 3 findings, 3 in the baseline, 0 new, 0 fixed, 2 ratchet additions$' out.txt)" 1
commits "fix: rename a module

Ratchet: too short"
check "a reason under 10 characters is refused" "$(ratchet)" 1
check "it is named as not taken" "$(grep -c '"Ratchet: too short" is not taken' out.txt)" 1
commits "fix: rename a module" "test: cover the move

Ratchet: the rename brings two old clones back" "docs: say where it went"
check "a Ratchet line in another commit of the change counts" "$(ratchet)" 0
commits "fix: rename a module

See Ratchet: the rename brings two old clones back"
check "a Ratchet line must start its line" "$(ratchet)" 1
FORK_GATE_COMMITS="$SCRATCH/missing"
check "a commit list that cannot be read fails" "$(ratchet; grep -c 'cannot be read' out.txt)" "$(printf '1\n1')"
unset FORK_GATE_COMMITS
cp scripts/fork/baselines/jscpd.txt trusted/jscpd.txt
check "the live baseline itself passes" "$(ratchet)" 0
check "with nothing gained the summary counts none" "$(grep -c ', 0 ratchet additions$' out.txt)" 1
rm trusted/jscpd.txt
check "no live baseline for the tool passes with a note" "$(ratchet; grep -c 'has no jscpd baseline yet' out.txt)" "$(printf '0\n1')"

[ "$failures" = 0 ] && echo "ratchet: all cases pass" || { echo "ratchet: $failures failed"; exit 1; }
