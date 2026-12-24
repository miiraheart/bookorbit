#!/usr/bin/env bash
# Sourced by bookorbit-build and bookorbit-deploy, from next to heavy.sh: has the gate passed on commit $1?
# Needs REPO (the server's main repository), LOGS (gate-logs) and LIVE_BRANCH.
#
# Yes when bookorbit-gate passed on it here, or when the GitHub Fork gate run started on its branch (workflow_dispatch)
# on exactly that commit is green. A dispatched run checks out the commit itself, where a pull request run tests its
# merge with the live branch, so only a dispatched run counts. It counts only while the commit's gate.sh, gate
# workflow and listed upstream failures are the live branch's own, since that run uses the commit's copies: a commit
# that changed them is judged here by bookorbit-gate, which reads them from the live branch. A squash merge makes a
# new commit: dispatch the gate on the live branch to cover it.
GATE_TRUSTED_PATHS=(scripts/fork/gate.sh scripts/fork/known-upstream-failures.txt scripts/fork/known-database-failures.txt .github/workflows/fork-gate.yml .github/actions/setup-node-pnpm)

gate_passed_here() {
  tail -1 "$LOGS/$1.log" 2> /dev/null | grep -q "^GATE PASS $1"
}

github_gate_passed() {
  local sha="$1" repo="${BOOKORBIT_GITHUB_REPO:-miiraheart/bookorbit}"
  if [ "${BOOKORBIT_GATE_NO_FETCH:-0}" != 1 ]; then
    git -C "$REPO" fetch --quiet origin "+refs/heads/$LIVE_BRANCH:refs/remotes/origin/$LIVE_BRANCH" || return 1
  fi
  if ! git -C "$REPO" diff --quiet "origin/$LIVE_BRANCH" "$sha" -- "${GATE_TRUSTED_PATHS[@]}"; then
    echo "note: the gate files at ${sha:0:9} differ from $LIVE_BRANCH: a GitHub run of it does not count" >&2
    return 1
  fi
  curl -fsS "https://api.github.com/repos/$repo/actions/workflows/fork-gate.yml/runs?head_sha=$sha&event=workflow_dispatch&status=success&per_page=20" |
    node -e '
      let body = ""
      process.stdin.on("data", (chunk) => (body += chunk))
      process.stdin.on("end", () => {
        const runs = JSON.parse(body).workflow_runs ?? []
        const ok = runs.some((run) => run.head_sha === process.argv[1] && run.conclusion === "success" && run.event === "workflow_dispatch")
        process.exit(ok ? 0 : 1)
      })
    ' "$sha"
}

# Prints where the pass comes from, or fails.
gate_passed() {
  if gate_passed_here "$1"; then
    echo "gate: passed on this server"
  elif github_gate_passed "$1"; then
    echo "gate: a green Fork gate run on GitHub, started on the branch, on ${1:0:9}"
  else
    return 1
  fi
}
