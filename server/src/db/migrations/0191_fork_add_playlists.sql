CREATE TABLE "playlist_import_remaps" (
	"user_id" integer NOT NULL,
	"source_key" text NOT NULL,
	"book_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "playlist_import_remaps_user_id_source_key_pk" PRIMARY KEY("user_id","source_key")
);
--> statement-breakpoint
CREATE TABLE "playlist_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"playlist_id" integer NOT NULL,
	"book_id" integer,
	"format" varchar(10) DEFAULT 'auto' NOT NULL,
	"position" integer NOT NULL,
	"label" varchar(32),
	"note" text,
	"due_date" date,
	"wanted_title" text,
	"wanted_author" text,
	"wanted_isbn" varchar(20),
	"request_id" integer,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "playlist_items_format_chk" CHECK ("playlist_items"."format" in ('auto', 'ebook', 'audiobook', 'pair')),
	CONSTRAINT "playlist_items_book_or_wanted_chk" CHECK ("playlist_items"."book_id" is not null or "playlist_items"."wanted_title" is not null)
);
--> statement-breakpoint
CREATE TABLE "playlists" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"icon" text,
	"color" varchar(32),
	"cover_mode" varchar(10) DEFAULT 'mosaic' NOT NULL,
	"cover_version" integer DEFAULT 0 NOT NULL,
	"kind" varchar(10) DEFAULT 'manual' NOT NULL,
	"filter" jsonb,
	"sort" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"limit_count" integer,
	"limit_minutes" integer,
	"limit_pick" varchar(10) DEFAULT 'order' NOT NULL,
	"target_date" date,
	"pinned_home" boolean DEFAULT false NOT NULL,
	"pinned_sidebar" boolean DEFAULT false NOT NULL,
	"pin_order" integer DEFAULT 0 NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"display_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "playlists_kind_chk" CHECK ("playlists"."kind" in ('manual', 'smart', 'queue')),
	CONSTRAINT "playlists_cover_mode_chk" CHECK ("playlists"."cover_mode" in ('mosaic', 'custom')),
	CONSTRAINT "playlists_limit_pick_chk" CHECK ("playlists"."limit_pick" in ('order', 'random', 'oldest', 'shortest')),
	CONSTRAINT "playlists_limits_positive_chk" CHECK (("playlists"."limit_count" is null or "playlists"."limit_count" > 0) and ("playlists"."limit_minutes" is null or "playlists"."limit_minutes" > 0))
);
--> statement-breakpoint
CREATE TABLE "up_next_history" (
	"user_id" integer NOT NULL,
	"book_id" integer NOT NULL,
	"finished_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "up_next_history_user_id_book_id_pk" PRIMARY KEY("user_id","book_id")
);
--> statement-breakpoint
ALTER TABLE "playlist_import_remaps" ADD CONSTRAINT "playlist_import_remaps_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playlist_import_remaps" ADD CONSTRAINT "playlist_import_remaps_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playlist_items" ADD CONSTRAINT "playlist_items_playlist_id_playlists_id_fk" FOREIGN KEY ("playlist_id") REFERENCES "public"."playlists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playlist_items" ADD CONSTRAINT "playlist_items_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playlist_items" ADD CONSTRAINT "playlist_items_request_id_book_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."book_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playlists" ADD CONSTRAINT "playlists_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "up_next_history" ADD CONSTRAINT "up_next_history_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "up_next_history" ADD CONSTRAINT "up_next_history_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "playlist_items_playlist_book_uidx" ON "playlist_items" USING btree ("playlist_id","book_id") WHERE "playlist_items"."book_id" is not null;--> statement-breakpoint
CREATE INDEX "playlist_items_playlist_position_idx" ON "playlist_items" USING btree ("playlist_id","position");--> statement-breakpoint
CREATE INDEX "playlist_items_book_idx" ON "playlist_items" USING btree ("book_id");--> statement-breakpoint
CREATE UNIQUE INDEX "playlists_user_name_uidx" ON "playlists" USING btree ("user_id","name") WHERE "playlists"."kind" <> 'queue';--> statement-breakpoint
CREATE UNIQUE INDEX "playlists_user_queue_uidx" ON "playlists" USING btree ("user_id") WHERE "playlists"."kind" = 'queue';--> statement-breakpoint
CREATE INDEX "playlists_user_order_idx" ON "playlists" USING btree ("user_id","display_order");--> statement-breakpoint
CREATE INDEX "up_next_history_user_finished_idx" ON "up_next_history" USING btree ("user_id","finished_at");