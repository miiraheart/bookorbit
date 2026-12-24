CREATE TABLE "discover_refresh_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" varchar(10) NOT NULL,
	"requested_by" integer,
	"scheduled" boolean DEFAULT false NOT NULL,
	"status" varchar(10) DEFAULT 'running' NOT NULL,
	"requests" integer DEFAULT 0 NOT NULL,
	"feeds_ok" integer DEFAULT 0 NOT NULL,
	"feeds_failed" integer DEFAULT 0 NOT NULL,
	"error_code" varchar(30),
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"heartbeat_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"dismissed_at" timestamp with time zone,
	CONSTRAINT "discover_refresh_runs_kind_chk" CHECK ("discover_refresh_runs"."kind" in ('nightly', 'full', 'slow')),
	CONSTRAINT "discover_refresh_runs_status_chk" CHECK ("discover_refresh_runs"."status" in ('running', 'completed', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "discover_refresh_runs" ADD CONSTRAINT "discover_refresh_runs_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "discover_refresh_runs_status_started_idx" ON "discover_refresh_runs" USING btree ("status","started_at");--> statement-breakpoint
CREATE INDEX "discover_refresh_runs_finished_idx" ON "discover_refresh_runs" USING btree ("finished_at" desc,"id" desc);--> statement-breakpoint
CREATE INDEX "discover_refresh_runs_requested_by_idx" ON "discover_refresh_runs" USING btree ("requested_by");