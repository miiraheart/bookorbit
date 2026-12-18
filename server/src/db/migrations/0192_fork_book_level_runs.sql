CREATE TABLE "book_level_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"trigger" varchar(10) NOT NULL,
	"status" varchar(20) DEFAULT 'queued' NOT NULL,
	"phase" varchar(20),
	"requested_by_user_id" integer,
	"retry_of_run_id" integer,
	"lexicon_id" integer,
	"lexicon_imported" boolean,
	"error_code" varchar(50),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"heartbeat_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"dismissed_at" timestamp with time zone,
	CONSTRAINT "book_level_runs_status_chk" CHECK ("book_level_runs"."status" in ('queued', 'running', 'needs-you', 'completed', 'failed', 'cancelled')),
	CONSTRAINT "book_level_runs_trigger_chk" CHECK ("book_level_runs"."trigger" in ('manual', 'retry')),
	CONSTRAINT "book_level_runs_phase_chk" CHECK ("book_level_runs"."phase" is null or "book_level_runs"."phase" in ('lexicon'))
);
--> statement-breakpoint
CREATE TABLE "lexicon_forms" (
	"lexicon_id" integer NOT NULL,
	"form" text NOT NULL,
	"lemma" text NOT NULL,
	CONSTRAINT "lexicon_forms_lexicon_id_form_pk" PRIMARY KEY("lexicon_id","form")
);
--> statement-breakpoint
CREATE TABLE "lexicon_lemmas" (
	"lexicon_id" integer NOT NULL,
	"lemma" text NOT NULL,
	"rank" integer NOT NULL,
	"freq" double precision NOT NULL,
	CONSTRAINT "lexicon_lemmas_lexicon_id_lemma_pk" PRIMARY KEY("lexicon_id","lemma")
);
--> statement-breakpoint
CREATE TABLE "lexicons" (
	"id" serial PRIMARY KEY NOT NULL,
	"language" varchar(8) NOT NULL,
	"name" varchar(100) NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"form_count" integer NOT NULL,
	"lemma_count" integer NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lexicons_sha256_unique" UNIQUE("sha256")
);
--> statement-breakpoint
ALTER TABLE "book_level_runs" ADD CONSTRAINT "book_level_runs_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_level_runs" ADD CONSTRAINT "book_level_runs_lexicon_id_lexicons_id_fk" FOREIGN KEY ("lexicon_id") REFERENCES "public"."lexicons"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lexicon_forms" ADD CONSTRAINT "lexicon_forms_lexicon_id_lexicons_id_fk" FOREIGN KEY ("lexicon_id") REFERENCES "public"."lexicons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lexicon_lemmas" ADD CONSTRAINT "lexicon_lemmas_lexicon_id_lexicons_id_fk" FOREIGN KEY ("lexicon_id") REFERENCES "public"."lexicons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "book_level_runs_status_created_idx" ON "book_level_runs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "book_level_runs_finished_idx" ON "book_level_runs" USING btree ("finished_at" desc,"id" desc);--> statement-breakpoint
CREATE UNIQUE INDEX "book_level_runs_one_queued_uidx" ON "book_level_runs" USING btree ((true)) WHERE "book_level_runs"."status" = 'queued';--> statement-breakpoint
CREATE UNIQUE INDEX "book_level_runs_one_active_uidx" ON "book_level_runs" USING btree ((true)) WHERE "book_level_runs"."status" in ('running', 'needs-you');--> statement-breakpoint
CREATE UNIQUE INDEX "lexicon_lemmas_rank_uidx" ON "lexicon_lemmas" USING btree ("lexicon_id","rank");