CREATE TABLE "request_indexer_plugin_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" varchar(12) NOT NULL,
	"plugin_type" varchar(64) NOT NULL,
	"directory" varchar(128) NOT NULL,
	"label" varchar(200),
	"from_version" varchar(64),
	"to_version" varchar(64),
	"source_sha256" varchar(64),
	"status" varchar(12) DEFAULT 'queued' NOT NULL,
	"error_code" varchar(50),
	"requested_by_user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"dismissed_at" timestamp with time zone,
	CONSTRAINT "request_indexer_plugin_runs_status_chk" CHECK ("request_indexer_plugin_runs"."status" in ('queued', 'running', 'completed', 'failed', 'cancelled')),
	CONSTRAINT "request_indexer_plugin_runs_kind_chk" CHECK ("request_indexer_plugin_runs"."kind" in ('install', 'update', 'auto-update', 'restore'))
);
--> statement-breakpoint
ALTER TABLE "request_indexer_plugin_runs" ADD CONSTRAINT "request_indexer_plugin_runs_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "request_indexer_plugin_runs_running_uidx" ON "request_indexer_plugin_runs" USING btree ("directory") WHERE "request_indexer_plugin_runs"."status" = 'running';--> statement-breakpoint
CREATE INDEX "request_indexer_plugin_runs_status_created_idx" ON "request_indexer_plugin_runs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "request_indexer_plugin_runs_finished_idx" ON "request_indexer_plugin_runs" USING btree ("finished_at" desc,"id" desc);