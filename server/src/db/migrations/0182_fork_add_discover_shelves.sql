CREATE TABLE IF NOT EXISTS "discover_entries" (
	"id" serial PRIMARY KEY NOT NULL,
	"feed_key" varchar(80) NOT NULL,
	"shelf" varchar(16) NOT NULL,
	"tab" varchar(40) NOT NULL,
	"item_id" integer NOT NULL,
	"rank" integer NOT NULL,
	"award_name" varchar(120),
	"award_year" integer,
	"award_role" varchar(10)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "discover_feeds" (
	"feed_key" varchar(80) PRIMARY KEY NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_error" text,
	"item_count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "discover_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"source" varchar(20) NOT NULL,
	"source_id" varchar(64) NOT NULL,
	"title" text NOT NULL,
	"authors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cover_url" text,
	"description" text,
	"avg_rating" real,
	"ratings_count" integer,
	"published_year" integer,
	"language" varchar(10),
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'discover_entries_item_id_discover_items_id_fk' AND conrelid = 'public.discover_entries'::regclass) THEN
		ALTER TABLE "discover_entries" ADD CONSTRAINT "discover_entries_item_id_discover_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."discover_items"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "discover_entries_tab_shelf_rank_idx" ON "discover_entries" USING btree ("tab","shelf","rank");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "discover_entries_feed_key_idx" ON "discover_entries" USING btree ("feed_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "discover_entries_item_id_idx" ON "discover_entries" USING btree ("item_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "discover_items_source_source_id_idx" ON "discover_items" USING btree ("source","source_id");