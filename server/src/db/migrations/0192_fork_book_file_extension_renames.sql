CREATE TABLE "book_file_extension_renames" (
	"id" serial PRIMARY KEY NOT NULL,
	"batch_id" uuid NOT NULL,
	"run_id" uuid,
	"undo_run_id" uuid,
	"book_file_id" integer,
	"book_id" integer,
	"library_id" integer,
	"requested_by" integer,
	"old_absolute_path" varchar(4096) NOT NULL,
	"new_absolute_path" varchar(4096) NOT NULL,
	"old_rel_path" varchar(4096) NOT NULL,
	"new_rel_path" varchar(4096) NOT NULL,
	"old_format" varchar(20) NOT NULL,
	"new_format" varchar(20) NOT NULL,
	"old_content_problem" varchar(20),
	"old_book_folder_path" varchar(4096),
	"new_book_folder_path" varchar(4096),
	"ino" numeric(20, 0),
	"size_bytes" bigint,
	"mtime" timestamp with time zone,
	"status" varchar(20) DEFAULT 'planned' NOT NULL,
	"code" varchar(40),
	"renamed_at" timestamp with time zone,
	"undone_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "book_file_extension_renames_status_chk" CHECK ("book_file_extension_renames"."status" in ('planned', 'renaming', 'renamed', 'skipped', 'failed', 'undoing', 'undone'))
);
--> statement-breakpoint
ALTER TABLE "bulk_runs" DROP CONSTRAINT "bulk_runs_kind_chk";--> statement-breakpoint
ALTER TABLE "book_file_extension_renames" ADD CONSTRAINT "book_file_extension_renames_run_id_bulk_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."bulk_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_file_extension_renames" ADD CONSTRAINT "book_file_extension_renames_undo_run_id_bulk_runs_id_fk" FOREIGN KEY ("undo_run_id") REFERENCES "public"."bulk_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_file_extension_renames" ADD CONSTRAINT "book_file_extension_renames_book_file_id_book_files_id_fk" FOREIGN KEY ("book_file_id") REFERENCES "public"."book_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_file_extension_renames" ADD CONSTRAINT "book_file_extension_renames_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_file_extension_renames" ADD CONSTRAINT "book_file_extension_renames_library_id_libraries_id_fk" FOREIGN KEY ("library_id") REFERENCES "public"."libraries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_file_extension_renames" ADD CONSTRAINT "book_file_extension_renames_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "book_file_extension_renames_batch_id_idx" ON "book_file_extension_renames" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "book_file_extension_renames_run_id_idx" ON "book_file_extension_renames" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "book_file_extension_renames_undo_run_id_idx" ON "book_file_extension_renames" USING btree ("undo_run_id");--> statement-breakpoint
CREATE INDEX "book_file_extension_renames_book_file_id_idx" ON "book_file_extension_renames" USING btree ("book_file_id");--> statement-breakpoint
CREATE INDEX "book_file_extension_renames_created_idx" ON "book_file_extension_renames" USING btree ("created_at" desc,"id" desc);--> statement-breakpoint
CREATE INDEX "book_file_extension_renames_in_flight_idx" ON "book_file_extension_renames" USING btree ("status") WHERE "book_file_extension_renames"."status" in ('renaming', 'undoing');--> statement-breakpoint
CREATE UNIQUE INDEX "book_file_extension_renames_open_file_uidx" ON "book_file_extension_renames" USING btree ("book_file_id") WHERE "book_file_extension_renames"."status" in ('planned', 'renaming', 'undoing');--> statement-breakpoint
CREATE INDEX "book_files_content_problem_idx" ON "book_files" USING btree ("content_problem") WHERE "book_files"."content_problem" is not null;--> statement-breakpoint
ALTER TABLE "bulk_runs" ADD CONSTRAINT "bulk_runs_kind_chk" CHECK ("bulk_runs"."kind" in ('book-refresh-metadata', 'book-re-extract-cover', 'book-embed-audio-cover', 'author-refresh-metadata', 'book-move', 'book-read-aloud', 'book-story-guide', 'book-file-extension'));