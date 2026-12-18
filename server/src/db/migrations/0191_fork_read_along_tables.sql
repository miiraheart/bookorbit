CREATE TABLE "read_along_dismissals" (
	"audiobook_book_id" integer NOT NULL,
	"ebook_book_id" integer NOT NULL,
	"dismissed_by" integer,
	"dismissed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "read_along_dismissals_audiobook_book_id_ebook_book_id_pk" PRIMARY KEY("audiobook_book_id","ebook_book_id")
);
--> statement-breakpoint
CREATE TABLE "read_along_index_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"trigger" varchar(16) NOT NULL,
	"requested_by" integer,
	"status" varchar(16) DEFAULT 'queued' NOT NULL,
	"report" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error_code" varchar(50),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"heartbeat_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"dismissed_at" timestamp with time zone,
	CONSTRAINT "read_along_index_runs_status_chk" CHECK ("read_along_index_runs"."status" in ('queued', 'running', 'completed', 'failed', 'cancelled')),
	CONSTRAINT "read_along_index_runs_trigger_chk" CHECK ("read_along_index_runs"."trigger" in ('boot', 'schedule', 'manual'))
);
--> statement-breakpoint
CREATE TABLE "read_along_pairs" (
	"audiobook_book_id" integer PRIMARY KEY NOT NULL,
	"ebook_book_id" integer NOT NULL,
	"ebook_file_id" integer NOT NULL,
	"ebook_file_hash" text,
	"language" varchar(16),
	"source" varchar(16) DEFAULT 'manual' NOT NULL,
	"paired_by" integer,
	"paired_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "read_along_pairs_source_chk" CHECK ("read_along_pairs"."source" in ('manual', 'accepted'))
);
--> statement-breakpoint
CREATE TABLE "read_along_suggestions" (
	"audiobook_book_id" integer NOT NULL,
	"ebook_book_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "read_along_suggestions_audiobook_book_id_ebook_book_id_pk" PRIMARY KEY("audiobook_book_id","ebook_book_id")
);
--> statement-breakpoint
ALTER TABLE "read_along_dismissals" ADD CONSTRAINT "read_along_dismissals_dismissed_by_users_id_fk" FOREIGN KEY ("dismissed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "read_along_index_runs" ADD CONSTRAINT "read_along_index_runs_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "read_along_pairs" ADD CONSTRAINT "read_along_pairs_paired_by_users_id_fk" FOREIGN KEY ("paired_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "read_along_dismissals_ebook_idx" ON "read_along_dismissals" USING btree ("ebook_book_id");--> statement-breakpoint
CREATE INDEX "read_along_index_runs_status_idx" ON "read_along_index_runs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "read_along_pairs_ebook_idx" ON "read_along_pairs" USING btree ("ebook_book_id");--> statement-breakpoint
CREATE INDEX "read_along_pairs_hash_idx" ON "read_along_pairs" USING btree ("ebook_file_hash");--> statement-breakpoint
CREATE INDEX "read_along_suggestions_ebook_idx" ON "read_along_suggestions" USING btree ("ebook_book_id");