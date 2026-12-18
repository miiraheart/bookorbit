CREATE TABLE "book_level_measures" (
	"book_file_id" integer PRIMARY KEY NOT NULL,
	"book_id" integer NOT NULL,
	"outcome" varchar(20) NOT NULL,
	"file_size" bigint,
	"file_mtime" timestamp with time zone,
	"language" varchar(16),
	"measurer_version" integer NOT NULL,
	"lexicon_id" integer,
	"words" integer,
	"lemmas" integer,
	"n95" integer,
	"n98" integer,
	"cov8k" double precision,
	"unknown_per_page" double precision,
	"sentence_mean" double precision,
	"pages" double precision,
	"cefr" varchar(4),
	"measured_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "book_level_measures_outcome_chk" CHECK ("book_level_measures"."outcome" in ('measured', 'too-little-text', 'not-french', 'unreadable', 'sections-failed'))
);
--> statement-breakpoint
ALTER TABLE "book_level_runs" DROP CONSTRAINT "book_level_runs_phase_chk";--> statement-breakpoint
ALTER TABLE "discover_book_levels" ADD COLUMN "source" varchar(10) DEFAULT 'import' NOT NULL;--> statement-breakpoint
ALTER TABLE "book_level_runs" ADD COLUMN "total_books" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "book_level_runs" ADD COLUMN "processed_books" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "book_level_runs" ADD COLUMN "measured_books" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "book_level_runs" ADD COLUMN "skipped_books" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "book_level_runs" ADD COLUMN "failed_books" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "book_level_runs" ADD COLUMN "cancel_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "book_level_measures" ADD CONSTRAINT "book_level_measures_book_file_id_book_files_id_fk" FOREIGN KEY ("book_file_id") REFERENCES "public"."book_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_level_measures" ADD CONSTRAINT "book_level_measures_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_level_measures" ADD CONSTRAINT "book_level_measures_lexicon_id_lexicons_id_fk" FOREIGN KEY ("lexicon_id") REFERENCES "public"."lexicons"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "book_level_measures_book_idx" ON "book_level_measures" USING btree ("book_id");--> statement-breakpoint
ALTER TABLE "book_level_runs" ADD CONSTRAINT "book_level_runs_phase_chk" CHECK ("book_level_runs"."phase" is null or "book_level_runs"."phase" in ('lexicon', 'measuring'));