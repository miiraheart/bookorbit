CREATE TABLE IF NOT EXISTS "discover_title_matches" (
	"key" varchar(300) PRIMARY KEY NOT NULL,
	"goodreads_id" varchar(64),
	"work_id" varchar(32),
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "discover_title_matches" ADD COLUMN IF NOT EXISTS "work_id" varchar(32);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "discover_source_cache" (
	"key" varchar(300) PRIMARY KEY NOT NULL,
	"data" jsonb NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "discover_items" ADD COLUMN IF NOT EXISTS "fr_title" text;--> statement-breakpoint
ALTER TABLE "discover_items" ADD COLUMN IF NOT EXISTS "fr_cover_url" text;--> statement-breakpoint
ALTER TABLE "discover_items" ADD COLUMN IF NOT EXISTS "fr_isbn13" varchar(13);--> statement-breakpoint
ALTER TABLE "discover_items" ADD COLUMN IF NOT EXISTS "fr_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "discover_items" ADD COLUMN IF NOT EXISTS "edition_language" varchar(32);
