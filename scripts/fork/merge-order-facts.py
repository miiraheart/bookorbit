#!/usr/bin/env python3
"""Facts for the merge order of the open pull requests into the live branch.

Usage, from the repository root: scripts/fork/merge-order-facts.py <out folder> [live branch] [port pull request]
Fetches every open pull request's head (refs/remotes/pr/N), then for each one: the files it changes, the migrations it
adds and their tables, its conflicts with the live branch, the open pull requests it contains, its conflicts with every
other open pull request that touches a common file, and its conflicts with the port pull request. Writes prs.json,
status.json and facts.json in <out folder> for merge-order-plan.py. Run it again before each wave: every merge moves it.
"""
import json
import os
import re
import subprocess
import sys
from itertools import combinations

OUT = sys.argv[1]
LIVE_BRANCH = sys.argv[2] if len(sys.argv) > 2 else "audibox/3.12.0"
LIVE = f"origin/{LIVE_BRANCH}"
PORT_PR = sys.argv[3] if len(sys.argv) > 3 else "38"
REPO = os.environ.get("BOOKORBIT_FORK_REPO", "miiraheart/bookorbit")


def git(*args, ok=(0,)):
    r = subprocess.run(["git", *args], capture_output=True, text=True)
    if r.returncode not in ok:
        raise RuntimeError(f"git {args}: {r.stderr}")
    return r


os.makedirs(OUT, exist_ok=True)
# One query, so each gate result belongs to the head commit read with it; then the fetched head must be that commit.
gh = ["gh", "pr", "list", "-R", REPO, "--state", "open", "--limit", "500"]
fields = "number,title,headRefName,headRefOid,isDraft,baseRefName,isCrossRepository,statusCheckRollup"
prs = json.loads(subprocess.run([*gh, "--json", fields], capture_output=True, text=True, check=True).stdout)
subprocess.run(["git", "fetch", "-q", "origin", LIVE_BRANCH, "+refs/pull/*/head:refs/remotes/pr/*"], check=True)
status = []
for p in prs:
    fetched = git("rev-parse", "-q", "--verify", f"refs/remotes/pr/{p['number']}", ok=(0, 1)).stdout.strip()
    gate = next((c.get("conclusion") for c in p.pop("statusCheckRollup") if c.get("name") == "Fork gate"), None)
    if fetched != p["headRefOid"]:
        gate = "HEAD MOVED, rerun"
    status.append({"n": p["number"], "gate": gate})
json.dump(prs, open(f"{OUT}/prs.json", "w"))
json.dump(status, open(f"{OUT}/status.json", "w"))
live_sha = git("rev-parse", LIVE).stdout.strip()
facts = {}
for p in prs:
    n = p["number"]
    head = f"refs/remotes/pr/{n}"
    if git("rev-parse", "-q", "--verify", head, ok=(0, 1)).returncode:
        continue
    base = p["baseRefName"]
    base_ref = LIVE if base == "audibox/3.12.0" else f"origin/{base}"
    files = git("diff", "--name-only", "--no-renames", f"{LIVE}...{head}").stdout.split()
    added = git("diff", "--name-only", "--diff-filter=A", f"{LIVE}...{head}", "--", "server/src/db/migrations/*.sql").stdout.split()
    migrations = []
    for f in added:
        sql = git("show", f"{head}:{f}", ok=(0, 128)).stdout
        tables = sorted(set(re.findall(
            r'(?:CREATE TABLE(?: IF NOT EXISTS)?|ALTER TABLE(?: ONLY)?|CREATE (?:UNIQUE )?INDEX(?: CONCURRENTLY)?(?: IF NOT EXISTS)? "[^"]+" ON(?: ONLY)?|INSERT INTO|UPDATE|DELETE FROM)\s+(?:"public"\.)?"([a-z_0-9]+)"', sql)))
        blob = git("rev-parse", f"{head}:{f}").stdout.strip()
        # A file the live branch already has came in through another merge: the pull request takes live's copy.
        on_live = git("cat-file", "-e", f"{LIVE}:{f}", ok=(0, 128)).returncode == 0
        migrations.append({"file": f.split("/")[-1], "blob": blob, "tables": tables, "on_live": on_live})
    mt = git("merge-tree", "--write-tree", "--name-only", "--no-messages", LIVE, head, ok=(0, 1))
    conflicts = [l for l in mt.stdout.split("\n")[1:] if l.strip()] if mt.returncode == 1 else []
    behind = int(git("rev-list", "--count", f"{head}..{LIVE}").stdout)
    ahead = int(git("rev-list", "--count", f"{LIVE}..{head}").stdout)
    facts[str(n)] = {"title": p["title"], "branch": p["headRefName"], "fork_head": p["isCrossRepository"],
                "head": git("rev-parse", head).stdout.strip(), "base": base, "draft": p["isDraft"], "files": files,
                "migrations": migrations, "live_conflicts": conflicts, "ahead": ahead, "behind": behind}
# stacked-on: another open PR whose own commits (not in live) are all in this head. Two open PRs on the same commit
# would contain each other; they are listed as twins instead, and the planner stops on them.
for a in facts:
    stack = []
    facts[a]["same_head"] = sorted(b for b in facts if b != a and facts[b]["head"] == facts[a]["head"])
    for b in facts:
        if a == b or facts[b]["ahead"] == 0 or b in facts[a]["same_head"]:
            continue
        if git("merge-base", "--is-ancestor", f"refs/remotes/pr/{b}", f"refs/remotes/pr/{a}", ok=(0, 1)).returncode == 0:
            stack.append(str(b))
    facts[a]["contains"] = sorted(stack)
# pairwise conflicts among PRs that touch a common file (skip pairs where one contains the other, or is based on the
# other's branch: a rebased parent is no longer an ancestor, but the child is still built on it)
pairs = {}
nums = sorted(facts)
based_on = lambda x, y: not facts[y]["fork_head"] and facts[x]["base"] == facts[y]["branch"]
for a, b in combinations(nums, 2):
    if b in facts[a]["contains"] or a in facts[b]["contains"] or based_on(a, b) or based_on(b, a):
        continue
    common = (set(facts[a]["files"]) & set(facts[b]["files"]))
    if not common:
        continue
    mt = git("merge-tree", "--write-tree", "--name-only", "--no-messages", f"refs/remotes/pr/{a}", f"refs/remotes/pr/{b}", ok=(0, 1))
    if mt.returncode == 1:
        pairs[f"{a}-{b}"] = [l for l in mt.stdout.split("\n")[1:] if l.strip()]
vs_port = {}
if PORT_PR in facts:
    for n in facts:
        if n == PORT_PR:
            continue
        mt = git("merge-tree", "--write-tree", "--name-only", "--no-messages", f"refs/remotes/pr/{PORT_PR}", f"refs/remotes/pr/{n}", ok=(0, 1))
        vs_port[n] = [l for l in mt.stdout.split("\n")[1:] if l.strip()] if mt.returncode == 1 else []
json.dump({"live": live_sha, "port": PORT_PR, "facts": facts, "pairs": pairs, "vs_port": vs_port}, open(f"{OUT}/facts.json", "w"), indent=1)
print(len(facts), "prs,", len(pairs), "conflicting pairs")
