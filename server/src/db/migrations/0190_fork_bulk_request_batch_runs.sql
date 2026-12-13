ALTER TABLE "book_request_bulk_batches" ADD COLUMN "status" varchar(16) DEFAULT 'queued' NOT NULL;--> statement-breakpoint
ALTER TABLE "book_request_bulk_batches" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "book_request_bulk_batches" ADD COLUMN "finished_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "book_request_bulk_batches_status_idx" ON "book_request_bulk_batches" USING btree ("status","created_at");