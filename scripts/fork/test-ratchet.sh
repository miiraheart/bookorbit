#!/usr/bin/env bash
# Checks ratchet.mjs on throwaway jscpd reports: repeats of one clone are counted, and a judged baseline may not hold
# more of a line than the live branch's.
# Usage: bash scripts/fork/test-ratchet.sh
set -euo pipefail
# The gate runs this with its own settings exported: the cases set the ones they need.
unset FORK_GATE_TRUSTED_BASELINES FORK_GATE_OUT FORK_GATE_PART FORK_GATE_SKIP FORK_GATE_WAIVABLE FORK_GATE_DB_URL FORK_GATE_DB_LIST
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
cp scripts/fork/baselines/jscpd.txt trusted/jscpd.txt
check "the live baseline itself passes" "$(ratchet)" 0
rm trusted/jscpd.txt
check "no live baseline for the tool passes with a note" "$(ratchet; grep -c 'has no jscpd baseline yet' out.txt)" "$(printf '0\n1')"

[ "$failures" = 0 ] && echo "ratchet: all cases pass" || { echo "ratchet: $failures failed"; exit 1; }
