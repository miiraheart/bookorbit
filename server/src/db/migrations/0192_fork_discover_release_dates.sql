ALTER TABLE "discover_refresh_runs" DROP CONSTRAINT "discover_refresh_runs_kind_chk";--> statement-breakpoint
ALTER TABLE "discover_items" ADD COLUMN "title_source" varchar(32);--> statement-breakpoint
ALTER TABLE "discover_items" ADD COLUMN "release_date" varchar(10);--> statement-breakpoint
ALTER TABLE "discover_items" ADD COLUMN "publisher" varchar(200);--> statement-breakpoint
ALTER TABLE "discover_refresh_runs" ADD COLUMN "source" varchar(32);--> statement-breakpoint
ALTER TABLE "discover_refresh_runs" ADD CONSTRAINT "discover_refresh_runs_kind_chk" CHECK ("discover_refresh_runs"."kind" in ('nightly', 'full', 'slow', 'source'));