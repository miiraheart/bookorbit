CREATE TABLE "series_catalog_entries" (
	"id" serial PRIMARY KEY NOT NULL,
	"series_id" integer NOT NULL,
	"provider" varchar(20) NOT NULL,
	"provider_book_id" varchar(40) NOT NULL,
	"provider_slug" varchar(255),
	"title" varchar(500) NOT NULL,
	"authors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cover_url" text,
	"position" varchar(20),
	"kind" varchar(20) NOT NULL,
	"release_date" date,
	"release_precision" varchar(10) DEFAULT 'none' NOT NULL,
	"language" varchar(10),
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"gone_at" timestamp with time zone,
	"missed_runs" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "series_catalog_entries_position_format_chk" CHECK ("series_catalog_entries"."position" is null or "series_catalog_entries"."position" ~ '^[0-9]+([.][0-9]+)?$'),
	CONSTRAINT "series_catalog_entries_kind_chk" CHECK ("series_catalog_entries"."kind" in ('main', 'prequel', 'novella', 'companion', 'compilation', 'edition')),
	CONSTRAINT "series_catalog_entries_precision_chk" CHECK ("series_catalog_entries"."release_precision" in ('day', 'month', 'year', 'none'))
);
--> statement-breakpoint
CREATE TABLE "series_catalog_entry_isbns" (
	"entry_id" integer NOT NULL,
	"isbn13" varchar(13) NOT NULL,
	CONSTRAINT "series_catalog_entry_isbns_entry_id_isbn13_pk" PRIMARY KEY("entry_id","isbn13")
);
--> statement-breakpoint
CREATE TABLE "series_catalog_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"series_id" integer NOT NULL,
	"provider" varchar(20) NOT NULL,
	"provider_series_id" varchar(40),
	"provider_slug" varchar(255),
	"link_source" varchar(10) DEFAULT 'auto' NOT NULL,
	"link_state" varchar(20) NOT NULL,
	"candidates" jsonb,
	"series_finished" varchar(10) DEFAULT 'unknown' NOT NULL,
	"fetched_at" timestamp with time zone,
	"next_refresh_at" timestamp with time zone,
	"content_hash" varchar(64),
	"last_error_code" varchar(50),
	"linked_by_user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "series_catalog_links_provider_chk" CHECK ("series_catalog_links"."provider" in ('hardcover', 'goodreads', 'manual')),
	CONSTRAINT "series_catalog_links_source_chk" CHECK ("series_catalog_links"."link_source" in ('auto', 'manual')),
	CONSTRAINT "series_catalog_links_state_chk" CHECK ("series_catalog_links"."link_state" in ('linked', 'ambiguous', 'not_found', 'disabled')),
	CONSTRAINT "series_catalog_links_finished_chk" CHECK ("series_catalog_links"."series_finished" in ('yes', 'no', 'unknown'))
);
--> statement-breakpoint
CREATE TABLE "series_catalog_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_user_id" integer,
	"scope" varchar(10) NOT NULL,
	"series_id" integer,
	"status" varchar(20) DEFAULT 'queued' NOT NULL,
	"done" integer DEFAULT 0 NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"failed_count" integer DEFAULT 0 NOT NULL,
	"needs_you_count" integer DEFAULT 0 NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"error_code" varchar(50),
	"paused_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"heartbeat_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"dismissed_at" timestamp with time zone,
	CONSTRAINT "series_catalog_runs_scope_chk" CHECK ("series_catalog_runs"."scope" in ('sweep', 'series')),
	CONSTRAINT "series_catalog_runs_status_chk" CHECK ("series_catalog_runs"."status" in ('queued', 'running', 'paused', 'completed', 'failed', 'cancelled'))
);
--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN "catalog_last_released_position" varchar(20);--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN "catalog_released_main_count" integer;--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN "catalog_announced_count" integer;--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN "catalog_next_release_date" date;--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN "catalog_refreshed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "series_catalog_entries" ADD CONSTRAINT "series_catalog_entries_series_id_book_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."book_series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "series_catalog_entry_isbns" ADD CONSTRAINT "series_catalog_entry_isbns_entry_id_series_catalog_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."series_catalog_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "series_catalog_links" ADD CONSTRAINT "series_catalog_links_series_id_book_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."book_series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "series_catalog_links" ADD CONSTRAINT "series_catalog_links_linked_by_user_id_users_id_fk" FOREIGN KEY ("linked_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "series_catalog_runs" ADD CONSTRAINT "series_catalog_runs_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "series_catalog_runs" ADD CONSTRAINT "series_catalog_runs_series_id_book_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."book_series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "series_catalog_entries_provider_book_uidx" ON "series_catalog_entries" USING btree ("series_id","provider","provider_book_id");--> statement-breakpoint
CREATE INDEX "series_catalog_entries_series_order_idx" ON "series_catalog_entries" USING btree ("series_id",(CASE WHEN "position" IS NULL THEN NULL ELSE ARRAY[split_part("position", '.', 1)::numeric, CASE WHEN strpos("position", '.') = 0 THEN -1::numeric ELSE split_part("position", '.', 2)::numeric END] END),"id");--> statement-breakpoint
CREATE INDEX "series_catalog_entry_isbns_isbn13_idx" ON "series_catalog_entry_isbns" USING btree ("isbn13");--> statement-breakpoint
CREATE UNIQUE INDEX "series_catalog_links_series_provider_uidx" ON "series_catalog_links" USING btree ("series_id","provider");--> statement-breakpoint
CREATE INDEX "series_catalog_links_next_refresh_idx" ON "series_catalog_links" USING btree ("next_refresh_at");--> statement-breakpoint
CREATE INDEX "series_catalog_links_state_idx" ON "series_catalog_links" USING btree ("link_state","series_id");--> statement-breakpoint
CREATE UNIQUE INDEX "series_catalog_runs_one_queued_uidx" ON "series_catalog_runs" USING btree ("scope",coalesce("series_id", 0)) WHERE "series_catalog_runs"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "series_catalog_runs_status_created_idx" ON "series_catalog_runs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "series_catalog_runs_owner_created_idx" ON "series_catalog_runs" USING btree ("owner_user_id","created_at");--> statement-breakpoint
CREATE INDEX "series_catalog_runs_finished_idx" ON "series_catalog_runs" USING btree ("finished_at" desc,"id" desc);