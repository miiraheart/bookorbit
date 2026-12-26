#!/usr/bin/env python3
"""Facts for the merge order of the open pull requests into the live branch.

Usage, from the repository root: scripts/fork/merge-order-facts.py <out folder> [live branch] [port pull request]
Fetches every open pull request's head (refs/remotes/pr/N), then for each one: its Fork gate result, the files it
changes, the migrations it adds (content, tables, journal `when`) and any migration of live it renames, edits or
deletes, its conflicts with the live branch, the open pull requests it is stacked on or shares commits with, and the
conflicts it would meet once its parents are merged. Pairs: does one pull request conflict with another once that one
is merged into live, and the same against the port pull request. Writes prs.json, status.json and facts.json in
<out folder> for merge-order-plan.py. Run it again before each wave: every merge moves it.
"""
import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime
from itertools import combinations

MIGRATIONS = "server/src/db/migrations/"
JOURNAL = MIGRATIONS + "meta/_journal.json"
GATE_WORKFLOW = "Fork gate"
GATE_JOBS = ("Fork gate checks", "Fork gate database cases", "Fork gate")
IDENTITY = ("-c", "user.name=merge-order", "-c", "user.email=merge-order@localhost")
TABLES = re.compile(
    r'(?:CREATE TABLE(?: IF NOT EXISTS)?|ALTER TABLE(?: ONLY)?|CREATE (?:UNIQUE )?INDEX(?: CONCURRENTLY)?(?: IF NOT EXISTS)? "[^"]+" ON(?: ONLY)?|INSERT INTO|UPDATE|DELETE FROM)\s+(?:"public"\.)?"([a-z_0-9]+)"')
PR_QUERY = """query($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, first: 40, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number title headRefName headRefOid isDraft baseRefName isCrossRepository
        commits(last: 1) { nodes { commit { oid statusCheckRollup { contexts(first: 100) { nodes {
          ... on CheckRun { name status conclusion startedAt checkSuite { workflowRun { databaseId workflow { name } } } }
        } } } } } }
      }
    }
  }
}"""


def git(*args, ok=(0,)):
    r = subprocess.run(["git", *args], capture_output=True, text=True)
    if r.returncode not in ok:
        raise RuntimeError(f"git {args}: {r.stderr}")
    return r


def zsplit(text):
    return [x for x in text.split("\0") if x]


def merge(*args):
    r = git("merge-tree", "--write-tree", "-z", "--name-only", "--no-messages", *args, ok=(0, 1))
    out = zsplit(r.stdout)
    return out[0], (out[1:] if r.returncode else [])


def is_ancestor(a, b):
    return git("merge-base", "--is-ancestor", a, b, ok=(0, 1)).returncode == 0


def graphql(owner, name, after):
    args = ["gh", "api", "graphql", "-f", f"query={PR_QUERY}", "-F", f"owner={owner}", "-F", f"name={name}"]
    if after:
        args += ["-F", f"after={after}"]
    for wait in (0, 60, 180, 600):
        time.sleep(wait)
        r = subprocess.run(args, capture_output=True, text=True)
        if r.returncode == 0:
            return json.loads(r.stdout)["data"]["repository"]["pullRequests"]
        print(f"GitHub refused the query, waiting before a retry: {r.stderr.strip()[:200]}", file=sys.stderr)
    raise RuntimeError("GitHub refused the pull request query four times")


def fetch_prs(repo, live_branch):
    # One query, so each gate result belongs to the head commit read with it; then the fetched head must be that commit.
    owner, name = repo.split("/")
    prs, after = [], None
    while True:
        page = graphql(owner, name, after)
        for p in page["nodes"]:
            commit = (p.pop("commits")["nodes"] or [{}])[0].get("commit") or {}
            rollup = commit.get("statusCheckRollup") or {}
            p["checks"] = [c for c in (rollup.get("contexts") or {}).get("nodes", []) if c.get("name")]
            p["checksOid"] = commit.get("oid")
            prs.append(p)
        if not page["pageInfo"]["hasNextPage"]:
            break
        after = page["pageInfo"]["endCursor"]
    subprocess.run(["git", "fetch", "-q", "origin", live_branch, "+refs/pull/*/head:refs/remotes/pr/*"], check=True)
    return prs


def when(text):
    return datetime.fromisoformat(text.replace("Z", "+00:00"))


def gate_of(checks, behind, live_at):
    runs = {}
    for c in checks:
        run = (c.get("checkSuite") or {}).get("workflowRun") or {}
        if (run.get("workflow") or {}).get("name") != GATE_WORKFLOW:
            continue
        jobs = runs.setdefault(run["databaseId"], {})
        if c["name"] not in jobs or c["startedAt"] > jobs[c["name"]]["startedAt"]:
            jobs[c["name"]] = c
    if not runs:
        return None
    finished = [r for r in sorted(runs) if verdict(runs[r], behind, live_at) != "RUNNING"]
    latest = verdict(runs[max(runs)], behind, live_at)
    if latest == "RUNNING" and finished:
        return f"RUNNING (last finished: {verdict(runs[finished[-1]], behind, live_at)})"
    return latest


def verdict(jobs, behind, live_at):
    if any(j["status"] != "COMPLETED" for j in jobs.values()):
        return "RUNNING"
    if any(name not in jobs for name in GATE_JOBS[:2]):
        return "OLD GATE without the database cases, rerun"
    if GATE_JOBS[2] not in jobs:
        return "RUNNING"
    failed = [jobs[name]["conclusion"] for name in GATE_JOBS if jobs[name]["conclusion"] != "SUCCESS"]
    if failed:
        return failed[0]
    if behind and min(when(jobs[name]["startedAt"]) for name in GATE_JOBS) < when(live_at):
        return "SUCCESS before live moved, rerun"
    return "SUCCESS"


def gate_status(prs, d, live_at):
    status = []
    for p in prs:
        n = str(p["number"])
        fetched = git("rev-parse", "-q", "--verify", f"refs/remotes/pr/{n}", ok=(0, 1)).stdout.strip()
        behind = d["facts"].get(n, {}).get("behind", 0)
        gate = gate_of(p["checks"], behind, live_at)
        if fetched != p["headRefOid"] or p["checksOid"] != p["headRefOid"]:
            gate = "HEAD MOVED, rerun"
        status.append({"n": p["number"], "gate": gate})
    return status


def stem(file):
    return file.rsplit("/", 1)[-1].removesuffix(".sql")


def suffix(file):
    return stem(file).split("_", 1)[-1]


def journal_of(ref):
    r = git("show", f"{ref}:{JOURNAL}", ok=(0, 128))
    return json.loads(r.stdout)["entries"] if r.returncode == 0 else []


def live_migrations(live):
    blobs = {}
    for entry in zsplit(git("ls-tree", "-z", live, "--", MIGRATIONS).stdout):
        info, path = entry.split("\t", 1)
        if path.endswith(".sql"):
            blobs[info.split()[2]] = path.rsplit("/", 1)[-1]
    return blobs


def migration_diff(live, head):
    entries = zsplit(git("diff", "--name-status", "-z", "--find-renames", f"{live}...{head}", "--", MIGRATIONS).stdout)
    added, changes = [], []
    i = 0
    while i < len(entries):
        status = entries[i][0]
        paths = entries[i + 1:i + (3 if status in "RC" else 2)]
        i += 1 + len(paths)
        if not any(x.endswith(".sql") and x.count("/") == MIGRATIONS.count("/") for x in paths):
            continue
        if status == "A":
            added.append(paths[0])
        else:
            changes.append({"status": status, "file": paths[0], **({"to": paths[1]} if len(paths) > 1 else {})})
    return added, changes


def migration_facts(live, head, live_blobs):
    added, changes = migration_diff(live, head)
    entries = {e["tag"]: e["when"] for e in journal_of(head)}
    live_names = set(live_blobs.values())
    migrations = []
    for f in sorted(added):
        name = f.rsplit("/", 1)[-1]
        blob = git("rev-parse", f"{head}:{f}").stdout.strip()
        migrations.append({
            "file": name, "blob": blob, "tables": sorted(set(TABLES.findall(git("show", f"{head}:{f}").stdout))),
            "when": entries.get(stem(name)), "in_journal": stem(name) in entries,
            "on_live": live_blobs.get(blob),
            "name_on_live_differs": name in live_names and live_blobs.get(blob) != name,
            "live_same_tag": next((x for x in sorted(live_names) if suffix(x) == suffix(name) and x != name), None)})
    return migrations, changes


def resolved(base, side):
    tree, conflicts = merge("-X", "theirs", base, side)
    return None if conflicts else tree


def commit_tree(tree, *parents):
    args = [x for p in parents for x in ("-p", p)]
    return git(*IDENTITY, "commit-tree", tree, *args, "-m", "merge order probe").stdout.strip()


def ancestors_of(parents, n):
    seen, todo = set(), list(parents[n])
    while todo:
        p = todo.pop()
        if p not in seen:
            seen.add(p)
            todo.extend(parents.get(p, ()))
    return seen


def pr_facts(p, live, live_blobs):
    n = str(p["number"])
    head = f"refs/remotes/pr/{n}"
    f = {"title": p["title"], "branch": p["headRefName"], "fork_head": p["isCrossRepository"],
         "head": git("rev-parse", head).stdout.strip(), "base": p["baseRefName"], "draft": p["isDraft"]}
    if git("merge-base", live, head, ok=(0, 1)).returncode:
        return {**f, "unrelated": True, "files": [], "migrations": [], "migration_changes": [], "live_conflicts": [],
                "ahead": 0, "behind": 0}
    migrations, changes = migration_facts(live, head, live_blobs)
    return {**f, "unrelated": False,
            "files": zsplit(git("diff", "--name-only", "-z", "--no-renames", f"{live}...{head}").stdout),
            "migrations": migrations, "migration_changes": changes, "live_conflicts": merge(live, head)[1],
            "ahead": int(git("rev-list", "--count", f"{live}..{head}").stdout),
            "behind": int(git("rev-list", "--count", f"{head}..{live}").stdout)}


def stacks(facts, live):
    branch_to_pr = {f["branch"]: n for n, f in facts.items() if not f["fork_head"]}
    related = [n for n in facts if not facts[n]["unrelated"]]
    for a in facts:
        facts[a]["same_head"] = sorted(b for b in facts if b != a and facts[b]["head"] == facts[a]["head"])
        facts[a]["contains"] = sorted(b for b in related if a != b and a in related and facts[b]["ahead"]
                                      and b not in facts[a]["same_head"] and is_ancestor(f"refs/remotes/pr/{b}", f"refs/remotes/pr/{a}"))
        parents = set(facts[a]["contains"]) | ({branch_to_pr[facts[a]["base"]]} if facts[a]["base"] in branch_to_pr else set())
        facts[a]["parents"] = sorted(parents - {a})
    parents = {n: facts[n]["parents"] for n in facts}
    ancestors = {n: ancestors_of(parents, n) for n in facts}
    commits = {n: set(git("rev-list", f"{live}..refs/remotes/pr/{n}").stdout.split()) for n in related}
    shares = []
    for a, b in combinations(sorted(related, key=int), 2):
        if a in ancestors[b] or b in ancestors[a] or facts[a]["head"] == facts[b]["head"]:
            continue
        common = commits[a] & commits[b]
        for x in ancestors[a] & ancestors[b]:
            common -= commits.get(x, set())
        if common:
            shares.append([a, b])
    return ancestors, shares


def after_stack(facts, ancestors, n, live):
    # Merge the parents into live one by one, each resolved its own way, then see what this one meets.
    if n in ancestors[n] or facts[n]["unrelated"] or any(facts[x]["unrelated"] for x in ancestors[n]):
        return None
    current = git("rev-parse", live).stdout.strip()
    for x in sorted(ancestors[n], key=lambda x: (len(ancestors[x]), int(x))):
        tree = resolved(current, f"refs/remotes/pr/{x}")
        if tree is None:
            return None
        current = commit_tree(tree, current, f"refs/remotes/pr/{x}")
    return merge(current, f"refs/remotes/pr/{n}")[1]


def collect(prs, live, live_branch, port):
    live_sha = git("rev-parse", live).stdout.strip()
    live_tree = git("rev-parse", f"{live}^{{tree}}").stdout.strip()
    live_journal = journal_of(live)
    live_blobs = live_migrations(live)
    facts = {}
    for p in prs:
        if git("rev-parse", "-q", "--verify", f"refs/remotes/pr/{p['number']}", ok=(0, 1)).returncode == 0:
            facts[str(p["number"])] = pr_facts(p, live, live_blobs)
    ancestors, shares = stacks(facts, live)
    for n in facts:
        if facts[n]["parents"]:
            facts[n]["after_stack"] = after_stack(facts, ancestors, n, live)
    # Each side is live with that pull request merged, its own conflicts with live settled its own way; merged against
    # each other on live, what is left is what one meets once the other is merged.
    trees = {n: None if f["unrelated"] else resolved(live, f"refs/remotes/pr/{n}") for n, f in facts.items()}

    def against(a, b):
        if trees[a] is None or trees[b] is None:
            return None
        return merge(f"--merge-base={live_tree}", trees[a], trees[b])[1]

    pairs, unmeasured = {}, []
    for a, b in combinations(sorted(facts, key=int), 2):
        if a in ancestors[b] or b in ancestors[a] or not set(facts[a]["files"]) & set(facts[b]["files"]):
            continue
        conflicts = against(a, b)
        if conflicts is None:
            unmeasured.append([a, b])
        elif conflicts:
            pairs[f"{a}-{b}"] = conflicts
    vs_port = {n: against(port, n) for n in facts if port in facts and n != port and port not in ancestors[n]}
    return {"live_branch": live_branch, "live": live_sha, "live_migrations": len(live_journal),
            "live_max_when": max((e["when"] for e in live_journal), default=0), "port": port, "facts": facts,
            "pairs": pairs, "unmeasured_pairs": unmeasured, "vs_port": vs_port, "shares": shares}


def named_live_branch():
    names = os.path.join(os.path.dirname(os.path.abspath(__file__)), "host", "live-branch.sh")
    r = subprocess.run(["bash", "-c", '. "$1" && printf %s "$LIVE_BRANCH"', "_", names], capture_output=True, text=True)
    if r.returncode or not r.stdout:
        raise RuntimeError(f"cannot read LIVE_BRANCH from {names}: {r.stderr}")
    return r.stdout


def main():
    out = sys.argv[1]
    live_branch = sys.argv[2] if len(sys.argv) > 2 else named_live_branch()
    port = sys.argv[3] if len(sys.argv) > 3 else "38"
    live = f"origin/{live_branch}"
    prs = fetch_prs(os.environ.get("BOOKORBIT_FORK_REPO", "miiraheart/bookorbit"), live_branch)
    os.makedirs(out, exist_ok=True)
    d = collect(prs, live, live_branch, port)
    status = gate_status(prs, d, git("log", "-1", "--format=%cI", live).stdout.strip())
    json.dump([{k: v for k, v in p.items() if k not in ("checks", "checksOid")} for p in prs], open(f"{out}/prs.json", "w"))
    json.dump(status, open(f"{out}/status.json", "w"))
    json.dump(d, open(f"{out}/facts.json", "w"), indent=1)
    print(len(d["facts"]), "prs,", len(d["pairs"]), "conflicting pairs,", len(d["unmeasured_pairs"]), "unmeasured")


if __name__ == "__main__":
    main()
