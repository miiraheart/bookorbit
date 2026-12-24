ALTER TABLE "audiobook_progress" ADD COLUMN "written_by" varchar(64);--> statement-breakpoint
ALTER TABLE "reading_progress" ADD COLUMN "text_written_by" varchar(64);--> statement-breakpoint
ALTER TABLE "reading_progress" ADD COLUMN "narration_written_by" varchar(64);