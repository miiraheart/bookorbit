---
name: changing-the-database
description: Use when a change needs a new table, column, index or constraint, or touches server/src/db/schema or server/src/db/migrations. It covers generating the migration, the journal timestamp trap that makes a migration silently skip on the live server, and number clashes between branches.
---

# Changing the database

## Steps

1. Edit the schema in `server/src/db/schema` and export it from the schema index.
2. Generate the migration from `server/`: `pnpm db:generate <name>`. Name: `NNNN_fork_<what>`, so fork migrations are told apart from upstream ones. Never write the SQL file or the journal by hand, except for the two fixes below.
3. Read the generated SQL. It must do only what this change needs.
4. Give every new table its cascade rules, and every lookup its index.

## The journal trap

Drizzle applies a migration only when its `when` in `server/src/db/migrations/meta/_journal.json` is later than the newest one already applied on that database. A migration generated on a branch cut before a later one went live has an older `when` and is skipped on the live server, with no error.

The gate checks this: its step "migrations follow the live branch" fails when a live entry of the journal was changed, when a new entry does not take the next number or is not later than the live branch's newest, when an entry has no SQL file or snapshot (or a file has no entry), and on the server runner when a new entry is not later than the newest migration the live database applied. The fix is always to regenerate the migration on top of the live branch with drizzle-kit.

- Before merging, compare the new entry's `when` with the newest entry on the live branch. If it is not later, set it to the current time in milliseconds.
- After a rebase onto the live branch, check again.
- A deploy that applied its migrations and was then rolled back leaves them applied while the live branch stays behind. The database is what counts: before choosing a `when`, read the newest applied one from the live database (`select max(created_at) from drizzle.__drizzle_migrations`, read-only) and stay later than it. If a rolled back deploy left migrations applied, say so on the bead before the next deploy.

## Number clashes

Two open branches must not use the same migration number. Before generating, look at the open pull requests and the other `port/*` branches. When two clash at merge time, the later one is regenerated on top of the earlier one; its number and its `when` both move.

## Data

- A migration that moves data is idempotent and keeps the old data until the new place is proven (rename, do not drop).
- Run it against a copy of the live database before it goes live, and check the row counts on both sides.
- The deploy takes a dump first and keeps the previous image; a migration that already ran is not undone by switching images back, so a risky one ships alone.
