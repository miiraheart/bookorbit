CREATE TABLE "goodreads_item_books" (
	"item_id" integer NOT NULL,
	"book_id" integer NOT NULL,
	CONSTRAINT "goodreads_item_books_item_id_book_id_pk" PRIMARY KEY("item_id","book_id")
);
--> statement-breakpoint
CREATE TABLE "goodreads_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"source_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"item_key" varchar(64) NOT NULL,
	"goodreads_id" varchar(64),
	"title" varchar(500) NOT NULL,
	"authors" text[] DEFAULT '{}'::text[] NOT NULL,
	"search_text" text DEFAULT '' NOT NULL,
	"rating" smallint,
	"isbn13" varchar(20),
	"cover_url" varchar(2048),
	"read_at" date,
	"shelves" text[] DEFAULT '{}'::text[] NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "goodreads_items_rating_chk" CHECK ("goodreads_items"."rating" is null or "goodreads_items"."rating" between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "goodreads_sources" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"slug" varchar(64) NOT NULL,
	"kind" varchar(10) NOT NULL,
	"ref" varchar(32),
	"name" varchar(120) NOT NULL,
	"name_locked" boolean DEFAULT false NOT NULL,
	"own" boolean DEFAULT false NOT NULL,
	"sync_engine" varchar(8) DEFAULT 'script' NOT NULL,
	"reading_state_mode" varchar(8) DEFAULT 'off' NOT NULL,
	"baseline_at" timestamp with time zone,
	"last_synced_at" timestamp with time zone,
	"previous_synced_at" timestamp with time zone,
	"last_error_code" varchar(32),
	"last_error_message" varchar(500),
	"last_error_at" timestamp with time zone,
	"sync_requested_at" timestamp with time zone,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goodreads_sources_kind_chk" CHECK ("goodreads_sources"."kind" in ('user', 'list')),
	CONSTRAINT "goodreads_sources_sync_engine_chk" CHECK ("goodreads_sources"."sync_engine" in ('script', 'app')),
	CONSTRAINT "goodreads_sources_reading_state_mode_chk" CHECK ("goodreads_sources"."reading_state_mode" in ('off', 'shadow', 'on'))
);
--> statement-breakpoint
ALTER TABLE "goodreads_item_books" ADD CONSTRAINT "goodreads_item_books_item_id_goodreads_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."goodreads_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goodreads_item_books" ADD CONSTRAINT "goodreads_item_books_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goodreads_items" ADD CONSTRAINT "goodreads_items_source_id_goodreads_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."goodreads_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goodreads_items" ADD CONSTRAINT "goodreads_items_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goodreads_sources" ADD CONSTRAINT "goodreads_sources_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "goodreads_item_books_book_idx" ON "goodreads_item_books" USING btree ("book_id");--> statement-breakpoint
CREATE UNIQUE INDEX "goodreads_items_source_key_uidx" ON "goodreads_items" USING btree ("source_id","item_key");--> statement-breakpoint
CREATE INDEX "goodreads_items_source_seen_idx" ON "goodreads_items" USING btree ("source_id","first_seen_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "goodreads_items"."removed_at" is null;--> statement-breakpoint
CREATE INDEX "goodreads_items_shelves_idx" ON "goodreads_items" USING gin ("shelves");--> statement-breakpoint
CREATE INDEX "goodreads_items_user_goodreads_id_idx" ON "goodreads_items" USING btree ("user_id","goodreads_id");--> statement-breakpoint
CREATE INDEX "goodreads_items_search_trgm_idx" ON "goodreads_items" USING gin (public.bookorbit_unaccent("search_text") gin_trgm_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "goodreads_sources_user_slug_uidx" ON "goodreads_sources" USING btree ("user_id","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "goodreads_sources_user_own_uidx" ON "goodreads_sources" USING btree ("user_id") WHERE "goodreads_sources"."own";