#!/usr/bin/env bash
# Checks check-commits.mjs and check-guard-changes.mjs on throwaway git repositories, with the git options the two
# runners pass (host/bookorbit-gate and the Fork gate workflow).
# Usage: bash scripts/fork/test-guard-checks.sh
set -u
unset "${!FORK_GATE_@}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
COMMITS_CHECK="$ROOT/scripts/fork/check-commits.mjs"
GUARD_CHECK="$ROOT/scripts/fork/check-guard-changes.mjs"
SCRATCH=$(cd "$(mktemp -d)" && pwd -P)
trap 'chmod -R u+w "$SCRATCH"; find "$SCRATCH" -mindepth 1 -delete; rmdir "$SCRATCH"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
DIFF_OPTS="--no-color --no-ext-diff --no-textconv --no-renames --no-relative --src-prefix=a/ --dst-prefix=b/ -U0"
LOG_OPTS="log -z --no-merges --no-show-signature --encoding=UTF-8 --format=%H%n%B"
passed=0
failures=0
check() {
  if [ "$2" = "$3" ]; then echo "ok   $1"; passed=$((passed + 1)); else echo "FAIL $1: expected [$3], got [$2]"; failures=$((failures + 1)); fi
}
# The names the commit check refuses are never written out here either: they are stored rotated by 13 letters.
ACCENT=$(printf '\303\251')
rot13() { tr 'a-zA-Z' 'n-za-mN-ZA-M'; }

# ---- commit messages ----
commit_verdict() {
  local repo="$SCRATCH/commits-$RANDOM$RANDOM"
  git init -q "$repo"
  git -C "$repo" commit -q --allow-empty --cleanup=verbatim -m "$1"
  git -C "$repo" $LOG_OPTS -1 > "$repo.list"
  if node "$COMMITS_CHECK" "$repo.list" > "$repo.out" 2>&1; then echo pass; else echo "fail: $(grep -m1 '^\[FAIL\]' "$repo.out" | sed 's/.*": //')"; fi
}
check "commit: plain subject passes" "$(commit_verdict "fix: plain subject")" pass
check "commit: subject over two lines is measured whole" "$(commit_verdict $'fix: a subject that git shows\nas one line of more than fifty')" "fail: subject is 60 characters, more than 50"
check "commit: a key-like line inside prose is not a trailer" "$(commit_verdict $'fix: cache\n\nThe old code sorted twice.\nNote: the cache is cleared on start')" pass
check "commit: a trailer block before a --- line is found" "$(commit_verdict $'fix: cache\n\nBody.\n\nReviewed-by: someone\n---\nmore text')" 'fail: has a trailer line (Co-authored-by and the like): "Reviewed-by: someone"'
check "commit: a trailer as git reads it is found" "$(commit_verdict $'fix: cache\n\nBody.\n\nSigned-off-by: x\nprose one\nprose two\nprose three')" 'fail: has a trailer line (Co-authored-by and the like): "Signed-off-by: x"'
check "commit: the Guard line passes" "$(commit_verdict $'fix: gate\n\nGuard: the reason for this change')" pass
check "commit: a co-author line mid-message is found" "$(commit_verdict $'fix: cache\n\nco-authored-by: x <x@x>\nand prose')" "fail: has a Co-authored-by line"
check "commit: an em dash is found" "$(commit_verdict "fix: cache $(printf '\342\200\224') now")" "fail: has an em or en dash"
check "commit: a vendor name is found" "$(commit_verdict "fix: written with $(echo Pynhqr | rot13)")" "fail: names an assistant, model or vendor"
check "commit: a vendor name glued to letters is found" "$(commit_verdict "fix: written with $(echo Pynhqrpbqr | rot13)")" "fail: names an assistant, model or vendor"
check "commit: a vendor name glued to digits is found" "$(commit_verdict "fix: written with $(echo TCG5 | rot13)")" "fail: names an assistant, model or vendor"
check "commit: a vendor name with an accent is found" "$(commit_verdict "fix: written with $(echo "Pynhq" | rot13)$(printf "$ACCENT")")" "fail: names an assistant, model or vendor"
check "commit: ordinary words with no name pass" "$(commit_verdict "fix: philanthropic misanthropic codes")" pass

# ---- guard changes ----
# A repository with the live branch's lists in it, a change branch cut from it, and the checker run from its root on
# the diff and commits as the runners write them.
new_repo() {
  REPO="$SCRATCH/guard-$RANDOM$RANDOM"
  git init -q -b live "$REPO"
  mkdir -p "$REPO/scripts/fork" "$REPO/server/src/modules/architecture" "$REPO/client/scripts" "$REPO/server/src/app"
  cp "$ROOT/scripts/fork/known-upstream-failures.txt" "$ROOT/scripts/fork/known-database-failures.txt" "$REPO/scripts/fork/"
  cp "$ROOT/server/src/modules/architecture/background-work.test.ts" "$REPO/server/src/modules/architecture/"
  printf '{\n  "why": "counts only go down",\n  "files": {\n    "a.vue": { "bg-red-500": 2 }\n  }\n}\n' > "$REPO/client/scripts/palette-colour-baseline.json"
  printf 'console.log(1)\n' > "$REPO/client/scripts/validate-locales.mjs"
  printf 'export const app = 1\n' > "$REPO/server/src/app/app.ts"
  git -C "$REPO" add -A
  git -C "$REPO" commit -q -m "chore: live"
  git -C "$REPO" switch -q -c change
}
commit_change() { git -C "$REPO" add -A && git -C "$REPO" commit -q --cleanup=verbatim -m "${1:-fix: change}"; }
write_lists() {
  git -C "$REPO" $LOG_OPTS live..HEAD > "$REPO.commits"
  git -C "$REPO" -c core.quotePath=false diff $DIFF_OPTS live...HEAD > "$REPO.diff"
}
guard_verdict() {
  (cd "$REPO" && node "$GUARD_CHECK" "$REPO.diff" "$REPO.commits") > "$REPO.out" 2>&1
  local code=$?
  echo "$code $(tail -1 "$REPO.out")"
}
guard_run() { write_lists && guard_verdict; }
upstream_list() { echo "$REPO/scripts/fork/known-upstream-failures.txt"; }
job_file() { echo "$REPO/server/src/modules/architecture/background-work.test.ts"; }

new_repo
echo 'export const app = 2' > "$REPO/server/src/app/app.ts"
commit_change
check "guard: ordinary work passes" "$(guard_run)" "0 Guard changes: none in 1 changed files"

new_repo
echo 'src/x.test.ts  skip  flaky' >> "$(upstream_list)"
commit_change
check "guard: a list line with no reason is refused" "$(guard_run)" "1 Guard changes: 1 files, refused"
grep -q 'no reason' "$REPO.out"
check "guard: the refusal says why" "$?" 0
git -C "$REPO" commit -q --allow-empty -m $'chore: give the listing its reason\n\nGuard: the test fails on the runner clock, measured'
check "guard: a list line on its own with its reason passes" "$(guard_run)" "0 Guard changes: 1 files, on their own with their reason"

new_repo
sed -i.bak 's/^# upstream: .*/# upstream: v0.0.1/' "$(upstream_list)" && find "$REPO" -name '*.bak' -delete
commit_change
check "guard: the upstream tag line counts as an entry (8)" "$(guard_run)" "1 Guard changes: 1 files, refused"

new_repo
sed -i.bak 's/  skip  rewrites a file twice/  skip  reworded: rewrites a file twice/; s/\(rerun .*\)$/\1   /' "$(upstream_list)" && find "$REPO" -name '*.bak' -delete
commit_change
check "guard: a reworded reason and trailing spaces are no addition (14)" "$(guard_run)" "0 Guard changes: none in 1 changed files"

new_repo
git -C "$REPO" mv scripts/fork/known-upstream-failures.txt scripts/fork/known-other-failures.txt
commit_change
check "guard: a list renamed to another list path is an addition (11)" "$(guard_run)" "1 Guard changes: 1 files, refused"

new_repo
printf '{ "files": { "b.vue": { "p-1": 1 } } }\n' > "$REPO/client/scripts/raw2.style_v1-baseline.json"
commit_change
check "guard: a baseline name with digits, dots and underscores is read (12)" "$(guard_run)" "1 Guard changes: 1 files, refused"

new_repo
sed -i.bak 's/"why": "counts only go down"/"why": "counts only ever go down"/; s/"bg-red-500": 2/"bg-red-500": 1/' "$REPO/client/scripts/palette-colour-baseline.json" && find "$REPO" -name '*.bak' -delete
echo 'export const app = 3' > "$REPO/server/src/app/app.ts"
commit_change
check "guard: a lowered count and reworded why travel with the work" "$(guard_run)" "0 Guard changes: none in 2 changed files"

new_repo
echo 'console.log(2)' > "$REPO/client/scripts/validate-locales.mjs"
commit_change
check "guard: the wording check script is machinery (9)" "$(guard_run)" "1 Guard changes: 1 files, refused"

new_repo
echo 'src/y.test.ts  skip  flaky' >> "$(upstream_list)"
mkdir -p "$REPO/server/src/$ACCENT"
echo 1 > "$REPO/server/src/$ACCENT/x.ts"
echo 1 > "$REPO/server/src/q\"uote b.ts"
commit_change $'chore: list\n\nGuard: a reason long enough'
write_lists
git -C "$REPO" diff $DIFF_OPTS live...HEAD > "$REPO.diff"
guard_verdict > /dev/null
grep -q "server/src/$ACCENT/x.ts" "$REPO.out" && grep -q 'server/src/q"uote b.ts' "$REPO.out"
check "guard: quoted paths are read and named as other work (7)" "$?$(tail -1 "$REPO.out")" "0Guard changes: 1 files, refused"

new_repo
echo 'src/z.test.ts  skip  flaky' >> "$(upstream_list)"
commit_change
write_lists
printf '[diff]\n\tnoprefix = true\n[color]\n\tui = always\n' > "$SCRATCH/hostile.gitconfig"
GIT_CONFIG_GLOBAL="$SCRATCH/hostile.gitconfig" git -C "$REPO" diff -U0 live...HEAD > "$REPO.diff"
check "guard: a diff in another form fails closed (6)" "$(guard_verdict)" "1 Guard changes: refused, the diff cannot be read"
GIT_CONFIG_GLOBAL="$SCRATCH/hostile.gitconfig" git -C "$REPO" -c core.quotePath=false diff $DIFF_OPTS live...HEAD > "$REPO.diff"
check "guard: the runners' options hold under any setting (6)" "$(guard_verdict)" "1 Guard changes: 1 files, refused"
printf 'something that is not a diff\n' > "$REPO.diff"
check "guard: a diff naming no file fails closed (6)" "$(guard_verdict)" "1 Guard changes: refused, the diff cannot be read"

new_repo
git -C "$REPO" switch -q live
grep -v 'file-hasher' "$(upstream_list)" > "$REPO.tmp" && cat "$REPO.tmp" > "$(upstream_list)"
commit_change "chore: live drops an entry"
git -C "$REPO" switch -q change
echo 'src/w.test.ts  skip  flaky' >> "$(upstream_list)"
commit_change
write_lists
git -C "$REPO" switch -q --detach live
git -C "$REPO" merge -q --no-edit change > /dev/null
check "guard: a diff not of the tree read fails closed (5)" "$(guard_verdict | cut -c1-2)$(grep -c 'does not match the diff' "$REPO.out")" "1 1"
git -C "$REPO" -c core.quotePath=false diff $DIFF_OPTS HEAD^1 HEAD > "$REPO.diff"
check "guard: the merge diffed from its first parent is read (5)" "$(guard_verdict)" "1 Guard changes: 1 files, refused"

new_repo
sed -i.bak "/'src\/modules\/book-complete\/book-completion.service.ts'/d; s/^const FORK_DEBT_CEILING = 2;/const FORK_DEBT_CEILING = 1;/" "$(job_file)" && find "$REPO" -name '*.bak' -delete
echo 'export const app = 4' > "$REPO/server/src/app/app.ts"
commit_change
check "guard: a job debt paid off travels with the work" "$(guard_run)" "0 Guard changes: none in 2 changed files"

new_repo
line=$(grep "'src/modules/book-complete/book-completion.service.ts'" "$(job_file)")
grep -vF "$line" "$(job_file)" | sed "s#^const UPSTREAM_WITHOUT_JOB: Record<string, string> = {#&\\
  'src/modules/book-complete/book-completion.service.ts': 'moved',#" > "$REPO.tmp" && cat "$REPO.tmp" > "$(job_file)"
commit_change
check "guard: a fork debt moved to the upstream list is an addition (10)" "$(guard_run)" "1 Guard changes: 1 files, refused"
grep -q 'adds to the job check list UPSTREAM_WITHOUT_JOB' "$REPO.out"
check "guard: the refusal names the list" "$?" 0

new_repo
sed -i.bak 's/^const FORK_DEBT_CEILING = 2;/const FORK_DEBT_CEILING = 1 + 2;/' "$(job_file)" && find "$REPO" -name '*.bak' -delete
commit_change
check "guard: a ceiling written as an expression is refused (10)" "$(guard_run)" "1 Guard changes: 1 files, refused"

new_repo
sed -i.bak 's/^const SCHEDULES = .*/const SCHEDULES = \/never\/;/' "$(job_file)" && find "$REPO" -name '*.bak' -delete
commit_change
check "guard: the job check outside its lists is machinery (9)" "$(guard_run)" "1 Guard changes: 1 files, refused"

new_repo
git -C "$REPO" rm -q server/src/modules/architecture/background-work.test.ts
commit_change
check "guard: a deleted job check is refused, not a crash (10)" "$(guard_run)" "1 Guard changes: 1 files, refused"

# ---- the runners ----
host="$ROOT/scripts/fork/host/bookorbit-gate"
workflow="$ROOT/.github/workflows/fork-gate.yml"
for file in "$host" "$workflow"; do
  check "runner $(basename "$file"): diffs with the options tested here" "$(grep -cF -- "-c core.quotePath=false diff $DIFF_OPTS" "$file")" 1
  check "runner $(basename "$file"): lists commits with the options tested here" "$(grep -cF -- "log -z --no-merges --no-show-signature --encoding=UTF-8 --format='%H%n%B'" "$file")" 1
  check "runner $(basename "$file"): leaves out upstream's tags only" "$(grep -cF 'https://github.com/bookorbit/bookorbit.git "+refs/tags/v*:refs/upstream-tags/v*"' "$file")" 1
done

echo "Guard check cases: $passed passed, $failures failed"
[ "$failures" = 0 ]
