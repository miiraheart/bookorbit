#!/usr/bin/env python3
"""Checks merge-order-facts.py on throwaway git repositories and merge-order-plan.py on hand-built facts.

Usage: python3 -B scripts/fork/test-merge-order.py
"""
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
failures = 0


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), os.path.join(HERE, f"{name}.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


facts_mod = load("merge-order-facts")
plan_mod = load("merge-order-plan")


def check(name, got, want):
    global failures
    if got == want:
        print(f"ok   {name}")
    else:
        print(f"FAIL {name}: expected [{want}], got [{got}]")
        failures += 1


def sh(*args):
    return subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t", *args], capture_output=True, text=True, check=True).stdout.strip()


MIG = "server/src/db/migrations"


def write(path, text):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(path, "w") as f:
        f.write(text)


def journal(*entries):
    write(f"{MIG}/meta/_journal.json", json.dumps({"entries": [{"idx": i, "tag": t, "when": w} for i, (t, w) in enumerate(entries)]}))


def commit(message):
    sh("add", "-A")
    sh("commit", "-q", "-m", message)
    return sh("rev-parse", "HEAD")


def pr(n, branch, base="live", cross=False):
    sh("update-ref", f"refs/remotes/pr/{n}", sh("rev-parse", branch))
    return {"number": n, "title": f"pr {n}", "headRefName": branch, "headRefOid": sh("rev-parse", branch), "isDraft": False,
            "baseRefName": base, "isCrossRepository": cross}


def facts_checks():
    sh("init", "-q", "-b", "live")
    write("f.txt", "1\n2\n3\n4\n5\n")
    write("a b.ts", "x\n")
    write("é.ts", "x\n")
    write(f"{MIG}/0000_init.sql", 'CREATE TABLE "books" ("id" int);\n')
    journal(("0000_init", 100))
    commit("base")
    sh("branch", "old-base")
    write("f.txt", "1L\n2\n3\n4\n5\n")
    write(f"{MIG}/0001_fork_live.sql", 'CREATE TABLE "shelves" ("id" int);\n')
    journal(("0000_init", 100), ("0001_fork_live", 200))
    commit("live moves")
    sh("update-ref", "refs/remotes/origin/live", "live")
    prs = []

    sh("switch", "-q", "-c", "stale", "old-base")
    write("f.txt", "1A\n2\n3A\n4\n5\n")
    write("a b.ts", "stale\n")
    write("é.ts", "stale\n")
    commit("stale change")
    prs.append(pr(1, "stale"))
    sh("switch", "-q", "-c", "current", "live")
    write("f.txt", "1L\n2\n3\n4\n5B\n")
    write("a b.ts", "current\n")
    commit("current change")
    prs.append(pr(2, "current"))
    sh("switch", "-q", "-c", "clash", "live")
    write("f.txt", "1L\n2\n3C\n4\n5\n")
    commit("clash change")
    prs.append(pr(3, "clash"))

    sh("switch", "-q", "-c", "renumber", "live")
    sh("mv", f"{MIG}/0001_fork_live.sql", f"{MIG}/0002_fork_live.sql")
    write(f"{MIG}/0000_init.sql", 'CREATE TABLE "books" ("id" bigint);\n')
    commit("renumber and edit")
    prs.append(pr(4, "renumber"))

    sh("switch", "-q", "-c", "copy", "old-base")
    write(f"{MIG}/0001_fork_same.sql", 'CREATE TABLE "shelves" ("id" int);\n')
    journal(("0000_init", 100), ("0001_fork_same", 150))
    commit("same migration under another name")
    prs.append(pr(5, "copy"))

    sh("switch", "-q", "-c", "new-migration", "live")
    write(f"{MIG}/0002_fork_new.sql", 'ALTER TABLE "books" ADD COLUMN "x" int;\n')
    write(f"{MIG}/0003_fork_unlisted.sql", 'ALTER TABLE "books" ADD COLUMN "y" int;\n')
    journal(("0000_init", 100), ("0001_fork_live", 200), ("0002_fork_new", 300))
    commit("new migrations")
    prs.append(pr(6, "new-migration"))

    sh("switch", "-q", "--orphan", "unrelated")
    write("f.txt", "other\n")
    commit("unrelated")
    prs.append(pr(7, "unrelated", cross=True))

    sh("switch", "-q", "-c", "parent", "live")
    write("p.txt", "p1\n")
    commit("p1")
    sh("switch", "-q", "-c", "child-of-old-parent", "parent")
    write("c.txt", "c1\n")
    commit("c1")
    sh("switch", "-q", "parent")
    write("p.txt", "p1\np2\n")
    commit("p2")
    prs.append(pr(8, "parent"))
    prs.append(pr(9, "child-of-old-parent"))
    for n, name in ((10, "sibling-a"), (11, "sibling-b")):
        sh("switch", "-q", "-c", name, "parent")
        write(f"{name}.txt", "s\n")
        commit(name)
        prs.append(pr(n, name, base="parent"))

    sh("switch", "-q", "-c", "port-clash", "live")
    write("f.txt", "1L\n2\n3\n4\n5X\n")
    commit("port clash")
    prs.append(pr(12, "port-clash"))

    d = facts_mod.collect(prs, "refs/remotes/origin/live", "live", "2")
    F = d["facts"]
    check("live branch carried into the facts", d["live_branch"], "live")
    check("live journal read in the facts", (d["live_migrations"], d["live_max_when"]), (2, 200))
    check("pair: a pull request behind live is not charged with live's change, a path with a space stays whole",
          d["pairs"].get("1-2"), ["a b.ts"])
    check("pair: a real conflict between two pull requests is still found", d["pairs"].get("1-3"), ["f.txt"])
    check("port: a pull request behind live is not charged with live's change", d["vs_port"].get("1"), ["a b.ts"])
    check("port: a real conflict with the port is still found", d["vs_port"].get("12"), ["f.txt"])
    check("file names with a space or an accent stay whole", sorted(F["1"]["files"]), sorted(["a b.ts", "f.txt", "é.ts"]))
    check("renamed and edited migrations of live are reported",
          sorted((c["status"], c["file"], c.get("to")) for c in F["4"]["migration_changes"]),
          [("M", f"{MIG}/0000_init.sql", None), ("R", f"{MIG}/0001_fork_live.sql", f"{MIG}/0002_fork_live.sql")])
    m5 = F["5"]["migrations"][0]
    check("a migration live has under another name is known by content", m5["on_live"], "0001_fork_live.sql")
    m6 = {m["file"]: m for m in F["6"]["migrations"]}
    check("journal when of a new migration", m6["0002_fork_new.sql"]["when"], 300)
    check("a migration without a journal entry", m6["0003_fork_unlisted.sql"]["in_journal"], False)
    check("unrelated history is a fact, not a crash", F["7"]["unrelated"], True)
    check("a child of an older parent shares commits with it", ["8", "9"] in d["shares"], True)
    check("siblings on the same parent do not share commits between them", ["10", "11"] in d["shares"], False)
    check("siblings are stacked on their parent", (F["10"]["parents"], F["11"]["parents"]), (["8"], ["8"]))
    check("a stacked pull request is measured after its parent", F["10"]["after_stack"], [])


def fact(n, **kw):
    f = {"title": f"pr {n}", "branch": f"b{n}", "fork_head": False, "head": f"h{n}", "base": "live", "draft": False,
         "files": [], "migrations": [], "migration_changes": [], "live_conflicts": [], "unrelated": False, "ahead": 1,
         "behind": 0, "same_head": [], "contains": [], "parents": []}
    f.update(kw)
    if f["parents"]:
        f.setdefault("after_stack", [])
    return n, f


def mig(file, blob, when, **kw):
    m = {"file": file, "blob": blob, "tables": ["t"], "when": when, "in_journal": when is not None, "on_live": None,
         "name_on_live_differs": False, "live_same_tag": None}
    m.update(kw)
    return m


def run_plan(facts, gates=None, live_branch="live", pairs=None, port="99", shares=None):
    d = {"live_branch": live_branch, "live": "x", "live_migrations": 3, "live_max_when": 100, "port": port,
         "facts": dict(facts), "pairs": pairs or {}, "unmeasured_pairs": [], "vs_port": {}, "shares": shares or []}
    status = [{"n": int(n), "gate": (gates or {}).get(n, "SUCCESS")} for n in d["facts"]]
    try:
        return "\n".join(plan_mod.plan(d, status))
    except SystemExit as e:
        return f"EXIT {e.code}"


def row(out, n):
    return next((line for line in out.split("\n") if f"| #{n} |" in line), "")


def plan_checks():
    out = run_plan([fact("1", migrations=[mig("0002_fork_a.sql", "a", 150)]),
                    fact("2", migrations=[mig("0004_fork_b.sql", "b", 200)]),
                    fact("3", migrations=[mig("0005_fork_c.sql", "c", 300)])])
    check("a regenerated migration moves the when of every later one", "#2 0004_fork_b.sql" in out.split("SET WHEN")[1].split("\n")[0], True)
    out = run_plan([fact("1", migrations=[mig("0003_fork_a.sql", "a", 50)])])
    check("a kept number with a when below live's is flagged", "#1 0003_fork_a.sql" in out.split("SET WHEN")[1].split("\n")[0], True)
    out = run_plan([fact("1", migrations=[mig("0003_fork_a.sql", "a", None)])])
    check("a migration missing from the journal is flagged", "#1 0003_fork_a.sql" in out.split("NOT IN JOURNAL")[1].split("\n")[0], True)
    out = run_plan([fact("99", migrations=[mig("0003_fork_port.sql", "p", 150)]), fact("5", parents=["99"], contains=["99"]),
                    fact("6")])
    check("a pull request stacked on the port is not ordered before it", row(out, 5), "")
    check("a pull request stacked on the port is listed after it", "#5" in out.split("AFTER THE PORT")[1].split("\n")[0], True)
    out = run_plan([fact("1", base="other"), fact("2", base="other")], gates={"1": "FAILURE"}, live_branch="other")
    check("the live branch comes from the facts: a green pull request on it goes first", row(out, 2).split("|")[1].strip(), "1")
    out = run_plan([fact("1"), fact("2")], pairs={"1-2": [f"{MIG}/meta/_journal.json"]})
    check("a migration only conflict is printed", row(out, 1).split("|")[11].strip(), "#2")
    out = run_plan([fact("1", migrations=[mig("0003_fork_p.sql", "p", 150)]),
                    fact("2", parents=["1"], contains=["1"], migrations=[mig("0003_fork_p.sql", "p", 150)]),
                    fact("3", migrations=[mig("0004_fork_q.sql", "q", 160)])])
    check("an inherited migration is not the child's", row(out, 2).split("|")[7].strip(), "-")
    check("a child without its own migration goes before a pull request with one",
          [line.split("|")[2].strip() for line in out.split("\n") if line.startswith("| ") and "#" in line.split("|")[2]][:2], ["#1", "#2"])
    out = run_plan([fact("1", parents=["2", "3"]), fact("2", parents=["1", "3"]), fact("3", parents=["1", "2"])])
    check("a cycle among pull requests with several parents stops the plan", out.startswith("EXIT stack cycle"), True)
    out = run_plan([fact("1", migrations=[mig("0190_fork_x.sql", "new", 150)]),
                    fact("2", parents=["1"], base="b1", migrations=[mig("0189_fork_x.sql", "old", 140)])])
    check("a child's stale copy of its parent's migration is named", "#2 0189_fork_x.sql" in out.split("STALE COPY")[1].split("\n")[0], True)
    check("a child's stale copy is not numbered", row(out, 2).split("|")[7].strip(), "-")
    out = run_plan([fact("1"), fact("2", parents=["1"], migrations=[mig("0003_fork_d.sql", "d", 150)]),
                    fact("3", parents=["1"], migrations=[mig("0003_fork_d.sql", "d", 150)])])
    check("two siblings with the same migration are duplicates", "#2 and #3" in out.split("DUPLICATE MIGRATIONS")[1].split("\n")[0], True)
    out = run_plan([fact("1", migrations=[mig("0003_fork_s.sql", "s", 150)]), fact("2")], shares=[["1", "2"]])
    check("pull requests that share commits are named", "#1 and #2" in out.split("SHARE COMMITS")[1].split("\n")[0], True)
    check("a pull request that shares commits is still numbered", row(out, 1).split("|")[7].strip(), "0003_fork_s.sql -> 0003")
    out = run_plan([fact("1", migrations=[mig("0003_fork_j.sql", "j", 150)]), fact("2", migrations=[mig("0003_fork_j.sql", "j", 150)])],
                   shares=[["1", "2"]])
    check("two pull requests sharing commits with the same migration are duplicates", "#1 and #2" in out.split("DUPLICATE MIGRATIONS")[1].split("\n")[0], True)
    out = run_plan([fact("1", migrations=[mig("0003_fork_r.sql", "regenerated", 150)]),
                    fact("2", parents=["1"], base="b1", migrations=[mig("0003_fork_r.sql", "first", 140)])])
    check("a child's copy under the parent's name but older SQL is a stale copy", "#2 0003_fork_r.sql" in out.split("STALE COPY")[1].split("\n")[0], True)
    out = run_plan([fact("1", migrations=[mig("0003_fork_l.sql", "l", 150, on_live="0002_fork_l.sql")])])
    check("a migration live has under another name is not numbered", "#1 0003_fork_l.sql" in out.split("MERGE LIVE IN FIRST")[1].split("\n")[0], True)
    out = run_plan([fact("1", migration_changes=[{"status": "D", "file": f"{MIG}/0001_x.sql"}])])
    check("a pull request changing a live migration is named", "#1" in out.split("CHANGES A MIGRATION LIVE HAS")[1].split("\n")[0], True)


def job(name, run_id, state="COMPLETED", conclusion="SUCCESS", at="2026-12-24T00:10:00Z", workflow="Fork gate"):
    return {"name": name, "status": state, "conclusion": conclusion, "startedAt": at,
            "checkSuite": {"workflowRun": {"databaseId": run_id, "workflow": {"name": workflow}}}}


def gate_checks():
    live_at = "2026-12-24T00:00:00+00:00"
    three = lambda run_id, **kw: [job("Fork gate checks", run_id, **kw), job("Fork gate database cases", run_id, **kw), job("Fork gate", run_id, **kw)]
    g = facts_mod.gate_of
    check("gate: all three jobs green", g(three(1), 0, live_at), "SUCCESS")
    check("gate: no run", g([job("CodeRabbit", 1, workflow="")], 0, live_at), None)
    check("gate: queued jobs are running, not done",
          g([job("Fork gate checks", 1, "QUEUED", ""), job("Fork gate database cases", 1, "QUEUED", "")], 0, live_at), "RUNNING")
    check("gate: the old single job is not the whole gate", g([job("Fork gate", 1)], 0, live_at), "OLD GATE without the database cases, rerun")
    check("gate: parts green, the last job not listed yet", g(three(1)[:2], 0, live_at), "RUNNING")
    check("gate: a new run in flight shows the last finished one", g([*three(1), *three(2, state="QUEUED", conclusion="")], 0, live_at),
          "RUNNING (last finished: SUCCESS)")
    check("gate: parts green but the last job queued", g([*three(1)[:2], job("Fork gate", 1, "QUEUED", "")], 0, live_at), "RUNNING")
    check("gate: the latest run counts, not the first listed", g([*three(1), *three(2, conclusion="FAILURE")], 0, live_at), "FAILURE")
    check("gate: a later green run replaces a failed one", g([*three(2), *three(1, conclusion="FAILURE")], 0, live_at), "SUCCESS")
    check("gate: a rerun job inside the same run replaces its first attempt",
          g([*three(1), job("Fork gate checks", 1, conclusion="FAILURE", at="2026-12-24T00:20:00Z")], 0, live_at), "FAILURE")
    check("gate: green before live moved, while behind", g(three(1, at="2026-12-23T23:00:00Z"), 2, live_at), "SUCCESS before live moved, rerun")
    check("gate: green before live moved, but not behind", g(three(1, at="2026-12-23T23:00:00Z"), 0, live_at), "SUCCESS")


def main():
    scratch = tempfile.mkdtemp()
    cwd = os.getcwd()
    try:
        os.chdir(scratch)
        facts_checks()
    finally:
        os.chdir(cwd)
        shutil.rmtree(scratch, ignore_errors=True)
    plan_checks()
    gate_checks()
    print(f"{failures} failed" if failures else "all passed")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
