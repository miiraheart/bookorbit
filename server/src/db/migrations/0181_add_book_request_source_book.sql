ALTER TABLE "book_requests" ADD COLUMN IF NOT EXISTS "source_book_id" integer;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'book_requests_source_book_id_books_id_fk' AND conrelid = 'public.book_requests'::regclass) THEN
		ALTER TABLE "book_requests" ADD CONSTRAINT "book_requests_source_book_id_books_id_fk" FOREIGN KEY ("source_book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "book_requests_source_book_id_idx" ON "book_requests" USING btree ("source_book_id") WHERE "book_requests"."source_book_id" is not null;