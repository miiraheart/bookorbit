DROP INDEX "book_level_runs_one_queued_uidx";--> statement-breakpoint
DROP INDEX "book_level_runs_one_active_uidx";--> statement-breakpoint
ALTER TABLE "book_level_runs" ADD COLUMN "kind" varchar(10) NOT NULL;--> statement-breakpoint
ALTER TABLE "book_level_runs" ADD COLUMN "forms_imported" integer;--> statement-breakpoint
ALTER TABLE "book_level_runs" ADD COLUMN "lemmas_imported" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "book_level_runs_one_waiting_uidx" ON "book_level_runs" USING btree ("kind") WHERE "book_level_runs"."status" in ('queued', 'needs-you');--> statement-breakpoint
CREATE UNIQUE INDEX "book_level_runs_one_running_uidx" ON "book_level_runs" USING btree ((true)) WHERE "book_level_runs"."status" = 'running';--> statement-breakpoint
ALTER TABLE "book_level_runs" DROP COLUMN "lexicon_imported";--> statement-breakpoint
ALTER TABLE "lexicons" ADD CONSTRAINT "lexicons_language_unique" UNIQUE("language");--> statement-breakpoint
ALTER TABLE "book_level_runs" ADD CONSTRAINT "book_level_runs_kind_chk" CHECK ("book_level_runs"."kind" in ('import', 'measure'));