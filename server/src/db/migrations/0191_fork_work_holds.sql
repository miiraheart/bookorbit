CREATE TABLE "request_automation_deferrals" (
	"request_id" integer PRIMARY KEY NOT NULL,
	"trigger" varchar(20) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claim_id" uuid,
	"claimed_at" timestamp with time zone,
	CONSTRAINT "request_automation_deferrals_trigger_chk" CHECK ("request_automation_deferrals"."trigger" in ('approval', 'auto_approval', 'retry', 'periodic'))
);
--> statement-breakpoint
CREATE TABLE "work_holds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reason" text NOT NULL,
	"held_by" varchar(100) NOT NULL,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"acknowledged_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"ended_by_user_id" integer,
	"end_reason" varchar(40),
	CONSTRAINT "work_holds_status_chk" CHECK ("work_holds"."status" in ('active', 'released', 'expired', 'cancelled')),
	CONSTRAINT "work_holds_ended_chk" CHECK (("work_holds"."status" = 'active') = ("work_holds"."ended_at" is null))
);
--> statement-breakpoint
ALTER TABLE "request_automation_deferrals" ADD CONSTRAINT "request_automation_deferrals_request_id_book_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."book_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_holds" ADD CONSTRAINT "work_holds_ended_by_user_id_users_id_fk" FOREIGN KEY ("ended_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "request_automation_deferrals_created_idx" ON "request_automation_deferrals" USING btree ("created_at","request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "work_holds_one_active_idx" ON "work_holds" USING btree ("status") WHERE "work_holds"."status" = 'active';--> statement-breakpoint
CREATE INDEX "work_holds_ended_idx" ON "work_holds" USING btree ("ended_at" desc,"id" desc);