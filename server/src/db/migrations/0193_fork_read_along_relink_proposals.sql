CREATE TABLE "read_along_relink_proposals" (
	"audiobook_book_id" integer PRIMARY KEY NOT NULL,
	"from_ebook_book_id" integer NOT NULL,
	"from_ebook_file_id" integer NOT NULL,
	"ebook_file_hash" text NOT NULL,
	"to_ebook_book_id" integer NOT NULL,
	"to_ebook_file_id" integer NOT NULL,
	"reason" varchar(16) NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"run_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" integer,
	"decided_at" timestamp with time zone,
	CONSTRAINT "read_along_relink_proposals_reason_chk" CHECK ("read_along_relink_proposals"."reason" in ('merged', 'same_file')),
	CONSTRAINT "read_along_relink_proposals_status_chk" CHECK ("read_along_relink_proposals"."status" in ('pending', 'dismissed'))
);
--> statement-breakpoint
ALTER TABLE "read_along_relink_proposals" ADD CONSTRAINT "read_along_relink_proposals_run_id_read_along_index_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."read_along_index_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "read_along_relink_proposals" ADD CONSTRAINT "read_along_relink_proposals_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "read_along_relink_proposals_to_idx" ON "read_along_relink_proposals" USING btree ("to_ebook_book_id");