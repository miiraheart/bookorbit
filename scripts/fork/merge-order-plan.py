#!/usr/bin/env python3
"""The merge order of the open pull requests, from what merge-order-facts.py wrote.

Usage: scripts/fork/merge-order-plan.py <out folder>   (prints a markdown table and three summary lines)
Order: a pull request after the ones it is stacked on; among those free to merge, gate-green, conflict-free with the
live branch and not a draft first, then those without a migration before those with one (so migrations are
regenerated once, late, in a known order), then the fewest code conflicts with other open pull requests. Migration
numbers are given in that order from the live branch's next number; a "(regenerate)" one must be regenerated with
drizzle-kit on top of what merged before it, never renumbered by hand.
"""
import collections
import json
import subprocess
import sys

def kind(f):
    if f.startswith("server/src/db/migrations/"):
        return "mig"
    if "route-inventory" in f or f.endswith("ui-registry.json") or f.startswith("client/src/locales/") or f.endswith("pnpm-lock.yaml"):
        return "gen"
    return "code"


def plan(d, status, live_migrations):
    lines = []
    out = lambda *a: lines.append(" ".join(str(x) for x in a))
    F = d["facts"]
    P = d["pairs"]
    VP = d.get("vs_port", {})
    PORT = d.get("port", "38")
    ST = {str(x["n"]): x for x in status}
    # A head branch of a pull request from another repository is not a branch here, so nothing can be based on it.
    branch_to_pr = {f["branch"]: n for n, f in F.items() if not f.get("fork_head")}
    twins = sorted({tuple(sorted([n, *f["same_head"]], key=int)) for n, f in F.items() if f.get("same_head")})
    if twins:
        raise SystemExit("open pull requests on the same commit, close or move one of each: " + "; ".join(" = ".join(f"#{n}" for n in t) for t in twins))


    # parents: the PR this one is based on (base branch) or contains
    parents = {}
    for n, f in F.items():
        ps = {str(x) for x in f["contains"]}
        if f["base"] in branch_to_pr:
            ps.add(branch_to_pr[f["base"]])
        parents[n] = {p for p in ps if p != n}
    # keep only direct parents (drop those reachable through another parent)
    def ancestors(n, seen=None):
        seen = seen or set()
        for p in parents[n]:
            if p not in seen:
                seen.add(p)
                ancestors(p, seen)
        return seen
    direct = {n: {p for p in ps if not any(p in ancestors(q) for q in ps if q != p)} for n, ps in parents.items()}

    code_partners = collections.defaultdict(set)
    mig_partners = collections.defaultdict(set)
    for k, files in P.items():
        a, b = k.split("-")
        if any(kind(f) == "code" for f in files):
            code_partners[a].add(b)
            code_partners[b].add(a)
        elif any(kind(f) == "mig" for f in files):
            mig_partners[a].add(b)
            mig_partners[b].add(a)


    LIVE_BRANCH = "audibox/3.12.0"


    def ready(n):
        s = ST.get(n, {})
        return s.get("gate") == "SUCCESS" and not F[n]["draft"] and not F[n]["live_conflicts"] and F[n]["base"] == LIVE_BRANCH


    # order: topological by stack; within a level, ready first, then no migration before migration, then fewest code partners, then number
    order = []
    done = set()
    remaining = set(F) - {PORT}
    while remaining:
        avail = [n for n in remaining if direct[n] <= done | {PORT}]
        if not avail:
            raise SystemExit("stack cycle, no order possible among: " + ", ".join(f"#{n} (on {', '.join('#' + p for p in sorted(direct[n] - done, key=int))})" for n in sorted(remaining, key=int)))
        avail.sort(key=lambda n: (not ready(n), bool(F[n]["migrations"]), len(code_partners[n]), int(n)))
        n = avail[0]
        order.append(n)
        done.add(n)
        remaining.discard(n)

    # migration numbers in that order (a PR containing another PR's migration keeps that one). A migration is the same one
    # in two pull requests when its content matches, whatever its file is called: it gets one number, and two pull requests
    # that are not stacked but carry it are duplicates, one of which must go. A file the live branch already has is not
    # numbered: the pull request merges the live branch in and takes live's copy.
    next_no = live_migrations
    assign = {}
    claimed = {}
    stale_live = {}
    duplicates = []
    for n in order:
        inherited = {(x["file"], x.get("blob")) for p in ancestors(n) for x in F[p]["migrations"]}
        own = [m for m in F[n]["migrations"] if not any(m["file"] == f or m.get("blob") == b for f, b in inherited)]
        news = []
        for m in own:
            file, key = m["file"], m.get("blob") or m["file"]
            if m.get("on_live"):
                stale_live.setdefault(n, []).append(file)
                continue
            if key in claimed:  # same migration through a sibling stack, or a duplicate pull request: already numbered
                first, number = claimed[key]
                news.append((file, number))
                if first not in ancestors(n) and n not in ancestors(first) and not (direct[n] & direct[first]):
                    duplicates.append((first, n, file))
                continue
            number = f"{next_no:04d}"
            claimed[key] = (n, number)
            news.append((file, number))
            next_no += 1
        assign[n] = news

    out(f"| Order | PR | Title | Base / stacked on | Gate | Draft | Migrations (now -> at merge) | Tables | Conflicts with live | Code conflicts with open PRs | Conflicts with port #{PORT} |")
    out("|---|---|---|---|---|---|---|---|---|---|---|")
    regen = []
    for i, n in enumerate(order, 1):
        f = F[n]
        stacked = ", ".join(f"#{p}" for p in sorted(direct[n], key=int)) or "live"
        mig = "; ".join(f"{file} -> {num}" + ("" if file.startswith(num) else " (regenerate)") for file, num in assign[n]) or "-"
        if any(not file.startswith(num) for file, num in assign[n]):
            regen.append(n)
        tables = ", ".join(sorted({t for m in f["migrations"] for t in m["tables"]})) or "-"
        lc = len(f["live_conflicts"])
        cp = ", ".join(f"#{p}" for p in sorted(code_partners[n], key=int)[:8]) + (f" +{len(code_partners[n]) - 8}" if len(code_partners[n]) > 8 else "")
        vp = VP.get(n, [])
        vpc = [x for x in vp if kind(x) == "code"]
        port = f"{len(vpc)} code" + (f", {len(vp) - len(vpc)} other" if len(vp) > len(vpc) else "") if vp else "clean"
        gate = ST.get(n, {}).get("gate") or ("pending: retarget to live" if f["base"] != LIVE_BRANCH else "none")
        title = f["title"].replace("|", "/")[:60]
        out(f"| {i} | #{n} | {title} | {stacked} | {gate} | {'yes' if f['draft'] else ''} | {mig} | {tables} | {lc or ''} | {cp or '-'} | {port} |")
    out()
    out("REGENERATE", " ".join(f"#{n}" for n in regen))
    out("MERGE LIVE IN FIRST (carry a migration live already has):", "; ".join(f"#{n} {', '.join(fs)}" for n, fs in stale_live.items()) or "none")
    out("DUPLICATE MIGRATIONS (same SQL in two pull requests not stacked, keep one):", "; ".join(f"#{a} and #{b} ({f})" for a, b, f in duplicates) or "none")
    if PORT in F and F[PORT]["migrations"]:
        out(f"PORT #{PORT} is not numbered here: it regenerates its migrations once, on top of the last one merged before it")
    hot = collections.Counter(f for files in P.values() for f in files if kind(f) == "code")
    out("MOST CONFLICTING FILES", hot.most_common(15))
    out("PORT FIRST would conflict with", sum(1 for n in VP if VP[n]), "pull requests,", sum(1 for n in VP if any(kind(x) == "code" for x in VP[n])), "of them in code;", sum(1 for n in F if F[n]["migrations"] and n != PORT), "other pull requests add a migration")
    return lines


def main():
    folder = sys.argv[1]
    d = json.load(open(f"{folder}/facts.json"))
    status = json.load(open(f"{folder}/status.json"))
    journal = subprocess.run(["git", "show", f"{d['live']}:server/src/db/migrations/meta/_journal.json"], capture_output=True, text=True, check=True).stdout
    print("\n".join(plan(d, status, len(json.loads(journal)["entries"]))))


if __name__ == "__main__":
    main()
