ALTER TABLE "discover_items" ADD COLUMN IF NOT EXISTS "release_date" varchar(10);--> statement-breakpoint
ALTER TABLE "discover_items" ADD COLUMN IF NOT EXISTS "publisher" varchar(200);