CREATE TABLE "discover_source_stops" (
	"id" serial PRIMARY KEY NOT NULL,
	"source" varchar(30) NOT NULL,
	"code" varchar(20) NOT NULL,
	"detail" text,
	"stopped_at" timestamp with time zone DEFAULT now() NOT NULL,
	"until" timestamp with time zone NOT NULL,
	"run_id" integer,
	CONSTRAINT "discover_source_stops_code_chk" CHECK ("discover_source_stops"."code" in ('challenge', 'throttled'))
);
--> statement-breakpoint
ALTER TABLE "discover_source_stops" ADD CONSTRAINT "discover_source_stops_run_id_discover_refresh_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."discover_refresh_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "discover_source_stops_source_until_idx" ON "discover_source_stops" USING btree ("source","until");--> statement-breakpoint
CREATE INDEX "discover_source_stops_run_idx" ON "discover_source_stops" USING btree ("run_id");