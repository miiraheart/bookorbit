CREATE TABLE "maintenance_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"task_key" varchar(60) NOT NULL,
	"signature" varchar(120) NOT NULL,
	"status" varchar(20) DEFAULT 'queued' NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"done" integer DEFAULT 0 NOT NULL,
	"total" integer,
	"failed_count" integer DEFAULT 0 NOT NULL,
	"extra" jsonb,
	"checkpoint" jsonb,
	"error_code" varchar(50),
	"worker_id" varchar(80),
	"not_before" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"heartbeat_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"dismissed_at" timestamp with time zone,
	CONSTRAINT "maintenance_runs_status_chk" CHECK ("maintenance_runs"."status" in ('queued', 'running', 'completed', 'failed', 'cancelled'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "maintenance_runs_completed_uidx" ON "maintenance_runs" USING btree ("task_key","signature") WHERE "maintenance_runs"."status" = 'completed';--> statement-breakpoint
CREATE UNIQUE INDEX "maintenance_runs_active_uidx" ON "maintenance_runs" USING btree ("task_key","signature") WHERE "maintenance_runs"."status" in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "maintenance_runs_status_not_before_idx" ON "maintenance_runs" USING btree ("status","not_before");--> statement-breakpoint
CREATE INDEX "maintenance_runs_finished_idx" ON "maintenance_runs" USING btree ("finished_at" desc,"id" desc);