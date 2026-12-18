CREATE TABLE "goodreads_sync_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"trigger" varchar(16) NOT NULL,
	"status" varchar(16) DEFAULT 'running' NOT NULL,
	"sources_total" integer DEFAULT 0 NOT NULL,
	"sources_done" integer DEFAULT 0 NOT NULL,
	"sources_failed" integer DEFAULT 0 NOT NULL,
	"items_read" integer DEFAULT 0 NOT NULL,
	"error_code" varchar(32),
	"again_requested_at" timestamp with time zone,
	"retry_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"heartbeat_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"dismissed_at" timestamp with time zone,
	CONSTRAINT "goodreads_sync_runs_status_chk" CHECK ("goodreads_sync_runs"."status" in ('running', 'paused', 'completed', 'failed', 'cancelled')),
	CONSTRAINT "goodreads_sync_runs_trigger_chk" CHECK ("goodreads_sync_runs"."trigger" in ('manual', 'scheduled', 'source-added', 'retry'))
);
--> statement-breakpoint
ALTER TABLE "goodreads_sync_runs" ADD CONSTRAINT "goodreads_sync_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "goodreads_sync_runs_user_unfinished_uidx" ON "goodreads_sync_runs" USING btree ("user_id") WHERE "goodreads_sync_runs"."status" in ('running', 'paused');--> statement-breakpoint
CREATE INDEX "goodreads_sync_runs_status_created_idx" ON "goodreads_sync_runs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "goodreads_sync_runs_finished_idx" ON "goodreads_sync_runs" USING btree ("finished_at" desc,"id" desc);--> statement-breakpoint
CREATE INDEX "goodreads_sync_runs_user_finished_idx" ON "goodreads_sync_runs" USING btree ("user_id","finished_at" desc,"id" desc);