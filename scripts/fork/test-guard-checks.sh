#!/usr/bin/env bash
# Checks check-commits.mjs and check-guard-changes.mjs on throwaway git repositories, with the git options the two
# runners pass (host/bookorbit-gate and the Fork gate workflow), and the workflow's own listing step on a depth-1
# checkout as the pull request runner makes it. The lists here are fixtures, so a change to the real lists never
# changes these cases.
# Usage: bash scripts/fork/test-guard-checks.sh
set -u
unset "${!FORK_GATE_@}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
COMMITS_CHECK="$ROOT/scripts/fork/check-commits.mjs"
GUARD_CHECK="$ROOT/scripts/fork/check-guard-changes.mjs"
WORKFLOW="$ROOT/.github/workflows/fork-gate.yml"
HOST_GATE="$ROOT/scripts/fork/host/bookorbit-gate"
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
ACCENT=$(printf '\303\251')
# The names the commit check refuses are never written out here either: they are stored rotated by 13 letters.
rot13() { tr 'a-zA-Z' 'n-za-mN-ZA-M'; }
inplace() { sed -i.bak "$1" "$2" && find "$(dirname "$2")" -maxdepth 1 -name '*.bak' -delete; }

# ---- commit messages ----
commit_verdict() {
  local repo="$SCRATCH/commits-$RANDOM$RANDOM"
  git init -q "$repo"
  git -C "$repo" commit -q --allow-empty --cleanup=verbatim -m "$1"
  git -C "$repo" $LOG_OPTS -1 > "$repo.list"
  if node "$COMMITS_CHECK" "$repo.list" > "$repo.out" 2>&1; then echo pass; else echo "fail: $(grep -m1 '^\[FAIL\]' "$repo.out" | sed 's/.*": //')"; fi
}
check "commit: plain subject passes" "$(commit_verdict "fix: plain subject")" pass
check "commit: subject over two lines is measured whole (15)" "$(commit_verdict $'fix: a subject that git shows\nas one line of more than fifty')" "fail: subject is 60 characters, more than 50"
check "commit: lines that end in CRLF are split like any other" "$(commit_verdict $'fix: plain subject\r\n\r\nA body that is long enough to pass fifty characters.\r')" pass
check "commit: a key-like line inside prose is not a trailer (16)" "$(commit_verdict $'fix: cache\n\nThe old code sorted twice.\nNote: the cache is cleared on start')" pass
check "commit: a trailer block before a --- line is found (16)" "$(commit_verdict $'fix: cache\n\nBody.\n\nReviewed-by: someone\n---\nmore text')" 'fail: has a trailer line (Co-authored-by and the like): "Reviewed-by: someone"'
check "commit: a trailer as git reads it is found (16)" "$(commit_verdict $'fix: cache\n\nBody.\n\nSigned-off-by: x\nprose one\nprose two\nprose three')" 'fail: has a trailer line (Co-authored-by and the like): "Signed-off-by: x"'
check "commit: the Guard line passes" "$(commit_verdict $'fix: gate\n\nGuard: the reason for this change')" pass
check "commit: a final Ratchet paragraph passes" "$(commit_verdict $'fix: rename\n\nRatchet: the rename brings two old clones back')" pass
check "commit: Guard and Ratchet in one final paragraph pass" "$(commit_verdict $'fix: knip upgrade\n\nGuard: the new knip reads more files\nRatchet: the new knip finds two old exports')" pass
check "commit: another trailer beside Ratchet is still found" "$(commit_verdict $'fix: rename\n\nRatchet: the rename brings two old clones back\nReviewed-by: someone')" 'fail: has a trailer line (Co-authored-by and the like): "Reviewed-by: someone"'
check "commit: a co-author line mid-message is found" "$(commit_verdict $'fix: cache\n\nco-authored-by: x <x@x>\nand prose')" "fail: has a Co-authored-by line"
check "commit: an em dash is found" "$(commit_verdict "fix: cache $(printf '\342\200\224') now")" "fail: has an em or en dash"
check "commit: a vendor name is found" "$(commit_verdict "fix: written with $(echo Pynhqr | rot13)")" "fail: names an assistant, model or vendor"
check "commit: a vendor name glued to letters is found (17)" "$(commit_verdict "fix: written with $(echo Pynhqrpbqr | rot13)")" "fail: names an assistant, model or vendor"
check "commit: a vendor name glued to digits is found (17)" "$(commit_verdict "fix: written with $(echo TCG5 | rot13)")" "fail: names an assistant, model or vendor"
check "commit: a vendor name with an accent is found (17)" "$(commit_verdict "fix: written with $(echo "Pynhq" | rot13)$ACCENT")" "fail: names an assistant, model or vendor"
# A merge commit keeps the subject git or GitHub gives it, but no trailer, dash or name.
merge_verdict() {
  local repo="$SCRATCH/merges-$RANDOM$RANDOM"
  git init -q "$repo"
  git -C "$repo" commit -q --allow-empty --cleanup=verbatim -m "$1"
  git -C "$repo" $LOG_OPTS -1 > "$repo.merges"
  : > "$repo.list"
  if node "$COMMITS_CHECK" "$repo.list" "$repo.merges" > "$repo.out" 2>&1; then echo pass; else echo "fail: $(grep -m1 '^\[FAIL\]' "$repo.out" | sed 's/.*": //')"; fi
}
check "merge: the long subject GitHub writes passes" "$(merge_verdict $'Merge pull request #153 from someone/BO-fork-a-branch-with-a-long-name\n\nfix: a change')" pass
check "merge: a co-author line is found" "$(merge_verdict $'Merge branch live\n\nCo-authored-by: x <x@x>')" 'fail: has a trailer line (Co-authored-by and the like): "Co-authored-by: x <x@x>"'
check "merge: another trailer is found" "$(merge_verdict $'Merge branch live\n\nSigned-off-by: x <x@x>')" 'fail: has a trailer line (Co-authored-by and the like): "Signed-off-by: x <x@x>"'
check "merge: a list of merges that cannot be read fails" "$(: > "$SCRATCH/none"; node "$COMMITS_CHECK" "$SCRATCH/none" "$SCRATCH/no-such-file" > /dev/null 2>&1 && echo pass || echo fail)" fail
check "commit: ordinary words with no name pass" "$(commit_verdict "fix: philanthropic misanthropic codes")" pass

# ---- guard changes ----
# A repository with fixture lists on the live branch, a change branch cut from it, and the checker run from its root
# on the diff and commits as the runners write them.
UPSTREAM_LIST=scripts/fork/known-upstream-failures.txt
JOB_FILE=server/src/modules/architecture/background-work.test.ts
new_repo() {
  REPO="$SCRATCH/guard-$RANDOM$RANDOM"
  git init -q -b live "$REPO"
  mkdir -p "$REPO/scripts/fork/baselines" "$REPO/server/src/modules/architecture" "$REPO/client/scripts" "$REPO/server/src/app"
  printf '%s\n' "# Upstream tests that fail on the runner. One per line: path, mode, why." "# upstream: v3.12.0" \
    "src/a.test.ts  skip  rewrites a file twice within one clock tick" "src/b.test.ts  rerun  rewrites the file in place" > "$REPO/$UPSTREAM_LIST"
  printf '%s\n' "# findings that predate the ratchet" "binaries package.json luajit" "binaries tools/make.mjs ffmpeg" > "$REPO/scripts/fork/baselines/knip.txt"
  printf '%s\n' "/** Upstream internals. */" "const UPSTREAM_WITHOUT_JOB: Record<string, string> = {" "  'src/modules/a/a.job.ts': 'cleanup'," "};" "" \
    "const FORK_WITHOUT_JOB_YET: Record<string, string> = {" "  'src/modules/b/b.service.ts': 'bookorbit-fork-74i'," \
    "  'src/modules/c/c.service.ts': 'bookorbit-fork-74i'," "};" "const FORK_DEBT_CEILING = 2;" "" "const SCHEDULES = /@Cron\(/;" > "$REPO/$JOB_FILE"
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
  (cd "$REPO" && node "$GUARD_CHECK" "$REPO.diff" "$REPO.commits" ${FORK_GATE_UPSTREAM_FILES:+"$FORK_GATE_UPSTREAM_FILES"}) > "$REPO.out" 2>&1
  local code=$?
  echo "$code $(tail -1 "$REPO.out")"
}
guard_run() { write_lists && guard_verdict; }
app_change() { echo "export const app = $RANDOM$RANDOM" > "$REPO/server/src/app/app.ts"; }
REFUSED="1 Guard changes: 1 files, refused"

new_repo
app_change
commit_change
check "guard: ordinary work passes" "$(guard_run)" "0 Guard changes: none in 1 changed files"

new_repo
echo 'src/x.test.ts  skip  flaky' >> "$REPO/$UPSTREAM_LIST"
commit_change
check "guard: a list line with no reason is refused" "$(guard_run)" "$REFUSED"
check "guard: the refusal says why" "$(grep -c 'no reason' "$REPO.out")" 1
git -C "$REPO" commit -q --allow-empty -m $'chore: give the listing its reason\n\nGuard: the test fails on the runner clock, measured'
check "guard: a list line on its own with its reason passes" "$(guard_run)" "0 Guard changes: 1 files, on their own with their reason"
app_change
commit_change
check "guard: a list line with other work is refused" "$(guard_run)" "$REFUSED"

new_repo
inplace 's/^# upstream: .*/# upstream: v0.0.1/' "$REPO/$UPSTREAM_LIST"
commit_change
check "guard: the upstream tag line counts as an entry (8)" "$(guard_run)" "$REFUSED"

new_repo
inplace 's/  skip  rewrites a file twice/  skip  reworded: rewrites a file twice/; s/\(rerun .*\)$/\1   /' "$REPO/$UPSTREAM_LIST"
commit_change
check "guard: a reworded reason and trailing spaces are no addition (14)" "$(guard_run)" "0 Guard changes: none in 1 changed files"

new_repo
inplace 's/^binaries tools\/make.mjs ffmpeg$/binaries tools\/make.mjs ffprobe/' "$REPO/scripts/fork/baselines/knip.txt"
commit_change
check "guard: a text baseline line swapped for another is an addition" "$(guard_run)" "$REFUSED"

new_repo
git -C "$REPO" mv "$UPSTREAM_LIST" scripts/fork/known-other-failures.txt
commit_change
check "guard: a list renamed to another list path is an addition (11)" "$(guard_run)" "$REFUSED"

new_repo
printf '{ "files": { "b.vue": { "p-1": 1 } } }\n' > "$REPO/client/scripts/raw2.style_v1-baseline.json"
commit_change
check "guard: a baseline name with digits, dots and underscores is read (12)" "$(guard_run)" "$REFUSED"

new_repo
inplace 's/"why": "counts only go down"/"why": "counts only ever go down"/; s/"bg-red-500": 2/"bg-red-500": 1/' "$REPO/client/scripts/palette-colour-baseline.json"
app_change
commit_change
check "guard: a lowered count and reworded why travel with the work" "$(guard_run)" "0 Guard changes: none in 2 changed files"

new_repo
echo 'console.log(2)' > "$REPO/client/scripts/validate-locales.mjs"
commit_change
check "guard: the wording check script is machinery (9)" "$(guard_run)" "$REFUSED"

new_repo
echo 'export const rawStyles = []' > "$REPO/client/scripts/raw-styles.mjs"
echo 'test.skip()' > "$REPO/client/scripts/raw-styles.spec.mjs"
commit_change $'feat: count raw colours\n\nGuard: the style check did not see raw colours'
check "guard: a checker travels with its own spec" "$(guard_run)" "0 Guard changes: 2 files, on their own with their reason"

new_repo
echo 'test.skip()' > "$REPO/client/scripts/palette-colours.spec.mjs"
app_change
commit_change
check "guard: a checker's spec changed beside other work is refused" "$(guard_run)" "$REFUSED"

# A list git calls binary comes without its lines in the diff, so nothing would seem added.
new_repo
echo 'scripts/fork/known-*-failures.txt -diff' > "$REPO/.gitattributes"
echo 'src/x.test.ts  skip  flaky' >> "$REPO/$UPSTREAM_LIST"
commit_change
check "guard: a list marked as binary is refused" "$(guard_run | cut -c1)$(grep -c 'binary' "$REPO.out")" 11
new_repo
printf 'binaries a b\0\n' >> "$REPO/scripts/fork/baselines/knip.txt"
commit_change
check "guard: a baseline with a NUL byte is refused" "$(guard_run | cut -c1)$(grep -c 'binary' "$REPO.out")" 11
new_repo
printf 'a\0b' > "$REPO/client/picture.png"
app_change
commit_change
check "guard: a picture beside ordinary work passes" "$(guard_run)" "0 Guard changes: none in 2 changed files"

for settings in client/eslint.config.ts client/.oxlintrc.json client/vitest.config.ts client/tsconfig.app.json server/eslint.config.mjs server/vitest.config.e2e.ts server/tsconfig.build.json; do
  new_repo
  echo '{}' > "$REPO/$settings"
  app_change
  commit_change
  check "guard: the checkers' settings are machinery: $settings" "$(guard_run)" "$REFUSED"
done
# Every script the two client checks import decides what they find, so each must count as the check itself.
for script in $(sed -nE "s/^import .* from '\.\/([^']+)'.*/\1/p" "$ROOT"/client/scripts/validate-{locales,styles}.mjs | sort -u); do
  new_repo
  echo 'export const x = 1' > "$REPO/client/scripts/$script"
  app_change
  commit_change
  check "guard: what the client checks import is machinery: $script" "$(guard_run)" "$REFUSED"
done

new_repo
inplace 's/  skip  /\tskip /' "$REPO/$UPSTREAM_LIST"
commit_change
inplace 's/rewrites a file twice/reworded: rewrites a file twice/' "$REPO/$UPSTREAM_LIST"
commit_change
check "guard: a list line is keyed by its columns, tab or spaces" "$(guard_run)" "0 Guard changes: none in 1 changed files"

# ---- ratchet additions: a new baseline entry under a Ratchet line travels with the code that causes it ----
KNIP=scripts/fork/baselines/knip.txt
PALETTE=client/scripts/palette-colour-baseline.json
RATCHET_MSG=$'fix: rename the tools folder\n\nRatchet: the rename moves an old finding to a new path'
new_repo
echo 'binaries package.json lua' >> "$REPO/$KNIP"
app_change
commit_change "$RATCHET_MSG"
check "ratchet: a new baseline line with a Ratchet line travels with the code" "$(guard_run)" "0 Guard changes: none in 2 changed files, 1 ratchet additions"
check "ratchet: it is printed under its heading" "$(grep -A1 '^ratchet additions:$' "$REPO.out" | tail -1)" "$KNIP: binaries package.json lua"
check "ratchet: the host run notes the description was not checked" "$(grep -c '^note: no pull request description (FORK_GATE_PR_BODY unset)' "$REPO.out")" 1
printf '%s\r\n' "Ratchet additions:" "- \`binaries package.json lua\`" > "$REPO.body"
check "ratchet: a description listing it as a list item passes" "$(FORK_GATE_PR_BODY="$REPO.body" guard_verdict)" "0 Guard changes: none in 2 changed files, 1 ratchet additions"
printf '%s\n' "* $KNIP: binaries package.json lua" > "$REPO.body"
check "ratchet: a description listing it with its file passes" "$(FORK_GATE_PR_BODY="$REPO.body" guard_verdict)" "0 Guard changes: none in 2 changed files, 1 ratchet additions"
printf '%s\n' "Renames the tools folder." > "$REPO.body"
check "ratchet: a description that does not list it fails" "$(FORK_GATE_PR_BODY="$REPO.body" guard_verdict)" "1 Guard changes: none in 2 changed files, 1 ratchet additions, refused"
check "ratchet: the refusal names the missing line" "$(grep -c "^\[FAIL\] the pull request description does not list 1 ratchet additions.*($KNIP: binaries package.json lua)" "$REPO.out")" 1
printf '%s\n' "- binaries package.json luajit" "binaries package.json lua and more" > "$REPO.body"
check "ratchet: a line holding it inside a longer one does not list it" "$(FORK_GATE_PR_BODY="$REPO.body" guard_verdict)" "1 Guard changes: none in 2 changed files, 1 ratchet additions, refused"
check "ratchet: a description that cannot be read fails" "$(FORK_GATE_PR_BODY="$REPO.nobody" guard_verdict)" "1 Guard changes: none in 2 changed files, 1 ratchet additions, refused"

new_repo
echo 'binaries package.json lua' >> "$REPO/$KNIP"
app_change
commit_change
check "ratchet: a new baseline line without a Ratchet line is mixed" "$(guard_run)" "$REFUSED"
check "ratchet: the refusal says mixed" "$(grep -c '^\[FAIL\] mixed with other work' "$REPO.out")" 1

new_repo
echo 'binaries package.json lua' >> "$REPO/$KNIP"
app_change
commit_change $'fix: rename\n\nRatchet: too short'
check "ratchet: a reason under 10 characters is refused" "$(guard_run)" "$REFUSED"
check "ratchet: it is named as not taken" "$(grep -c '^note: "Ratchet: too short" is not taken' "$REPO.out")" 1

new_repo
echo 'binaries package.json luajit' >> "$REPO/$KNIP"
app_change
commit_change "$RATCHET_MSG"
check "ratchet: a repeat of an existing line is a raised count, mixed" "$(guard_run)" "$REFUSED"
git -C "$REPO" commit -q --allow-empty -m $'chore: give the raise its reason\n\nGuard: the old finding is found twice now'
check "ratchet: a raised count with Guard and Ratchet lines is still mixed" "$(guard_run)$(grep -c '^\[FAIL\] mixed with other work' "$REPO.out")" "${REFUSED}1"

new_repo
printf '%s\n' 'binaries package.json lua' 'binaries package.json lua' >> "$REPO/$KNIP"
app_change
commit_change "$RATCHET_MSG"
check "ratchet: a new line written twice is two additions, as ratchet.mjs counts it" "$(guard_run)$(grep -c "^$KNIP: binaries package.json lua$" "$REPO.out")" \
  "0 Guard changes: none in 2 changed files, 2 ratchet additions2"

new_repo
echo 'binaries package.json lua' >> "$REPO/$KNIP"
echo 'binaries package.json luajit' >> "$REPO/$KNIP"
app_change
commit_change "$RATCHET_MSG"
check "ratchet: a new line beside a raised count is a guard change" "$(guard_run)" "$REFUSED"

new_repo
inplace 's/"bg-red-500": 2/"bg-red-500": 2, "text-red-500": 1/' "$REPO/$PALETTE"
app_change
commit_change "$RATCHET_MSG"
check "ratchet: a new key in a JSON baseline travels with the code" "$(guard_run)" "0 Guard changes: none in 2 changed files, 1 ratchet additions"
check "ratchet: the key is printed with its file and its count" "$(grep -A1 '^ratchet additions:$' "$REPO.out" | tail -1)" "$PALETTE: files/a.vue/text-red-500 = 1"
printf '%s\n' "- \`files/a.vue/text-red-500 = 1\`" > "$REPO.body"
check "ratchet: a description listing the key and its count passes" "$(FORK_GATE_PR_BODY="$REPO.body" guard_verdict)" "0 Guard changes: none in 2 changed files, 1 ratchet additions"
printf '%s\n' "files/a.vue/text-red-500" > "$REPO.body"
check "ratchet: a description listing the key without its count fails" "$(FORK_GATE_PR_BODY="$REPO.body" guard_verdict | cut -c1)" 1

new_repo
printf '%s\n' 'binaries  `tick`  odd' >> "$REPO/$KNIP"
app_change
commit_change "$RATCHET_MSG"
printf '%s\n' 'binaries `tick` odd' > "$REPO.body"
check "ratchet: an entry holding a backtick and double spaces can be listed" "$(write_lists && FORK_GATE_PR_BODY="$REPO.body" guard_verdict)" "0 Guard changes: none in 2 changed files, 1 ratchet additions"

new_repo
inplace 's/"bg-red-500": 2/"bg-red-500": 3/' "$REPO/$PALETTE"
app_change
commit_change "$RATCHET_MSG"
check "ratchet: a higher number for a JSON key is a raised count, mixed" "$(guard_run)" "$REFUSED"

new_repo
echo 'src/x.test.ts  skip  flaky' >> "$REPO/$UPSTREAM_LIST"
app_change
commit_change "$RATCHET_MSG"
check "ratchet: a known-failures entry stays a guard change" "$(guard_run)" "$REFUSED"

new_repo
inplace "s/^const FORK_WITHOUT_JOB_YET: Record<string, string> = {$/&\\
  'src\/modules\/d\/d.service.ts': 'bookorbit-fork-74i',/; s/^const FORK_DEBT_CEILING = 2;/const FORK_DEBT_CEILING = 3;/" "$REPO/$JOB_FILE"
app_change
commit_change "$RATCHET_MSG"
check "ratchet: a job list entry stays a guard change" "$(guard_run)" "$REFUSED"

new_repo
echo '{}' > "$REPO/knip.json"
echo 'binaries package.json lua' >> "$REPO/$KNIP"
commit_change $'chore: knip upgrade\n\nGuard: the new knip reads more files\nRatchet: the new knip finds one old finding'
check "ratchet: a checker upgrade with its new findings is not mixed" "$(guard_run)" "0 Guard changes: 1 files, 1 ratchet additions, on their own with their reason"

new_repo
echo 'src/y.test.ts  skip  flaky' >> "$REPO/$UPSTREAM_LIST"
mkdir -p "$REPO/server/src/$ACCENT"
echo 1 > "$REPO/server/src/$ACCENT/x.ts"
echo 1 > "$REPO/server/src/q\"uote b.ts"
commit_change $'chore: list\n\nGuard: a reason long enough'
write_lists
git -C "$REPO" diff $DIFF_OPTS live...HEAD > "$REPO.diff"
guard_verdict > /dev/null
check "guard: quoted paths are read and named as other work (7)" \
  "$(grep -c "server/src/$ACCENT/x.ts" "$REPO.out")$(grep -c 'server/src/q"uote b.ts' "$REPO.out")$(tail -1 "$REPO.out")" "11Guard changes: 1 files, refused"

new_repo
echo 'src/z.test.ts  skip  flaky' >> "$REPO/$UPSTREAM_LIST"
commit_change
write_lists
printf '[diff]\n\tnoprefix = true\n[color]\n\tui = always\n' > "$SCRATCH/hostile.gitconfig"
GIT_CONFIG_GLOBAL="$SCRATCH/hostile.gitconfig" git -C "$REPO" diff -U0 live...HEAD > "$REPO.diff"
check "guard: a diff in another form fails closed (6)" "$(guard_verdict)" "1 Guard changes: refused, the diff cannot be read"
GIT_CONFIG_GLOBAL="$SCRATCH/hostile.gitconfig" git -C "$REPO" -c core.quotePath=false diff $DIFF_OPTS live...HEAD > "$REPO.diff"
check "guard: the runners' options hold under any setting (6)" "$(guard_verdict)" "$REFUSED"
printf 'something that is not a diff\n' > "$REPO.diff"
check "guard: a diff naming no file fails closed (6)" "$(guard_verdict)" "1 Guard changes: refused, the diff cannot be read"

new_repo
git -C "$REPO" switch -q live
inplace '/src\/a.test.ts/d' "$REPO/$UPSTREAM_LIST"
commit_change "chore: live drops an entry"
git -C "$REPO" switch -q change
echo 'src/w.test.ts  skip  flaky' >> "$REPO/$UPSTREAM_LIST"
commit_change
write_lists
git -C "$REPO" switch -q --detach live
git -C "$REPO" merge -q --no-edit change > /dev/null
check "guard: a diff not of the tree read fails closed (5)" "$(guard_verdict | cut -c1-2)$(grep -c 'does not match the diff' "$REPO.out")" "1 1"
git -C "$REPO" -c core.quotePath=false diff $DIFF_OPTS HEAD^1 HEAD > "$REPO.diff"
check "guard: the merge diffed from its first parent is read (5)" "$(guard_verdict)" "$REFUSED"

new_repo
echo 'src/v.test.ts  skip  flaky' >> "$REPO/$UPSTREAM_LIST"
commit_change
write_lists
mkdir -p "$REPO.judged"
git -C "$REPO" archive HEAD -- scripts/fork client/scripts server/src/modules/architecture | tar -x -C "$REPO.judged"
git -C "$REPO" show "live:$UPSTREAM_LIST" > "$REPO/$UPSTREAM_LIST"
check "guard: a reviewed list mounted over the tree is not read as the judged one" "$(guard_verdict | cut -c1-2)$(grep -c 'does not match the diff' "$REPO.out")" "1 1"
check "guard: the judged commit's copies are read from FORK_GATE_JUDGED" "$(FORK_GATE_JUDGED="$REPO.judged" guard_verdict)" "$REFUSED"

new_repo
inplace "/'src\/modules\/b\/b.service.ts'/d; s/^const FORK_DEBT_CEILING = 2;/const FORK_DEBT_CEILING = 1;/" "$REPO/$JOB_FILE"
app_change
commit_change
check "guard: a job debt paid off travels with the work" "$(guard_run)" "0 Guard changes: none in 2 changed files"
inplace "/'src\/modules\/c\/c.service.ts'/d; s/^const FORK_DEBT_CEILING = 1;/const FORK_DEBT_CEILING = 0;/" "$REPO/$JOB_FILE"
awk '/^const FORK_WITHOUT_JOB_YET/ { print "const FORK_WITHOUT_JOB_YET: Record<string, string> = {};"; skip = 1; next } skip && /^};$/ { skip = 0; next } !skip' \
  "$REPO/$JOB_FILE" > "$REPO.tmp" && cat "$REPO.tmp" > "$REPO/$JOB_FILE"
commit_change
check "guard: the last job debt paid off, its list left empty, travels with the work" "$(guard_run)" "0 Guard changes: none in 2 changed files"

new_repo
inplace "/'src\/modules\/b\/b.service.ts'/d; s/^const UPSTREAM_WITHOUT_JOB: Record<string, string> = {$/&\\
  'src\/modules\/b\/b.service.ts': 'moved',/" "$REPO/$JOB_FILE"
commit_change
check "guard: a fork debt moved to the upstream list is an addition (10)" "$(guard_run)" "$REFUSED"
check "guard: the refusal names the list" "$(grep -c 'adds to the job check list UPSTREAM_WITHOUT_JOB' "$REPO.out")" 1

new_repo
inplace 's/^const FORK_DEBT_CEILING = 2;/const FORK_DEBT_CEILING = 1 + 2;/' "$REPO/$JOB_FILE"
commit_change
check "guard: a ceiling written as an expression is refused (10)" "$(guard_run)" "$REFUSED"

new_repo
inplace 's/^const SCHEDULES = .*/const SCHEDULES = \/never\/;/' "$REPO/$JOB_FILE"
commit_change
check "guard: the job check outside its lists is machinery (9)" "$(guard_run)" "$REFUSED"

new_repo
git -C "$REPO" rm -q "$JOB_FILE"
commit_change
check "guard: a deleted job check is refused, not a crash (10)" "$(guard_run)" "$REFUSED"

new_repo
git -C "$REPO" rm -q "$JOB_FILE" && commit_change "chore: live without the job check" && git -C "$REPO" branch -f live HEAD
mkdir -p "$(dirname "$REPO/$JOB_FILE")" && cp "$ROOT/$JOB_FILE" "$REPO/$JOB_FILE"
commit_change
guard_run > /dev/null
check "guard: the real job check is in the form the checker reads" "$(grep -c 'changes the job check itself' "$REPO.out")" 1

# ---- the step summary shows what the checks counted (1) ----
eval "$(sed -n '/^step() {/,/^}/p' "$ROOT/scripts/fork/gate.sh")"
OUT="$SCRATCH/steps" n=0 failed=0
mkdir -p "$OUT"
: > "$SCRATCH/no-commits"
check "summary: the commit step shows its count" "$(step "commit messages" . node "$COMMITS_CHECK" "$SCRATCH/no-commits" | head -1 | sed 's/ ([0-9]*s)//')" \
  "[PASS] commit messages: Commits 0 checked, 0 breaking the commit rules "
check "summary: the guard step shows its count" "$(step "guard changes" . node "$GUARD_CHECK" "$SCRATCH/no-commits" "$SCRATCH/no-commits" | head -1 | sed 's/ ([0-9]*s)//')" \
  "[PASS] guard changes: Guard changes: none in 0 changed files "
check "summary: these cases show their count" "$(step "cases" . bash -c 'echo "Guard check cases: 3 passed, 0 failed"' | sed 's/ ([0-9]*s)//')" \
  "[PASS] cases: Guard check cases: 3 passed, 0 failed "

# ---- the workflow's listing step on a depth-1 checkout (4, 5, 18, 19) ----
# Upstream holds a release tag; the fork's live branch starts from it; the pull request merges a newer upstream release
# (whose commits are left out) and has two commits of its own, one under a fork tag v9.9.9 (which leaves nothing out).
W="$SCRATCH/workflow"
mkdir -p "$W"
git init -q -b main "$W/upstream"
(cd "$W/upstream" && echo base > f && git add f && git commit -q -m "chore: upstream base" && git tag v1.0.0 &&
  echo newer > u && git add u && git commit -q -m "feat(scope): upstream release" && git tag v1.1.0)
git clone -q "$W/upstream" "$W/fork"
(cd "$W/fork" && git switch -q -c audibox/3.12.0 v1.0.0 && mkdir -p scripts/fork && echo 'console.log("live")' > scripts/fork/check-commits.mjs &&
  git add . && git commit -q -m "chore: live" && git switch -q -c pr && git merge -q --no-edit v1.1.0 > /dev/null &&
  echo one > p && git add p && git commit -q -m "fix: pr one" && git tag v9.9.9 && echo two >> p && git commit -q -am "fix: pr two" &&
  git switch -q audibox/3.12.0 && echo other > g && git add g && git commit -q -m "chore: live moves on" &&
  git switch -q --detach && git merge -q --no-ff -m merge pr > /dev/null && git update-ref refs/pull/1/merge HEAD && git switch -q audibox/3.12.0)
for repo in upstream fork; do git clone -q --bare "$W/$repo" "$W/$repo.git" && git -C "$W/$repo.git" config uploadpack.allowFilter true &&
  git -C "$W/$repo.git" config uploadpack.allowAnySHA1InWant true; done
git -C "$W/fork.git" update-ref refs/pull/1/merge "$(git -C "$W/fork" rev-parse refs/pull/1/merge)"
awk '/^      - name: List the change.s commits/ { found = 1 } found && /^        run: \|/ { run = 1; next } run && /^      [^ ]/ { exit } run { print substr($0, 11) }' "$WORKFLOW" |
  sed "s#https://github.com/bookorbit/bookorbit.git#file://$W/upstream.git#" > "$W/step.sh"
PR_HEAD=$(git -C "$W/fork" rev-parse pr)
for event in pull_request workflow_dispatch; do
  C="$W/checkout-$event"
  git init -q "$C" && git -C "$C" remote add origin "file://$W/fork.git"
  if [ "$event" = pull_request ]; then ref=refs/pull/1/merge; head=$PR_HEAD; else ref=refs/heads/pr; head=""; fi
  git -C "$C" fetch -q --no-tags --depth=1 origin "+$ref:refs/remotes/checkout" && git -C "$C" checkout -q --detach refs/remotes/checkout
  mkdir -p "$C.tmp" && : > "$C.env"
  (cd "$C" && EVENT=$event HEAD_SHA=$head LIVE_BRANCH=audibox/3.12.0 GITHUB_SHA=$(git rev-parse HEAD) RUNNER_TEMP="$C.tmp" GITHUB_ENV="$C.env" \
    bash --noprofile --norc -eo pipefail "$W/step.sh") > "$C.out" 2>&1
  check "workflow $event: the listing step runs" "$?" 0
  check "workflow $event: the change's own commits, upstream's left out, a fork tag leaving none out" \
    "$(tr '\0' '\n' < "$C.tmp/commits" 2>/dev/null | grep -E '^(fix|feat|chore)' | sort | paste -sd, -)" "fix: pr one,fix: pr two"
  check "workflow $event: the diff is of the change only" "$(grep '^diff --git' "$C.tmp/diff" 2>/dev/null | paste -sd, -)" "diff --git a/p b/p,diff --git a/u b/u"
  check "workflow $event: the live branch's checkers are handed over" "$(cat "$C.tmp/checkers/check-commits.mjs" 2>/dev/null)" 'console.log("live")'
  check "workflow $event: the gate is told where they are" "$(cut -d= -f1 "$C.env" | paste -sd, -)" "FORK_GATE_COMMITS,FORK_GATE_MERGES,FORK_GATE_DIFF,FORK_GATE_TRUSTED_CHECKERS,FORK_GATE_UPSTREAM_FILES"
done

# ---- the workflow hands the pull request description over in a file, never through the shell's command line ----
body_step() { awk '/^      - name: Keep the pull request description/ { found = 1 } found && /^        run: \|/ { run = 1; next } run && /^      [^ ]/ { exit } run { print substr($0, 11) }' "$WORKFLOW"; }
check "workflow: the description step runs on pull requests only" \
  "$(awk '/^      - name: Keep the pull request description/ { found = 1; next } found { print; exit }' "$WORKFLOW")" "        if: github.event_name == 'pull_request'"
check "workflow: the description comes through the environment" "$(grep -c '^          PR_BODY: \${{ github.event.pull_request.body }}$' "$WORKFLOW")" 1
body_step > "$W/body.sh"
check "workflow: the description step is found" "$([ -s "$W/body.sh" ] && echo found)" found
check "workflow: the description is never written into the step" "$(grep -c 'github.event' "$W/body.sh")" 0
BODY="Ratchet additions:
- \`binaries package.json lua\` \$(touch $W/ran) \"quoted\" 'single' \\ end"
mkdir -p "$W/body.tmp" && : > "$W/body.env"
(PR_BODY=$BODY RUNNER_TEMP="$W/body.tmp" GITHUB_ENV="$W/body.env" bash --noprofile --norc -eo pipefail "$W/body.sh") > "$W/body.out" 2>&1
check "workflow: the description step runs" "$?" 0
check "workflow: the description is kept as written, nothing in it run" "$([ "$(cat "$W/body.tmp/pr-body")" = "$BODY" ] && [ ! -e "$W/ran" ] && echo same)" same
check "workflow: the gate is told where the description is" "$(cat "$W/body.env")" "FORK_GATE_PR_BODY=$W/body.tmp/pr-body"

# ---- the host runner uses the same options (it cannot run here: it needs the server) ----
for file in "$HOST_GATE" "$WORKFLOW"; do
  check "runner $(basename "$file"): diffs with the options tested here" "$(grep -cF -- "-c core.quotePath=false diff $DIFF_OPTS" "$file")" 1
  check "runner $(basename "$file"): lists commits with the options tested here" "$(grep -cF -- "log -z --no-merges --no-show-signature --encoding=UTF-8 --format='%H%n%B'" "$file")" 1
  check "runner $(basename "$file"): leaves out upstream's tags only" "$(grep -cF 'https://github.com/bookorbit/bookorbit.git "+refs/tags/v*:refs/upstream-tags/v*"' "$file")" 1
done
# ---- ports: gate files that come unchanged from an accepted upstream release ----
# port_repo: a fork cut from upstream v1 that changed vitest.config.ts, and upstream v2, which changes eslint.config.ts,
# vitest.config.ts and app.ts and adds a script. The live branch lists v2 as accepted.
FILES_CHECK="$ROOT/scripts/fork/check-upstream-files.sh"
MACHINE=client/eslint.config.ts
port_repo() {
  new_repo
  echo 'export default 1' > "$REPO/$MACHINE"
  echo 'export default 1' > "$REPO/client/vitest.config.ts"
  commit_change "chore: upstream v1"
  git -C "$REPO" switch -q -c upstream
  echo 'export default 2' > "$REPO/$MACHINE"
  echo 'export default 2' > "$REPO/client/vitest.config.ts"
  echo 'export const x = 1' > "$REPO/client/scripts/locale-source-keys.mjs"
  app_change
  commit_change "feat: release two of upstream"
  V2=$(git -C "$REPO" rev-parse HEAD)
  git -C "$REPO" update-ref refs/upstream-tags/v2 "$V2"
  git -C "$REPO" switch -q change
  echo 'export default 1 // ours' > "$REPO/client/vitest.config.ts"
  printf '# accepted\nv2 %s\n' "${1:-$V2}" > "$REPO/scripts/fork/upstream-releases.txt"
  commit_change "chore: accept v2"
  git -C "$REPO" branch -q -f live
}
# port <commit to merge>: the merge, with vitest.config.ts kept as the fork has it.
port() {
  git -C "$REPO" merge -q --no-ff --no-commit -X ours "$1" > /dev/null 2>&1
  git -C "$REPO" checkout -q live -- client/vitest.config.ts
  git -C "$REPO" commit -q -m "chore: merge upstream v2"
}
port_run() {
  local tags
  tags=$(git -C "$REPO" for-each-ref --format='%(refname)' refs/upstream-tags/)
  git -C "$REPO" $LOG_OPTS live..HEAD --not $tags > "$REPO.commits"
  git -C "$REPO" -c core.quotePath=false diff $DIFF_OPTS live...HEAD > "$REPO.diff"
  bash "$FILES_CHECK" "$REPO" live HEAD > "$REPO.upstream" || { echo "files check failed"; return; }
  FORK_GATE_UPSTREAM_FILES="$REPO.upstream" guard_verdict
}
port_repo; port "$V2"
check "port: gate files of an accepted release pass" "$(port_run | cut -c1)" 0
check "port: each of them is named with its release" "$(grep '^\[NOTE\]' "$REPO.out" | sort | paste -sd'|' -)" \
  "[NOTE] gate file from upstream v2, unchanged: client/eslint.config.ts|[NOTE] gate file from upstream v2, unchanged: client/scripts/locale-source-keys.mjs"
echo 'export default 3' > "$REPO/$MACHINE"; commit_change "fix: our own edit"
check "port: a gate file edited after the merge is refused" "$(port_run | cut -c1)" 1
# The pull request runner checks out the merge at depth 1, so that commit shows no parents: the head says what is merged.
port_repo; port "$V2"; head=$(git -C "$REPO" rev-parse HEAD); base=$(git -C "$REPO" rev-parse live)
git -C "$REPO" switch -q --detach live; git -C "$REPO" merge -q --no-ff -m "Merge the port" "$head"; git -C "$REPO" branch -q pull
git clone -q --depth 1 --branch pull "file://$REPO" "$REPO.shallow" 2> /dev/null
git -C "$REPO.shallow" fetch -q origin "$base" "$head" "+refs/upstream-tags/*:refs/upstream-tags/*"
check "port: found on the pull request runner's shallow checkout" "$(bash "$FILES_CHECK" "$REPO.shallow" "$base" "$head" HEAD | cut -f1 | sort | paste -sd, -)" \
  "client/eslint.config.ts,client/scripts/locale-source-keys.mjs,server/src/app/app.ts"
check "port: the shallow merge alone would not show it" "$(bash "$FILES_CHECK" "$REPO.shallow" "$base" HEAD)" ""
check "workflow: hands over the head beside the merge" "$(grep -cF '"$TREE_BASE" "$TO" HEAD >' "$WORKFLOW")" 1
port_repo 48148657b; port "$V2"
check "port: says why a release does not count" "$(bash "$FILES_CHECK" "$REPO" live HEAD 2>&1 > /dev/null | grep -c 'v2')" 1
port_repo; git -C "$REPO" switch -q -c made-up upstream
echo 'export default 9' > "$REPO/$MACHINE"; commit_change "feat: release two of upstream"
FAKE=$(git -C "$REPO" rev-parse HEAD); git -C "$REPO" tag v2 "$FAKE"; git -C "$REPO" switch -q change; port "$FAKE"
check "port: a made-up upstream commit with a changed gate file is refused" "$(port_run | cut -c1)" 1
port_repo; git -C "$REPO" switch -q -c made-up upstream
echo 'export default 9' > "$REPO/$MACHINE"; commit_change "feat: release three of upstream"
FAKE=$(git -C "$REPO" rev-parse HEAD); git -C "$REPO" switch -q change; port "$FAKE"
printf 'v2 %s\nv3 %s\n' "$V2" "$FAKE" > "$REPO/scripts/fork/upstream-releases.txt"; commit_change "chore: accept v3"
check "port: a release the branch itself accepts does not count" "$(port_run | cut -c1)" 1
port_repo 0000000000000000000000000000000000000000; port "$V2"
check "port: a tag at another commit than the accepted one does not count" "$(port_run | cut -c1)" 1
port_repo; git -C "$REPO" checkout -q "$V2" -- "$MACHINE"; commit_change "fix: take a gate file"
check "port: a copied gate file without the release merged is refused" "$(port_run | cut -c1)" 1
port_repo; port "$V2"; git -C "$REPO" checkout -q "$V2" -- client/vitest.config.ts; commit_change "fix: take upstream's"
check "port: upstream's version of a gate file the fork changed is refused" "$(port_run | cut -c1)" 1
port_repo; port "$V2"; mv "$REPO/scripts/fork/known-upstream-failures.txt" "$REPO/scripts/fork/gone.txt"; commit_change "fix: move a list"
check "port: other gate changes beside it are refused" "$(port_run | cut -c1)" 1

# The host gates a commit once more after its merge, when live already holds it: its change must still be judged.
eval "$(sed -n '/^change_base() {/,/^}/p' "$HOST_GATE")"
type change_base > /dev/null 2>&1 || change_base() { git -C "$REPO" rev-parse "$2"; }
new_repo
live_before=$(git -C "$REPO" rev-parse HEAD)
git -C "$REPO" switch -q -c judged-change
app_change
commit_change "fix: a change to judge"
change=$(git -C "$REPO" rev-parse HEAD)
check "runner bookorbit-gate: an unmerged change starts at live" "$(change_base "$change" "$live_before")" "$live_before"
check "runner bookorbit-gate: a squashed or pushed tip of live starts at its parent" "$(change_base "$change" "$change")" "$live_before"
git -C "$REPO" switch -q --detach "$live_before"
git -C "$REPO" merge -q --no-ff -m "Merge the change" "$change"
merged=$(git -C "$REPO" rev-parse HEAD)
check "runner bookorbit-gate: a merged tip of live starts at its first parent" "$(change_base "$merged" "$merged")" "$live_before"
check "runner bookorbit-gate: a merged tip of live has commits to judge" "$(git -C "$REPO" log --no-merges --format=%s "$(change_base "$merged" "$merged")..$merged")" "fix: a change to judge"
check "runner bookorbit-gate: a commit live holds only through a merge is refused" "$(change_base "$change" "$merged" > /dev/null 2>&1 && echo judged || echo refused)" refused
root=$(git -C "$REPO" rev-list --max-parents=0 HEAD | tail -1)
check "runner bookorbit-gate: a commit of live with no parent is refused" "$(change_base "$root" "$merged" > /dev/null 2>&1 && echo judged || echo refused)" refused
# The merges of live after its last gated commit are judged too, each on its own: a guard change beside an ordinary one
# is right in two pull requests and refused in one diff.
eval "$(sed -n '/^ungated_merges() {/,/^}/p' "$HOST_GATE")"
type ungated_merges > /dev/null 2>&1 || ungated_merges() { echo none; }
LOGS="$SCRATCH/gate-logs"; mkdir -p "$LOGS"
git -C "$REPO" commit -q --allow-empty -m "fix: second"; second=$(git -C "$REPO" rev-parse HEAD)
git -C "$REPO" commit -q --allow-empty -m "fix: third"; third=$(git -C "$REPO" rev-parse HEAD)
check "runner bookorbit-gate: with no known pass, it says so" "$(ungated_merges "$third"; echo "code $?")" "code 1"
echo "GATE PASS $live_before now" > "$LOGS/$live_before.log"
check "runner bookorbit-gate: every merge since the last pass is judged, oldest first" "$(ungated_merges "$third" | paste -sd' ' -)" "$merged $second"
check "runner bookorbit-gate: a merge live accepts is not judged again" "$(ungated_merges "$third" "$merged" | paste -sd' ' -)" "$second"
check "runner bookorbit-gate: history that cannot be read is an error, not a missing pass" "$(ungated_merges nothing 2> /dev/null; echo "code $?")" "code 2"
echo "GATE FAIL $second now" > "$LOGS/$second.log"
check "runner bookorbit-gate: a failed gate is not a pass" "$(ungated_merges "$third" | paste -sd' ' -)" "$merged $second"
echo "GATE PASS $second now" > "$LOGS/$second.log"
check "runner bookorbit-gate: nothing more to judge after a gated parent" "$(ungated_merges "$third"; echo "code $?")" "code 0"
# The host's own writing step and the gate's loop over earlier merges, run for real on: a guard change and an ordinary
# one (right apart, refused in one diff), then a merge whose message carries a co-author line.
eval "$(sed -n '/^write_change() {/,/^}/p' "$HOST_GATE")"
upstream_tags=""
new_repo
cp "$ROOT"/scripts/fork/check-*.mjs "$ROOT/scripts/fork/check-upstream-files.sh" "$REPO/scripts/fork/"
commit_change "chore: checkers on live"
echo '// stricter' >> "$REPO/client/scripts/validate-locales.mjs"
commit_change $'fix: stricter check\n\nGuard: the reason for this change'; guard_step=$(git -C "$REPO" rev-parse HEAD)
app_change; commit_change "fix: ordinary work"; app_step=$(git -C "$REPO" rev-parse HEAD)
git -C "$REPO" switch -q -c side; app_change; commit_change "fix: side work"
git -C "$REPO" switch -q change
git -C "$REPO" merge -q --no-ff -m $'Merge side\n\nCo-authored-by: x <x@x>' side; merge_step=$(git -C "$REPO" rev-parse HEAD)
earlier_run() {
  local step_commit dir="$SCRATCH/earlier-$RANDOM$RANDOM"
  for step_commit in "$@"; do write_change "$step_commit^1" "$step_commit" "$dir/$step_commit" || { echo unwritten; return; }; done
  (
    failed=0; log="$dir/log"
    step() { local name=$1; shift 2; if "$@" > "$log" 2>&1; then echo "PASS ${name%% of*}"; else echo "FAIL ${name%% of*}"; fi; }
    FORK_GATE_EARLIER="$dir"
    eval "$(sed -n '/^for earlier in /,/^done/p' "$ROOT/scripts/fork/gate.sh")"
  ) | paste -sd, -
}
check "earlier merges: a guard change passes on its own" "$(earlier_run "$guard_step")" "PASS commit messages,PASS guard changes"
check "earlier merges: ordinary work passes on its own" "$(earlier_run "$app_step")" "PASS commit messages,PASS guard changes"
check "earlier merges: a co-author line in a merge is refused" "$(earlier_run "$merge_step")" "FAIL commit messages,PASS guard changes"
check "gate.sh: merge messages that are not handed over are printed as skipped" "$(grep -c '^  .*SKIPPED\] merge messages' "$ROOT/scripts/fork/gate.sh")" 1
check "earlier merges: none to judge, nothing runs" "$(earlier_run)" ""
check "runner bookorbit-gate: hands the checker the judged commit's lists" "$(grep -cF -e '-e FORK_GATE_JUDGED=/gate/changes/current/judged' "$HOST_GATE")" 1

echo "Guard check cases: $passed passed, $failures failed"
[ "$failures" = 0 ]
