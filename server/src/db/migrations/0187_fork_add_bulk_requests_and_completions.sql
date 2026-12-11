CREATE TABLE IF NOT EXISTS "book_completions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"title" varchar(500) NOT NULL,
	"ebook_request_id" integer,
	"audiobook_request_id" integer,
	"ebook_book_id" integer,
	"audiobook_book_id" integer,
	"state" varchar(16) DEFAULT 'waiting' NOT NULL,
	"reason" text,
	"read_along_job_id" varchar(64),
	"both_landed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "book_request_bulk_batches" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"action" varchar(16) NOT NULL,
	"stopped_reason" varchar(32),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "book_request_bulk_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"batch_id" integer NOT NULL,
	"position" integer NOT NULL,
	"payload" jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'queued' NOT NULL,
	"halves" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"completion_id" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'book_completions_user_id_users_id_fk' AND conrelid = 'public.book_completions'::regclass) THEN
		ALTER TABLE "book_completions" ADD CONSTRAINT "book_completions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'book_completions_ebook_request_id_book_requests_id_fk' AND conrelid = 'public.book_completions'::regclass) THEN
		ALTER TABLE "book_completions" ADD CONSTRAINT "book_completions_ebook_request_id_book_requests_id_fk" FOREIGN KEY ("ebook_request_id") REFERENCES "public"."book_requests"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'book_completions_audiobook_request_id_book_requests_id_fk' AND conrelid = 'public.book_completions'::regclass) THEN
		ALTER TABLE "book_completions" ADD CONSTRAINT "book_completions_audiobook_request_id_book_requests_id_fk" FOREIGN KEY ("audiobook_request_id") REFERENCES "public"."book_requests"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'book_completions_ebook_book_id_books_id_fk' AND conrelid = 'public.book_completions'::regclass) THEN
		ALTER TABLE "book_completions" ADD CONSTRAINT "book_completions_ebook_book_id_books_id_fk" FOREIGN KEY ("ebook_book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'book_completions_audiobook_book_id_books_id_fk' AND conrelid = 'public.book_completions'::regclass) THEN
		ALTER TABLE "book_completions" ADD CONSTRAINT "book_completions_audiobook_book_id_books_id_fk" FOREIGN KEY ("audiobook_book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'book_request_bulk_batches_user_id_users_id_fk' AND conrelid = 'public.book_request_bulk_batches'::regclass) THEN
		ALTER TABLE "book_request_bulk_batches" ADD CONSTRAINT "book_request_bulk_batches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'book_request_bulk_items_batch_id_book_request_bulk_batches_id_f' AND conrelid = 'public.book_request_bulk_items'::regclass) THEN
		ALTER TABLE "book_request_bulk_items" ADD CONSTRAINT "book_request_bulk_items_batch_id_book_request_bulk_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."book_request_bulk_batches"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "book_completions_user_idx" ON "book_completions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "book_completions_state_idx" ON "book_completions" USING btree ("state");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "book_completions_ebook_request_idx" ON "book_completions" USING btree ("ebook_request_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "book_completions_audiobook_request_idx" ON "book_completions" USING btree ("audiobook_request_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "book_request_bulk_batches_user_idx" ON "book_request_bulk_batches" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "book_request_bulk_items_batch_idx" ON "book_request_bulk_items" USING btree ("batch_id","position");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "book_request_bulk_items_status_idx" ON "book_request_bulk_items" USING btree ("status");