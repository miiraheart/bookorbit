# server/AGENTS.md

NestJS API and workers, Postgres through Drizzle, vitest. Read the root `AGENTS.md` first; its Fork Rules apply here.

## Rules

- Work that runs on its own is a job on the Jobs page, with every state it passes through. `src/modules/architecture/background-work.test.ts` fails when a module schedules work and has no job source.
- A run is a row in the database, with its state and its times. Never only in memory, never inside a settings blob: the history must survive a restart, and two writers must not overwrite each other.
- A crash is `failed`, never `completed`. A run that stops reporting is marked failed by a sweep.
- Controllers do not import repositories; services do not inject the database directly (`src/modules/architecture/architecture-boundaries.test.ts`).
- Every route is guarded by the permission it needs, on the server.
- Never edit a test, a list in an architecture test or the gate to make a change pass.

## Skills

- **Add work that runs on its own**: load the `adding-background-work` skill. In short: a table of runs; the type in `JOB_TYPES` (`packages/types/src/jobs.ts`); a `<name>-job-source.ts` in the module implementing `JobSource` (`src/modules/jobs/job-source.ts`), registered in `onModuleInit` through `JobSourceRegistry`, with `JobsModule` imported; `JobChangesService.notify` on every change of state and of progress; icon and wording on the client; a test that drives a run through every state.
- **Change the database**: load the `changing-the-database` skill. In short: generate the migration from `server/` with `pnpm db:generate <name>`, named `NNNN_fork_<what>`, and make sure its `when` in the journal is later than the newest migration already applied on the live server, because an older one is skipped without an error. Two open branches never take the same number.
- **Add a route**: DTO with class-validator, the guard for its permission, the response shape the client reads, and the matching client call in the same change. An unknown field in a request body is refused, so the client sends exactly what the DTO names.
- **Read Goodreads**: every request to Goodreads goes through the fetcher and the shared pause of `src/modules/goodreads-http` (import `GoodreadsHttpModule`), so one polite queue serves the whole server. Never a second fetcher. The pause is stored, so a restart during it does not knock again.
- **Check your change**: from `server/`: `pnpm exec eslint <files>`, `pnpm exec vitest run <test or folder>`, `pnpm type-check`. The whole gate: `bash scripts/fork/gate.sh` from the repository root. Then the `verifying-changes` skill.
