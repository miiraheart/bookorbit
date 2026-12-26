---
name: verifying-changes
description: Use before reporting any change in this repository as done, and before opening a pull request. It says which checks to run, how to prove the change works in the running app, and what the report must contain. A change is not done because it compiles or because its unit tests pass.
---

# Verifying a change

## 1. The checks, smallest first

While working, run the smallest check that covers what you touched:

- Server: `pnpm --filter server exec eslint <files>`, `pnpm --filter server exec vitest run <test or folder>`, `pnpm --filter server type-check`.
- Client: `node client/scripts/validate-locales.mjs`, `node client/scripts/validate-styles.mjs`, `pnpm --filter client exec vitest run <spec or folder>`, `pnpm --filter client type-check`.

Before a pull request, the gate, from the repository root: `bash scripts/fork/gate.sh`. It runs seventeen checks and ends with `GATE PASS` or `GATE FAIL`. One of them runs every database case (`server/test/**/*.e2e-spec.ts`) against a throwaway Postgres (pgvector pg18) named by `FORK_GATE_DB_URL`, its database name ending in `_e2e`; without one that check fails. It resets and migrates that database once with the commit's own `e2e:db:prepare`, keeps it as the template `tpl_<name>` on the same server, and gives each file a fresh copy of it. Locally: `docker compose -f docker-compose.dev.yml up -d`, then `FORK_GATE_DB_URL=postgres://bookorbit:bookorbit@localhost:5432/bookorbit_e2e bash scripts/fork/gate.sh`. A database case that cannot run or fails for a known reason is listed in `scripts/fork/known-database-failures.txt` with its bead and reason, and printed every run; every other failure fails the gate. The same script runs on every pull request, where its checks and its database cases run as two jobs side by side (`FORK_GATE_PART=checks` and `database`) and the `Fork gate` check passes only when both did, and again on the server before an image is built, where it runs both in turn. A database case file that runs no test, an entry for a file that is gone and an entry for a test that no longer exists also fail the gate. A test listed in `scripts/fork/known-upstream-failures.txt` is treated differently only on the server runner and only while it is unchanged from upstream: in mode `skip` it is not run there, in mode `rerun` it may fail when it passes a rerun. Locally and on the pull request it runs and fails the gate like any other.

Some checks are ratchets (`scripts/fork/ratchet.mjs`): the findings that existed when the check came in are written down in `scripts/fork/baselines/<tool>.txt`, and only a new one fails. Fix it rather than adding it to the baseline: the gate refuses a baseline that gained a line the live branch does not have, unless a commit of the change carries a line `Ratchet: <reason>` (10 characters or more, and not the message's last paragraph, where git reads it as a trailer). The gate log prints each line let in that way as `[RATCHET]` with the reason, and the step's summary counts them. A finding you fixed fails too until you remove its line. `knip` (unwired files, exports and dependencies) and `dependency-cruiser` (no import of another feature's `api/` or `views/`, or another server module's repository, controller or `testing/`; rules in `.dependency-cruiser.cjs`) and `jscpd` (copied blocks of 70 tokens and 8 lines or more outside tests, wording and migrations; settings in `.jscpd.json`) are ratchets. A copied block keeps failing until the copy is a shared part.

A check that was not run is reported as not run. A cached or earlier pass does not count for a later commit.

## 2. The running app

- Run the change against a copy of the live data, never against live. Exercise the whole path a person takes: the screen, the request, the stored result, the job on the Jobs page.
- For a fix, reproduce the failure first, then show it gone.
- For screen work, screenshots before and after at phone width (390) and desktop width (1440), of every page touched and of the pages that share a part you changed.
- For background work, the row on the Jobs page in each state it passes through.

## 3. Nothing half wired

- Everything added has a caller in the same change. Search for it. Code with no caller is deleted.
- Every client call has its server route, and the response has the shape the client reads.
- Every string a person reads exists in English and French.

## 4. The report

End with evidence, in this shape:

- What changed, in one or two lines.
- Each check: the command and its summary line.
- Where it was run in the app, and what was seen. Screenshot paths.
- What was not verified, and why.
- Decisions left for the owner, each with a recommendation.

Never write "done", "works" or "verified" for something this section does not cover with evidence.

## Never

- Edit, skip or weaken a test, a lint rule, a list in an architecture test, `client/ui-registry.json` or the gate to get a pass.
- Report a helper's claim without checking it yourself.
