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

## 3. Build and deploy, on the server

The commands live in `scripts/fork/host` and are installed on the server's path:

- `bookorbit-gate <worktree>`: runs the gate on that worktree's commit, writes the verdict to the gate logs.
- `bookorbit-build <worktree> <tag>`: builds the image, only for a commit with a gate pass, and labels the image with that commit.
- `bookorbit-deploy <tag> --check`: every refusal check, changing nothing. Without `--check` it dumps the database, keeps the previous image as a rollback tag, switches, waits for health, and switches back by itself if the app is unhealthy.
- `bookorbit-status`: what is live, and for each branch its tip, its gate verdict and whether it is on GitHub. Generated from git, the gate logs and the running container.

Before a deploy: verify on a copy with real data. After: check the app, then push the live branch to the public fork.

## 4. Report

Paste the `bookorbit-status` table as it is. Add what was verified on the copy and what was not verified. State plainly: live, merged but not live, branch only.
