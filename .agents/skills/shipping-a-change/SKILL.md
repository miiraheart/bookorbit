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
- Commit messages: `type: description` (feat, fix, docs, style, refactor, test, chore), at most 50 characters, no trailers, no em or en dash, no assistant, model or vendor name. The gate checks every commit a change adds (`scripts/fork/check-commits.mjs`); a merge commit may keep the subject git gives it, every other rule holds for it too, and the server gate also checks the messages the merge into live wrote; a breaking one is reworded before the pull request merges.
- A change to how changes are judged (the gate and its host commands, the workflow and its setup action, the checkers and their settings, the client scripts the gate runs for wording and styles with their specs, `ui-registry.spec.ts`, the job check itself, a line added to a known-failures list, including its `# upstream:` line, a ratchet baseline or the job check lists) is a pull request of its own: nothing else in it but the rules and skills that describe it and the dependency manifests a new checker needs, and one of its commits carries a line `Guard: <why this is right>`. The gate refuses it otherwise (`scripts/fork/check-guard-changes.mjs`). A gate file that a port takes unchanged from an upstream release listed in `scripts/fork/upstream-releases.txt` on the live branch, and that the fork had not changed, does not count and is printed by name; add the release there in a pull request of its own before its port, and land the port as a merge commit, never squashed or rebased, or the release cannot be recognised. A merge already on live that breaks a rule is listed with its reason in `scripts/fork/accepted-merges.txt`, or every later server gate fails on it. Removing such a line, because the finding is fixed, travels with the fix, and so does rewording its reason. The one exception: a new entry in a ratchet baseline (a line `scripts/fork/baselines/*.txt` did not hold, a key a `client/scripts/*-baseline.json` did not have) may travel with the code change that causes it when one of its commits carries a line `Ratchet: <why>` (10 characters or more); the guard check prints each one under "ratchet additions", and the pull request description lists each on a line of its own, as printed (the pull request runner fails otherwise; edit the description before the push, since a re-run reads the old one). A count raised in a baseline, a known-failures entry and a job list entry stay guard changes. `scripts/fork/test-guard-checks.sh` holds the cases both checkers must get right.
- Many open pull requests at once: merge them in the order `scripts/fork/merge-order-facts.py <folder>` then `scripts/fork/merge-order-plan.py <folder>` give (stacks first, migrations late and regenerated in that order, conflicts named). Run both again before each wave of merges.

## 3. Build and deploy, on the server

The commands live in `scripts/fork/host` and are installed on the server's path:

- `bookorbit-gate <worktree | commit>`: runs the gate on that commit in a container that sees only a copy of the commit and its own step logs, and writes the verdict to the gate logs. For the database cases it starts a throwaway Postgres on a network of its own and removes both at the end; the list of known database failures is read from the live branch too. It runs `gate.sh` and reads `scripts/fork/known-upstream-failures.txt` from the live branch on GitHub, never from the judged commit, so a change to either counts once it is merged (and, when it needs a new `bookorbit-gate`, once that copy is installed). Each listed test has a mode: `skip` (this runner does not run it) or `rerun` (this runner lets it fail only when it passes one of three reruns). Only this runner may skip or waive, only while the file is the one of the upstream tag, and every run prints what it skipped (`[SKIPPED]`, with the reason) or waived (`[LISTED]`). The pull request runner runs every listed test and waives nothing.
- `bookorbit-build <worktree | commit> <tag>`: builds the image from the commit as git stores it, only for a commit with a gate pass, and labels the image with that commit.
- `bookorbit-deploy <tag> --check`: every refusal check, changing nothing. The commit must be merged into the live branch on GitHub, the running server must use the database in `bookorbit-db`, and no book request or read-aloud job may be running or due. Without `--check` it dumps the database, keeps the previous image as a rollback tag, records the deploy in progress, switches, waits for health on that exact image, watches it until its first five minutes are over, and switches back by itself if the app is unhealthy, logs errors in those five minutes or uses another database. It does not start within ten minutes of the nightly updater.
- `bookorbit-deploy --resume`: after an interrupted deploy (the others refuse while one is recorded): carries on a rollback that was already decided; otherwise records the deploy if the new image runs healthy on the right database, with no errors in its first five minutes, and switches back to the image that was live before it if not.
- `bookorbit-status`: what is live, and for each branch its tip, its gate verdict and whether it is on GitHub. Generated from git, the gate logs and the running container. It also says when a deploy was interrupted.

The order is: merge the pull request on GitHub, fetch on the server, copy any changed file of `scripts/fork/host` from the merged commit over the installed command (merging and fetching do not update them: a change to `bookorbit-gate`, such as the skip mode of the list, only takes effect once its copy is replaced), `bookorbit-gate` on the merged commit, `bookorbit-build`, then `bookorbit-deploy`. Before a deploy: verify on a copy with real data. After: check the app.

## 4. Report

Paste the `bookorbit-status` table as it is. Add what was verified on the copy and what was not verified. State plainly: live, merged but not live, branch only.
