ALTER TABLE "discover_refresh_runs" ADD COLUMN "feeds_planned" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "discover_refresh_runs" ADD COLUMN "current_source" varchar(40);--> statement-breakpoint
ALTER TABLE "discover_refresh_runs" ADD COLUMN "done_sources" text[] DEFAULT '{}'::text[] NOT NULL;