#!/usr/bin/env python3
"""The merge order of the open pull requests, from what merge-order-facts.py wrote.

Usage: scripts/fork/merge-order-plan.py <out folder>   (prints a markdown table and the summary lines)
Order: a pull request after the ones it is stacked on; among those free to merge, gate-green, conflict-free with the
live branch and not a draft first, then those without a migration of their own before those with one (so migrations
are regenerated once, late, in a known order), then the fewest code conflicts with other open pull requests. Pull
requests stacked on the port wait for it and are listed apart. Migration numbers are given in that order from the
live branch's next number; a "(regenerate)" one must be regenerated with drizzle-kit on top of what merged before it,
never renumbered by hand, and a kept number whose journal `when` is not later than the one merged before it gets a
new `when` (the changing-the-database skill).
"""
import collections
import json
import sys


def kind(f):
    if f.startswith("server/src/db/migrations/"):
        return "mig"
    if "route-inventory" in f or f.endswith("ui-registry.json") or f.startswith("client/src/locales/") or f.endswith("pnpm-lock.yaml"):
        return "gen"
    return "code"


def suffix(file):
    return file.removesuffix(".sql").split("_", 1)[-1]


def prs(ns):
    return " ".join(f"#{n}" for n in sorted(ns, key=int))


def ancestors_of(parents, n):
    seen, todo = set(), list(parents[n])
    while todo:
        p = todo.pop()
        if p not in seen:
            seen.add(p)
            todo.extend(parents.get(p, ()))
    return seen


def split_migrations(F, anc):
    """Own migrations of each pull request, and the ones that are not its own to number."""
    own, inherited_stale, on_live, live_named = {}, [], [], []
    for n, f in F.items():
        inherited = [(p, x) for p in anc[n] for x in F[p]["migrations"]]
        own[n] = []
        for m in f["migrations"]:
            if any(m["file"] == x["file"] or m["blob"] == x["blob"] for _, x in inherited):
                continue
            stale = next((p for p, x in inherited if suffix(x["file"]) == suffix(m["file"])), None)
            if stale:
                inherited_stale.append((n, m["file"], stale))
            elif m.get("on_live"):
                on_live.append((n, m["file"], m["on_live"]))
            elif m.get("name_on_live_differs") or m.get("live_same_tag"):
                live_named.append((n, m["file"], m.get("live_same_tag") or m["file"]))
            else:
                own[n].append(m)
    return own, inherited_stale, on_live, live_named


def plan(d, status):
    lines = []
    out = lambda *a: lines.append(" ".join(str(x) for x in a))
    F = d["facts"]
    P = d["pairs"]
    VP = d.get("vs_port", {})
    PORT = d["port"]
    LIVE_BRANCH = d["live_branch"]
    ST = {str(x["n"]): x for x in status}
    twins = sorted({tuple(sorted([n, *f["same_head"]], key=int)) for n, f in F.items() if f.get("same_head")})
    if twins:
        raise SystemExit("open pull requests on the same commit, close or move one of each: " + "; ".join(" = ".join(f"#{n}" for n in t) for t in twins))
    parents = {n: set(f["parents"]) for n, f in F.items()}
    anc = {n: ancestors_of(parents, n) for n in F}
    cycle = sorted((n for n in F if n in anc[n]), key=int)
    if cycle:
        raise SystemExit("stack cycle, no order possible among: " + ", ".join(f"#{n} (on {prs(parents[n])})" for n in cycle))
    direct = {n: {p for p in ps if not any(p in anc[q] for q in ps if q != p)} for n, ps in parents.items()}
    after_port = {n for n in F if PORT in anc[n]}
    sharing = collections.defaultdict(set)
    for a, b in d.get("shares", []):
        sharing[a].add(b)
        sharing[b].add(a)

    code_partners = collections.defaultdict(set)
    other_partners = collections.defaultdict(set)
    for k, files in P.items():
        a, b = k.split("-")
        partners = code_partners if any(kind(f) == "code" for f in files) else other_partners
        partners[a].add(b)
        partners[b].add(a)

    own, stale_copies, on_live, live_named = split_migrations(F, anc)

    def ready(n):
        f = F[n]
        return (ST.get(n, {}).get("gate") == "SUCCESS" and not f["draft"] and not f["live_conflicts"] and f["base"] == LIVE_BRANCH
                and not f["unrelated"] and not f["migration_changes"] and not sharing[n] and not f.get("after_stack"))

    order = []
    done = set()
    remaining = set(F) - {PORT} - after_port
    while remaining:
        avail = [n for n in remaining if direct[n] <= done]
        avail.sort(key=lambda n: (not ready(n), bool(own[n]), len(code_partners[n]), int(n)))
        n = avail[0]
        order.append(n)
        done.add(n)
        remaining.discard(n)

    # Numbers in that order. One migration is the same in two pull requests when its content matches: it gets one
    # number, and two pull requests not stacked on each other that carry it are duplicates, one of which must go.
    next_no = d["live_migrations"]
    newest_when = d["live_max_when"]
    assign, claimed, duplicates, set_when, unlisted = {}, {}, [], [], []
    for n in order:
        if sharing[n]:
            assign[n] = None
            continue
        news = []
        for m in own[n]:
            file = m["file"]
            if m["blob"] in claimed:
                first, number = claimed[m["blob"]]
                news.append((file, number))
                if first not in anc[n] and n not in anc[first]:
                    duplicates.append((first, n, file))
                continue
            number = f"{next_no:04d}"
            claimed[m["blob"]] = (n, number)
            news.append((file, number))
            next_no += 1
            if not file.startswith(number):
                newest_when = float("inf")
            elif not m["in_journal"]:
                unlisted.append((n, file))
            elif m["when"] <= newest_when:
                set_when.append((n, file))
                newest_when = float("inf")
            else:
                newest_when = m["when"]
        assign[n] = news

    out(f"| Order | PR | Title | Base / stacked on | Gate | Draft | Migrations (now -> at merge) | Tables | Conflicts with live | Code conflicts with open PRs | Other conflicts with open PRs | Conflicts with port #{PORT} |")
    out("|---|---|---|---|---|---|---|---|---|---|---|---|")
    regen = []
    flagged = {(n, file) for n, file in set_when + unlisted}

    def partners(ps):
        return ", ".join(f"#{p}" for p in sorted(ps, key=int)[:8]) + (f" +{len(ps) - 8}" if len(ps) > 8 else "") or "-"

    for i, n in enumerate(order, 1):
        f = F[n]
        stacked = ", ".join(f"#{p}" for p in sorted(direct[n], key=int)) or "live"
        if assign[n] is None:
            mig = "shares commits: rebase first, not numbered"
        else:
            mig = "; ".join(f"{file} -> {num}" + ("" if file.startswith(num) else " (regenerate)") + (" (set when)" if (n, file) in flagged else "")
                            for file, num in assign[n]) or "-"
            if any(not file.startswith(num) for file, num in assign[n]):
                regen.append(n)
        tables = ", ".join(sorted({t for m in own[n] for t in m["tables"]})) or "-"
        live = "unrelated history" if f["unrelated"] else str(len(f["live_conflicts"]) or "")
        if f.get("parents"):
            after = f.get("after_stack")
            live += f" (after its parents: {'unmeasured' if after is None else len(after)})"
        vp = VP.get(n, [])
        if vp is None:
            port = "unmeasured"
        else:
            vpc = [x for x in vp if kind(x) == "code"]
            port = f"{len(vpc)} code" + (f", {len(vp) - len(vpc)} other" if len(vp) > len(vpc) else "") if vp else "clean"
        gate = ST.get(n, {}).get("gate") or ("pending: retarget to live" if f["base"] != LIVE_BRANCH else "none")
        title = f["title"].replace("|", "/")[:60]
        out(f"| {i} | #{n} | {title} | {stacked} | {gate} | {'yes' if f['draft'] else ''} | {mig} | {tables} | {live} | {partners(code_partners[n])} | {partners(other_partners[n])} | {port} |")
    out()
    out("REGENERATE", prs(regen))
    out("SET WHEN (number kept, journal when not later than the migration merged before it: it would be skipped on live; also stay later than the live database's newest applied when):",
        "; ".join(f"#{n} {file}" for n, file in set_when) or "none")
    out("NOT IN JOURNAL (an added migration file without its journal entry):", "; ".join(f"#{n} {file}" for n, file in unlisted) or "none")
    out("MERGE LIVE IN FIRST (carry a migration live already has):", "; ".join(f"#{n} {file} (live: {name})" for n, file, name in on_live) or "none")
    out("LIVE HAS A MIGRATION OF THE SAME NAME (another number or other SQL: check by hand, not numbered):",
        "; ".join(f"#{n} {file} (live: {name})" for n, file, name in live_named) or "none")
    out("STALE COPY OF A PARENT'S MIGRATION (rebase onto the parent, not numbered):",
        "; ".join(f"#{n} {file} (#{p})" for n, file, p in stale_copies) or "none")
    out("CHANGES A MIGRATION LIVE HAS (renamed, edited or deleted: never do that):",
        "; ".join(f"#{n} " + ", ".join(f"{c['status']} {c['file'].rsplit('/', 1)[-1]}" + (f" -> {c['to'].rsplit('/', 1)[-1]}" if c.get("to") else "") for c in F[n]["migration_changes"])
                  for n in sorted(F, key=int) if F[n]["migration_changes"]) or "none")
    out("SHARE COMMITS NOT ON LIVE (merging one lands the other's commits: rebase onto the parent or onto live):",
        "; ".join(f"#{a} and #{b}" for a, b in d.get("shares", [])) or "none")
    out("STACKED, CONFLICT ONCE THEIR PARENTS MERGE:",
        "; ".join(f"#{n} ({'unmeasured' if F[n]['after_stack'] is None else len(F[n]['after_stack'])})" for n in sorted(F, key=int)
                  if F[n].get("parents") and F[n].get("after_stack") != []) or "none")
    out("UNRELATED HISTORY (cannot be merged as it is):", prs(n for n in F if F[n]["unrelated"]) or "none")
    out(f"AFTER THE PORT #{PORT} (stacked on it, not ordered or numbered here):", prs(after_port) or "none")
    out("DUPLICATE MIGRATIONS (same SQL in two pull requests not stacked, keep one):", "; ".join(f"#{a} and #{b} ({f})" for a, b, f in duplicates) or "none")
    out("UNMEASURED PAIRS (one side cannot be merged into live even taking its own side, measure again once it is fixed):",
        "; ".join(f"#{a} and #{b}" for a, b in d.get("unmeasured_pairs", [])) or "none")
    if PORT in F and F[PORT]["migrations"]:
        out(f"PORT #{PORT} is not numbered here: it regenerates its migrations once, on top of the last one merged before it")
    hot = collections.Counter(f for files in P.values() for f in files if kind(f) == "code")
    out("MOST CONFLICTING FILES", hot.most_common(15))
    measured = [n for n in VP if VP[n] is not None]
    out("PORT FIRST would conflict with", sum(1 for n in measured if VP[n]), "pull requests,", sum(1 for n in measured if any(kind(x) == "code" for x in VP[n])),
        "of them in code;", sum(1 for n in VP if VP[n] is None), "unmeasured;", sum(1 for n in F if own[n] and n != PORT), "other pull requests add a migration of their own")
    return lines


def main():
    folder = sys.argv[1]
    d = json.load(open(f"{folder}/facts.json"))
    status = json.load(open(f"{folder}/status.json"))
    print("\n".join(plan(d, status)))


if __name__ == "__main__":
    main()
