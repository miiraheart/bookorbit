---
name: shipping-a-change
description: Use when a change is ready to leave your machine - opening a pull request, getting it reviewed, merging it into the live branch, building the image and putting it live on the server. Also use to answer "what is live, what is merged, what is only on a branch".
---

# From a finished change to live

The live branch is `audibox/3.12.0`. Nothing reaches it except through a pull request, and nothing goes live except a commit the gate passed.

## 1. Pull request

- One branch per change, cut from the live branch, kept short. A change is one finished slice: small enough to review, complete from the screen to the job.
- `bash scripts/fork/gate.sh` passes locally or on the server before the pull request is opened.
- Scan what will be pushed for private strings (the server's host names, home paths, keys). The fork is public.
- Open the pull request into `audibox/3.12.0`. Its description says what changed, how it was verified (the `verifying-changes` report) and carries the screenshots.
- The "Fork gate" check and the review bot run on it. Read every finding. Fix it, or answer it with the reason it does not apply. Never dismiss one unread.

## 2. Merge

- Merge only with the gate green and the findings handled.
- After a merge, every other open branch is rebased onto the live branch before more work goes into it. Branches do not sit unmerged for days.
- Many open pull requests at once: merge them in the order `scripts/fork/merge-order-facts.py <folder>` then `scripts/fork/merge-order-plan.py <folder>` give (stacks first, migrations late and regenerated in that order, conflicts named). Run both again before each wave of merges.

## 3. Build and deploy, on the server

The commands live in `scripts/fork/host` and are installed on the server's path. Mira's server budget (2026-12-24, "please do not overload my audibox server"): `bookorbit-gate`, `bookorbit-typecheck`, `bookorbit-e2e` and `bookorbit-build` all take one of two shared heavy slots (`heavy.sh`, next to the forks folder), so at most two run at once, under nice, with their containers capped (`FORK_CPUS`, `FORK_MEMORY`, no swap beyond it); a third waits and says so. The image build's steps run inside the Docker daemon's BuildKit, which takes no container caps: a build is held to its slot and nice only. Copies of live go through `bookorbit-copy`. Never start heavy containers around these commands. `bash scripts/fork/test-heavy-slots.sh` checks the slots, the caps and the copy limit.

- `bookorbit-gate <worktree | commit>`: runs the gate on that commit in a container that sees only a copy of the commit and its own step logs, and writes the verdict to the gate logs. For the database cases it starts a throwaway Postgres on a network of its own and removes both at the end; the list of known database failures is read from the live branch too. It runs `gate.sh` and reads `scripts/fork/known-upstream-failures.txt` from the live branch on GitHub, never from the judged commit, so a change to either counts once it is merged (and, when it needs a new `bookorbit-gate`, once that copy is installed). Each listed test has a mode: `skip` (this runner does not run it) or `rerun` (this runner lets it fail only when it passes one of three reruns). Only this runner may skip or waive, only while the file is the one of the upstream tag, and every run prints what it skipped (`[SKIPPED]`, with the reason) or waived (`[LISTED]`). The pull request runner runs every listed test and waives nothing.
- `bookorbit-e2e <commit> <spec...>`: runs those database cases of a commit on a fresh throwaway Postgres in the shared e2e worktree, one run at a time, with a data folder of its own; a spec file that passes no test fails the run. For trying a change, not a verdict.
- `bookorbit-build <worktree | commit> <tag>`: builds the image from the commit as git stores it, only for a commit with a gate pass, and labels the image with that commit. A gate pass, for the build and for `bookorbit-deploy`, is a `bookorbit-gate` pass on the server, or a green GitHub Fork gate run started on the branch (`gh workflow run "Fork gate" --ref <branch>`) on that exact commit, as long as the commit's gate files (`gate.sh`, the listed upstream and database failures, the gate workflow) are the live branch's own (`gate-passed.sh`, installed next to `heavy.sh`). A pull request run does not count: it tests the merge, not the commit. A squash merge makes a new commit: dispatch the gate on `audibox/3.12.0` before building it.
- `bookorbit-deploy <tag> --check`: every refusal check, changing nothing. The commit must be merged into the live branch on GitHub, the running server must use the database in `bookorbit-db`, and no book request or read-aloud job may be running or due. Without `--check` it dumps the database, keeps the previous image as a rollback tag, records the deploy in progress, switches, waits for health on that exact image, watches it until its first five minutes are over, and switches back by itself if the app is unhealthy, logs errors in those five minutes or uses another database. It does not start within ten minutes of the nightly updater.
- `bookorbit-deploy --resume`: after an interrupted deploy (the others refuse while one is recorded): carries on a rollback that was already decided; otherwise records the deploy if the new image runs healthy on the right database, with no errors in its first five minutes, and switches back to the image that was live before it if not.
- `bookorbit-typecheck <commit> [server|client|both]`: before every push, the gate's type checks (shared types, server `tsc`, client `vue-tsc --build`, which covers the spec files) on a commit pushed to the server, in a container, two runs at once (a caller takes the first free worktree slot and waits while both are busy). It catches a type error in minutes instead of a gate round; it is not a verdict.
- `bookorbit-copy start <owner> <image> [source-app]`, `stop <owner>`, `list`: a copy of live (a fresh dump into `<owner>-db`, the app as `<owner>-app` with a dead read-aloud worker address) for a check or screenshots. At most two copies on the server and one per owner, the app capped at 2 CPUs and 3 GB; stop it as soon as the check is done (removal stays in Mira's cleanup).
- `bookorbit-status`: what is live, and for each branch its tip, its gate verdict and whether it is on GitHub. Generated from git, the gate logs and the running container. It also says when a deploy was interrupted.

The order is: merge the pull request on GitHub, fetch on the server, copy any changed file of `scripts/fork/host` from the merged commit over the installed command (merging and fetching do not update them: a change to `bookorbit-gate`, such as the skip mode of the list, only takes effect once its copy is replaced), `bookorbit-gate` on the merged commit, `bookorbit-build`, then `bookorbit-deploy`. Before a deploy: verify on a copy with real data. After: check the app.

## 4. Report

Paste the `bookorbit-status` table as it is. Add what was verified on the copy and what was not verified. State plainly: live, merged but not live, branch only.
