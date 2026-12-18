CREATE TABLE "storygraph_server_block" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"detected_at" timestamp with time zone NOT NULL,
	"retry_at" timestamp with time zone NOT NULL,
	"step" integer NOT NULL,
	CONSTRAINT "storygraph_server_block_single_row_chk" CHECK ("storygraph_server_block"."id" = 1),
	CONSTRAINT "storygraph_server_block_step_chk" CHECK ("storygraph_server_block"."step" >= 1)
);
--> statement-breakpoint
CREATE TABLE "storygraph_sync_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"trigger" varchar(10) NOT NULL,
	"status" varchar(20) DEFAULT 'running' NOT NULL,
	"total_books" integer DEFAULT 0 NOT NULL,
	"processed_books" integer DEFAULT 0 NOT NULL,
	"synced_books" integer DEFAULT 0 NOT NULL,
	"skipped_books" integer DEFAULT 0 NOT NULL,
	"failed_books" integer DEFAULT 0 NOT NULL,
	"error_code" varchar(50),
	"retry_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"heartbeat_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"dismissed_at" timestamp with time zone,
	CONSTRAINT "storygraph_sync_runs_status_chk" CHECK ("storygraph_sync_runs"."status" in ('running', 'paused', 'completed', 'failed', 'cancelled')),
	CONSTRAINT "storygraph_sync_runs_trigger_chk" CHECK ("storygraph_sync_runs"."trigger" in ('manual', 'auto', 'retry'))
);
--> statement-breakpoint
ALTER TABLE "storygraph_sync_runs" ADD CONSTRAINT "storygraph_sync_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "storygraph_sync_runs_user_unfinished_uidx" ON "storygraph_sync_runs" USING btree ("user_id") WHERE "storygraph_sync_runs"."status" in ('running', 'paused');--> statement-breakpoint
CREATE INDEX "storygraph_sync_runs_status_created_idx" ON "storygraph_sync_runs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "storygraph_sync_runs_finished_idx" ON "storygraph_sync_runs" USING btree ("finished_at" desc,"id" desc);--> statement-breakpoint
CREATE INDEX "storygraph_sync_runs_user_finished_idx" ON "storygraph_sync_runs" USING btree ("user_id","finished_at" desc,"id" desc);