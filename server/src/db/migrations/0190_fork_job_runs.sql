CREATE TABLE "read_along_auto_builds" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"audiobook_book_id" integer,
	"ebook_book_id" integer,
	"status" varchar(16) DEFAULT 'running' NOT NULL,
	"read_along_job_id" varchar(64),
	"error_code" varchar(50),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"dismissed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "read_along_state_refreshes" (
	"id" serial PRIMARY KEY NOT NULL,
	"status" varchar(16) DEFAULT 'queued' NOT NULL,
	"trigger" varchar(16) NOT NULL,
	"pairs" integer,
	"suggestions" integer,
	"built" integer,
	"error_code" varchar(50),
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"dismissed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "book_completions" ADD COLUMN "dismissed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "book_request_bulk_batches" ADD COLUMN "status" varchar(16) DEFAULT 'queued' NOT NULL;--> statement-breakpoint
ALTER TABLE "book_request_bulk_batches" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "book_request_bulk_batches" ADD COLUMN "finished_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "read_along_auto_builds" ADD CONSTRAINT "read_along_auto_builds_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "read_along_auto_builds" ADD CONSTRAINT "read_along_auto_builds_audiobook_book_id_books_id_fk" FOREIGN KEY ("audiobook_book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "read_along_auto_builds" ADD CONSTRAINT "read_along_auto_builds_ebook_book_id_books_id_fk" FOREIGN KEY ("ebook_book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "read_along_auto_builds_user_idx" ON "read_along_auto_builds" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "read_along_auto_builds_status_idx" ON "read_along_auto_builds" USING btree ("status","finished_at");--> statement-breakpoint
CREATE INDEX "read_along_state_refreshes_status_idx" ON "read_along_state_refreshes" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "read_along_state_refreshes_finished_idx" ON "read_along_state_refreshes" USING btree ("finished_at");--> statement-breakpoint
CREATE UNIQUE INDEX "read_along_state_refreshes_one_queued_idx" ON "read_along_state_refreshes" USING btree ("status") WHERE "read_along_state_refreshes"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "book_request_bulk_batches_status_idx" ON "book_request_bulk_batches" USING btree ("status","created_at");