---
name: adding-background-work
description: Use when adding or changing anything that runs on its own in the server - a schedule, an interval, a worker loop, a sync, an import, a refresh, or a script outside the server that reports in. It makes the work a job on the Jobs page with every state. Load it before designing the feature, not after.
---

# Work that runs on its own is a job

The owner must be able to see, on the Jobs page, that the work is waiting, running, finished or failed, and to retry or cancel it where that makes sense. `server/src/modules/architecture/background-work.test.ts` fails when a module schedules work and has no job source.

## The pieces, all in the same change

1. **Runs in the database.** A table with one row per run: owner, status, counts of work done and total, error code, created, started, finished, heartbeat. Not in memory (a restart loses it), not in a settings blob (two writers overwrite each other, and only the latest state survives). Generate the migration with the `changing-the-database` skill.
2. **A state machine.** `queued`, `running`, `completed`, `failed`, `cancelled`. Write down who moves a run between states. A worker claims a queued run (`FOR UPDATE SKIP LOCKED`), reports a heartbeat while it works, and a sweep marks a running run with an old heartbeat as failed. A crash is failed, never completed. A run asked for while one is running waits as one queued run; it is not dropped and not doubled.
3. **The type.** Add it to `JOB_TYPES` in `packages/types/src/jobs.ts`, at the end.
4. **The job source.** `<name>-job-source.ts` in the module, implementing `JobSource` from `server/src/modules/jobs/job-source.ts`: `access`, `list` (keyset paging through `job-keyset.ts`, in SQL), `counts`, `describe`, `actions`, `act`. Register it in `onModuleInit` through `JobSourceRegistry`; the module imports `JobsModule`. `book-merge-job-source.ts` is a table-backed example to follow.
5. **Changes.** Call `JobChangesService.notify({ type, ownerId, state })` on every change of state (`state: true`) and of progress (`state: false`), so the page moves without a reload.
6. **Actions.** `retry` on a failed run retries that run's scope, not everything. `cancel` on a queued or running run. `dismiss` on a failed one. Refuse what cannot be done safely, with a note.
7. **The client.** Icon in `client/src/features/jobs/lib/job-presentation.ts`. Wording under `jobsArea.types.<type>` in English and French: `label`, `title`, `running`, `completed`, `completedFailed`, `failedDefault`, `reasons.<code>` for each error code. Error codes are stable words set by the server, never text scraped from a message.
8. **Who sees it.** The Jobs page opens for accounts holding one of `JOBS_VIEW_PERMISSIONS`. A job a regular reader starts needs its permission there, or the reader never sees it.

## Tests

- A unit test walks a run through every state, including the sweep and a cancel in the middle.
- The job source test covers each view (queue, failed, history), paging after a cursor, another account's rows being invisible, and each action.
- In the browser, on a copy: start the work, watch the row go from queued to running to completed, make it fail, retry it.

## Work started from outside the server

A script or a cron outside the server is the cheap route and is not used for new work. If one exists, the end state is the work inside the server behind the same job.
