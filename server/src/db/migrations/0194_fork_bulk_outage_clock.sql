ALTER TABLE "book_requests" ADD COLUMN "bulk_item_id" integer;--> statement-breakpoint
ALTER TABLE "book_request_bulk_batches" ADD COLUMN "outage_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "book_requests" ADD CONSTRAINT "book_requests_bulk_item_id_book_request_bulk_items_id_fk" FOREIGN KEY ("bulk_item_id") REFERENCES "public"."book_request_bulk_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "book_requests_bulk_item_id_idx" ON "book_requests" USING btree ("bulk_item_id") WHERE "book_requests"."bulk_item_id" is not null;