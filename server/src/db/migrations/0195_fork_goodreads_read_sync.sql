CREATE TABLE "goodreads_reading_writes" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"book_id" integer,
	"item_id" integer,
	"goodreads_id" varchar(64),
	"title" varchar(500) NOT NULL,
	"trigger" varchar(10) NOT NULL,
	"from_status" varchar(20),
	"to_status" varchar(20) NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goodreads_reading_writes_trigger_chk" CHECK ("goodreads_reading_writes"."trigger" in ('catch-up', 'sync'))
);
--> statement-breakpoint
ALTER TABLE "goodreads_sources" ADD COLUMN "read_sync_confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "goodreads_reading_writes" ADD CONSTRAINT "goodreads_reading_writes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goodreads_reading_writes" ADD CONSTRAINT "goodreads_reading_writes_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goodreads_reading_writes" ADD CONSTRAINT "goodreads_reading_writes_item_id_goodreads_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."goodreads_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "goodreads_reading_writes_user_book_uidx" ON "goodreads_reading_writes" USING btree ("user_id","book_id") WHERE "goodreads_reading_writes"."book_id" is not null;--> statement-breakpoint
CREATE INDEX "goodreads_reading_writes_user_at_idx" ON "goodreads_reading_writes" USING btree ("user_id","at" desc,"id" desc);