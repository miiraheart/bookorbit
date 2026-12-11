CREATE TABLE IF NOT EXISTS "discover_book_details" (
	"source_id" varchar(64) PRIMARY KEY NOT NULL,
	"candidate" jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "discover_chart_snapshots" (
	"id" serial PRIMARY KEY NOT NULL,
	"feed_key" varchar(80) NOT NULL,
	"chart_date" date NOT NULL,
	"item_id" integer NOT NULL,
	"rank" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "discover_lists" (
	"id" varchar(20) PRIMARY KEY NOT NULL,
	"path" varchar(200) NOT NULL,
	"title" text NOT NULL,
	"book_count" integer,
	"voters" integer,
	"covers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tag_ranks" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"catalogue_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"fetched_at" timestamp with time zone,
	"pages" integer DEFAULT 0 NOT NULL,
	"has_more" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "discover_entries" ADD COLUMN IF NOT EXISTS "votes" integer;--> statement-breakpoint
ALTER TABLE "discover_items" ADD COLUMN IF NOT EXISTS "languages" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "discover_items" ADD COLUMN IF NOT EXISTS "genre_tabs" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'discover_chart_snapshots_item_id_discover_items_id_fk' AND conrelid = 'public.discover_chart_snapshots'::regclass) THEN
		ALTER TABLE "discover_chart_snapshots" ADD CONSTRAINT "discover_chart_snapshots_item_id_discover_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."discover_items"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "discover_chart_snapshots_feed_date_item_idx" ON "discover_chart_snapshots" USING btree ("feed_key","chart_date","item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "discover_chart_snapshots_item_id_idx" ON "discover_chart_snapshots" USING btree ("item_id");--> statement-breakpoint
UPDATE "discover_items" SET "languages" = jsonb_build_array("language") WHERE "language" IN ('en', 'fr') AND "languages" = '[]'::jsonb;--> statement-breakpoint
UPDATE "discover_items" AS i SET "genre_tabs" = t.tabs
FROM (
	SELECT e."item_id", jsonb_agg(DISTINCT e."tab" ORDER BY e."tab") AS tabs
	FROM "discover_entries" e
	WHERE e."tab" IN ('fantasy', 'science-fiction', 'mystery-thriller', 'romance', 'literary-fiction', 'historical-fiction', 'horror', 'young-adult', 'nonfiction')
	GROUP BY e."item_id"
) AS t
WHERE i."id" = t."item_id" AND i."genre_tabs" = '[]'::jsonb;
