CREATE TABLE "word_lookup_cache" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" varchar(16) NOT NULL,
	"key_hash" varchar(64) NOT NULL,
	"payload" jsonb NOT NULL,
	"keep" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "word_occurrences" (
	"id" serial PRIMARY KEY NOT NULL,
	"word_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"book_id" integer NOT NULL,
	"book_file_id" integer,
	"surface" varchar(120) NOT NULL,
	"sentence" text NOT NULL,
	"cfi" text,
	"chapter_title" varchar(500),
	"fragment" varchar(1000),
	"session_id" integer,
	"annotation_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "word_sessions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"title" varchar(120) NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "words" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"language" varchar(8) DEFAULT 'fr' NOT NULL,
	"lemma" varchar(120) NOT NULL,
	"pos" varchar(32),
	"status" varchar(12) DEFAULT 'new' NOT NULL,
	"translations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text,
	"definition" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "words_status_check" CHECK ("words"."status" in ('new', 'learning', 'known'))
);
--> statement-breakpoint
CREATE TABLE "words_upkeep_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"task" varchar(20) NOT NULL,
	"trigger" varchar(16) NOT NULL,
	"status" varchar(16) DEFAULT 'running' NOT NULL,
	"error_code" varchar(50),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"dismissed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "word_occurrences" ADD CONSTRAINT "word_occurrences_word_id_words_id_fk" FOREIGN KEY ("word_id") REFERENCES "public"."words"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "word_occurrences" ADD CONSTRAINT "word_occurrences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "word_occurrences" ADD CONSTRAINT "word_occurrences_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "word_occurrences" ADD CONSTRAINT "word_occurrences_book_file_id_book_files_id_fk" FOREIGN KEY ("book_file_id") REFERENCES "public"."book_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "word_occurrences" ADD CONSTRAINT "word_occurrences_session_id_word_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."word_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "word_occurrences" ADD CONSTRAINT "word_occurrences_annotation_id_annotations_id_fk" FOREIGN KEY ("annotation_id") REFERENCES "public"."annotations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "word_sessions" ADD CONSTRAINT "word_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "words" ADD CONSTRAINT "words_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "word_lookup_cache_key_idx" ON "word_lookup_cache" USING btree ("kind","key_hash");--> statement-breakpoint
CREATE INDEX "word_lookup_cache_used_idx" ON "word_lookup_cache" USING btree ("keep","last_used_at");--> statement-breakpoint
CREATE INDEX "word_occurrences_word_idx" ON "word_occurrences" USING btree ("word_id");--> statement-breakpoint
CREATE INDEX "word_occurrences_user_book_idx" ON "word_occurrences" USING btree ("user_id","book_id");--> statement-breakpoint
CREATE INDEX "word_occurrences_session_idx" ON "word_occurrences" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "word_occurrences_book_file_idx" ON "word_occurrences" USING btree ("book_file_id");--> statement-breakpoint
CREATE INDEX "word_occurrences_annotation_idx" ON "word_occurrences" USING btree ("annotation_id");--> statement-breakpoint
CREATE INDEX "word_sessions_user_idx" ON "word_sessions" USING btree ("user_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "word_sessions_one_open_idx" ON "word_sessions" USING btree ("user_id") WHERE "word_sessions"."ended_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "words_user_language_lemma_idx" ON "words" USING btree ("user_id","language","lemma");--> statement-breakpoint
CREATE INDEX "words_upkeep_runs_status_idx" ON "words_upkeep_runs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "words_upkeep_runs_finished_idx" ON "words_upkeep_runs" USING btree ("finished_at");--> statement-breakpoint
CREATE UNIQUE INDEX "words_upkeep_runs_one_running_idx" ON "words_upkeep_runs" USING btree ("task") WHERE "words_upkeep_runs"."status" = 'running';