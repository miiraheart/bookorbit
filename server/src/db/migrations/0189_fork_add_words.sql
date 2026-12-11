CREATE TABLE IF NOT EXISTS "word_anki_sync" (
	"word_id" integer PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"anki_note_id" bigint,
	"pushed_hash" varchar(64) NOT NULL,
	"pushed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "word_lookup_cache" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" varchar(16) NOT NULL,
	"key_hash" varchar(64) NOT NULL,
	"payload" jsonb NOT NULL,
	"keep" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "word_occurrences" (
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
CREATE TABLE IF NOT EXISTS "word_sessions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"title" varchar(120) NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "words" (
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
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'word_anki_sync_word_id_words_id_fk' AND conrelid = 'public.word_anki_sync'::regclass) THEN
		ALTER TABLE "word_anki_sync" ADD CONSTRAINT "word_anki_sync_word_id_words_id_fk" FOREIGN KEY ("word_id") REFERENCES "public"."words"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'word_anki_sync_user_id_users_id_fk' AND conrelid = 'public.word_anki_sync'::regclass) THEN
		ALTER TABLE "word_anki_sync" ADD CONSTRAINT "word_anki_sync_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'word_occurrences_word_id_words_id_fk' AND conrelid = 'public.word_occurrences'::regclass) THEN
		ALTER TABLE "word_occurrences" ADD CONSTRAINT "word_occurrences_word_id_words_id_fk" FOREIGN KEY ("word_id") REFERENCES "public"."words"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'word_occurrences_user_id_users_id_fk' AND conrelid = 'public.word_occurrences'::regclass) THEN
		ALTER TABLE "word_occurrences" ADD CONSTRAINT "word_occurrences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'word_occurrences_book_id_books_id_fk' AND conrelid = 'public.word_occurrences'::regclass) THEN
		ALTER TABLE "word_occurrences" ADD CONSTRAINT "word_occurrences_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'word_occurrences_book_file_id_book_files_id_fk' AND conrelid = 'public.word_occurrences'::regclass) THEN
		ALTER TABLE "word_occurrences" ADD CONSTRAINT "word_occurrences_book_file_id_book_files_id_fk" FOREIGN KEY ("book_file_id") REFERENCES "public"."book_files"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'word_occurrences_session_id_word_sessions_id_fk' AND conrelid = 'public.word_occurrences'::regclass) THEN
		ALTER TABLE "word_occurrences" ADD CONSTRAINT "word_occurrences_session_id_word_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."word_sessions"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'word_occurrences_annotation_id_annotations_id_fk' AND conrelid = 'public.word_occurrences'::regclass) THEN
		ALTER TABLE "word_occurrences" ADD CONSTRAINT "word_occurrences_annotation_id_annotations_id_fk" FOREIGN KEY ("annotation_id") REFERENCES "public"."annotations"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'word_sessions_user_id_users_id_fk' AND conrelid = 'public.word_sessions'::regclass) THEN
		ALTER TABLE "word_sessions" ADD CONSTRAINT "word_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'words_user_id_users_id_fk' AND conrelid = 'public.words'::regclass) THEN
		ALTER TABLE "words" ADD CONSTRAINT "words_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "word_lookup_cache_key_idx" ON "word_lookup_cache" USING btree ("kind","key_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "word_lookup_cache_used_idx" ON "word_lookup_cache" USING btree ("keep","last_used_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "word_occurrences_word_idx" ON "word_occurrences" USING btree ("word_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "word_occurrences_user_book_idx" ON "word_occurrences" USING btree ("user_id","book_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "word_occurrences_session_idx" ON "word_occurrences" USING btree ("session_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "word_sessions_user_idx" ON "word_sessions" USING btree ("user_id","started_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "words_user_language_lemma_idx" ON "words" USING btree ("user_id","language","lemma");
