CREATE TABLE IF NOT EXISTS "series_follow_prompts" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"series_id" integer NOT NULL,
	"book_id" integer,
	"status" varchar(10) DEFAULT 'asked' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answered_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "series_match_queue" (
	"id" serial PRIMARY KEY NOT NULL,
	"volume_id" integer NOT NULL,
	"book_id" integer NOT NULL,
	"score" real NOT NULL,
	"reason" varchar(200) NOT NULL,
	"status" varchar(10) DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "series_reading_orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"series_id" integer NOT NULL,
	"name" varchar(80) NOT NULL,
	"volume_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "series_volume_books" (
	"volume_id" integer NOT NULL,
	"book_id" integer NOT NULL,
	"origin" varchar(10) DEFAULT 'auto' NOT NULL,
	"matched_by" varchar(20) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "series_volume_books_volume_id_book_id_pk" PRIMARY KEY("volume_id","book_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "series_volume_reads" (
	"user_id" integer NOT NULL,
	"volume_id" integer NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "series_volume_reads_user_id_volume_id_pk" PRIMARY KEY("user_id","volume_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "series_volumes" (
	"id" serial PRIMARY KEY NOT NULL,
	"series_id" integer NOT NULL,
	"position" numeric(8, 2),
	"label" varchar(20),
	"kind" varchar(12) DEFAULT 'main' NOT NULL,
	"covers_from" numeric(8, 2),
	"covers_to" numeric(8, 2),
	"title" varchar(500) NOT NULL,
	"cover_url" text,
	"release_date" date,
	"audio_release_date" date,
	"hardcover_book_id" integer,
	"hardcover_slug" varchar(255),
	"asin" varchar(20),
	"isbn13" varchar(13),
	"goodreads_id" varchar(50),
	"narrators" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source" varchar(12) DEFAULT 'hardcover' NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "watch_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"watch_id" integer,
	"track_id" integer,
	"kind" varchar(30) NOT NULL,
	"dedupe_key" varchar(300) NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "watch_seen_releases" (
	"id" serial PRIMARY KEY NOT NULL,
	"track_id" integer NOT NULL,
	"release_key" varchar(300) NOT NULL,
	"title" text NOT NULL,
	"tier" integer,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "watch_tracks" (
	"id" serial PRIMARY KEY NOT NULL,
	"watch_id" integer NOT NULL,
	"media_kind" varchar(10) NOT NULL,
	"state" varchar(20) DEFAULT 'announced' NOT NULL,
	"cutoff_tier" integer,
	"release_date" date,
	"last_searched_at" timestamp with time zone,
	"next_search_at" timestamp with time zone,
	"request_id" integer,
	"satisfied_book_id" integer,
	"upgrade_from_book_id" integer,
	"patience_steps" integer DEFAULT 0 NOT NULL,
	"paused_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "watch_upgrades" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"track_id" integer,
	"old_book_id" integer NOT NULL,
	"new_book_id" integer NOT NULL,
	"status" varchar(10) DEFAULT 'pending' NOT NULL,
	"moved" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answered_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "watches" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"kind" varchar(10) NOT NULL,
	"parent_id" integer,
	"series_id" integer,
	"volume_id" integer,
	"author_name" varchar(500),
	"hardcover_author_id" integer,
	"author_slug" varchar(200),
	"hardcover_book_id" integer,
	"hardcover_slug" varchar(200),
	"isbn13" varchar(13),
	"release_date" date,
	"audio_release_date" date,
	"title" varchar(500) NOT NULL,
	"formats" jsonb DEFAULT '["ebook"]'::jsonb NOT NULL,
	"scope" varchar(10) DEFAULT 'alerts' NOT NULL,
	"include_missing" boolean DEFAULT false NOT NULL,
	"alert_below_wish" boolean DEFAULT false NOT NULL,
	"cutoff_tiers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"language" varchar(10),
	"patience_days" integer,
	"stopped_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN IF NOT EXISTS "hardcover_series_id" integer;--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN IF NOT EXISTS "hardcover_pinned" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN IF NOT EXISTS "is_completed" boolean;--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN IF NOT EXISTS "completed_pinned" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN IF NOT EXISTS "total_override" integer;--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN IF NOT EXISTS "catalog_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN IF NOT EXISTS "catalog_authors" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "watches" ADD COLUMN IF NOT EXISTS "patience_days" integer;--> statement-breakpoint
ALTER TABLE "watch_tracks" ADD COLUMN IF NOT EXISTS "upgrade_from_book_id" integer;--> statement-breakpoint
ALTER TABLE "watch_tracks" ADD COLUMN IF NOT EXISTS "patience_steps" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "watches" ADD COLUMN IF NOT EXISTS "author_slug" varchar(200);--> statement-breakpoint
ALTER TABLE "watches" ADD COLUMN IF NOT EXISTS "hardcover_book_id" integer;--> statement-breakpoint
ALTER TABLE "watches" ADD COLUMN IF NOT EXISTS "hardcover_slug" varchar(200);--> statement-breakpoint
ALTER TABLE "watches" ADD COLUMN IF NOT EXISTS "isbn13" varchar(13);--> statement-breakpoint
ALTER TABLE "watches" ADD COLUMN IF NOT EXISTS "release_date" date;--> statement-breakpoint
ALTER TABLE "watches" ADD COLUMN IF NOT EXISTS "audio_release_date" date;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'series_follow_prompts_user_id_users_id_fk' AND conrelid = 'public.series_follow_prompts'::regclass) THEN
		ALTER TABLE "series_follow_prompts" ADD CONSTRAINT "series_follow_prompts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'series_follow_prompts_series_id_book_series_id_fk' AND conrelid = 'public.series_follow_prompts'::regclass) THEN
		ALTER TABLE "series_follow_prompts" ADD CONSTRAINT "series_follow_prompts_series_id_book_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."book_series"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'series_follow_prompts_book_id_books_id_fk' AND conrelid = 'public.series_follow_prompts'::regclass) THEN
		ALTER TABLE "series_follow_prompts" ADD CONSTRAINT "series_follow_prompts_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'series_match_queue_volume_id_series_volumes_id_fk' AND conrelid = 'public.series_match_queue'::regclass) THEN
		ALTER TABLE "series_match_queue" ADD CONSTRAINT "series_match_queue_volume_id_series_volumes_id_fk" FOREIGN KEY ("volume_id") REFERENCES "public"."series_volumes"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'series_match_queue_book_id_books_id_fk' AND conrelid = 'public.series_match_queue'::regclass) THEN
		ALTER TABLE "series_match_queue" ADD CONSTRAINT "series_match_queue_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'series_reading_orders_user_id_users_id_fk' AND conrelid = 'public.series_reading_orders'::regclass) THEN
		ALTER TABLE "series_reading_orders" ADD CONSTRAINT "series_reading_orders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'series_reading_orders_series_id_book_series_id_fk' AND conrelid = 'public.series_reading_orders'::regclass) THEN
		ALTER TABLE "series_reading_orders" ADD CONSTRAINT "series_reading_orders_series_id_book_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."book_series"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'series_volume_books_volume_id_series_volumes_id_fk' AND conrelid = 'public.series_volume_books'::regclass) THEN
		ALTER TABLE "series_volume_books" ADD CONSTRAINT "series_volume_books_volume_id_series_volumes_id_fk" FOREIGN KEY ("volume_id") REFERENCES "public"."series_volumes"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'series_volume_books_book_id_books_id_fk' AND conrelid = 'public.series_volume_books'::regclass) THEN
		ALTER TABLE "series_volume_books" ADD CONSTRAINT "series_volume_books_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'series_volume_reads_user_id_users_id_fk' AND conrelid = 'public.series_volume_reads'::regclass) THEN
		ALTER TABLE "series_volume_reads" ADD CONSTRAINT "series_volume_reads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'series_volume_reads_volume_id_series_volumes_id_fk' AND conrelid = 'public.series_volume_reads'::regclass) THEN
		ALTER TABLE "series_volume_reads" ADD CONSTRAINT "series_volume_reads_volume_id_series_volumes_id_fk" FOREIGN KEY ("volume_id") REFERENCES "public"."series_volumes"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'series_volumes_series_id_book_series_id_fk' AND conrelid = 'public.series_volumes'::regclass) THEN
		ALTER TABLE "series_volumes" ADD CONSTRAINT "series_volumes_series_id_book_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."book_series"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'watch_events_user_id_users_id_fk' AND conrelid = 'public.watch_events'::regclass) THEN
		ALTER TABLE "watch_events" ADD CONSTRAINT "watch_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'watch_events_watch_id_watches_id_fk' AND conrelid = 'public.watch_events'::regclass) THEN
		ALTER TABLE "watch_events" ADD CONSTRAINT "watch_events_watch_id_watches_id_fk" FOREIGN KEY ("watch_id") REFERENCES "public"."watches"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'watch_events_track_id_watch_tracks_id_fk' AND conrelid = 'public.watch_events'::regclass) THEN
		ALTER TABLE "watch_events" ADD CONSTRAINT "watch_events_track_id_watch_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."watch_tracks"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'watch_seen_releases_track_id_watch_tracks_id_fk' AND conrelid = 'public.watch_seen_releases'::regclass) THEN
		ALTER TABLE "watch_seen_releases" ADD CONSTRAINT "watch_seen_releases_track_id_watch_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."watch_tracks"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'watch_tracks_watch_id_watches_id_fk' AND conrelid = 'public.watch_tracks'::regclass) THEN
		ALTER TABLE "watch_tracks" ADD CONSTRAINT "watch_tracks_watch_id_watches_id_fk" FOREIGN KEY ("watch_id") REFERENCES "public"."watches"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'watch_tracks_request_id_book_requests_id_fk' AND conrelid = 'public.watch_tracks'::regclass) THEN
		ALTER TABLE "watch_tracks" ADD CONSTRAINT "watch_tracks_request_id_book_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."book_requests"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'watch_tracks_satisfied_book_id_books_id_fk' AND conrelid = 'public.watch_tracks'::regclass) THEN
		ALTER TABLE "watch_tracks" ADD CONSTRAINT "watch_tracks_satisfied_book_id_books_id_fk" FOREIGN KEY ("satisfied_book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'watch_tracks_upgrade_from_book_id_books_id_fk' AND conrelid = 'public.watch_tracks'::regclass) THEN
		ALTER TABLE "watch_tracks" ADD CONSTRAINT "watch_tracks_upgrade_from_book_id_books_id_fk" FOREIGN KEY ("upgrade_from_book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'watch_upgrades_user_id_users_id_fk' AND conrelid = 'public.watch_upgrades'::regclass) THEN
		ALTER TABLE "watch_upgrades" ADD CONSTRAINT "watch_upgrades_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'watch_upgrades_track_id_watch_tracks_id_fk' AND conrelid = 'public.watch_upgrades'::regclass) THEN
		ALTER TABLE "watch_upgrades" ADD CONSTRAINT "watch_upgrades_track_id_watch_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."watch_tracks"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'watch_upgrades_old_book_id_books_id_fk' AND conrelid = 'public.watch_upgrades'::regclass) THEN
		ALTER TABLE "watch_upgrades" ADD CONSTRAINT "watch_upgrades_old_book_id_books_id_fk" FOREIGN KEY ("old_book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'watch_upgrades_new_book_id_books_id_fk' AND conrelid = 'public.watch_upgrades'::regclass) THEN
		ALTER TABLE "watch_upgrades" ADD CONSTRAINT "watch_upgrades_new_book_id_books_id_fk" FOREIGN KEY ("new_book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'watches_user_id_users_id_fk' AND conrelid = 'public.watches'::regclass) THEN
		ALTER TABLE "watches" ADD CONSTRAINT "watches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'watches_series_id_book_series_id_fk' AND conrelid = 'public.watches'::regclass) THEN
		ALTER TABLE "watches" ADD CONSTRAINT "watches_series_id_book_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."book_series"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'watches_volume_id_series_volumes_id_fk' AND conrelid = 'public.watches'::regclass) THEN
		ALTER TABLE "watches" ADD CONSTRAINT "watches_volume_id_series_volumes_id_fk" FOREIGN KEY ("volume_id") REFERENCES "public"."series_volumes"("id") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "series_follow_prompts_user_series_book_uidx" ON "series_follow_prompts" USING btree ("user_id","series_id","book_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "series_match_queue_pair_uidx" ON "series_match_queue" USING btree ("volume_id","book_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "series_match_queue_status_idx" ON "series_match_queue" USING btree ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "series_reading_orders_user_series_idx" ON "series_reading_orders" USING btree ("user_id","series_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "series_volume_books_book_idx" ON "series_volume_books" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "series_volumes_series_idx" ON "series_volumes" USING btree ("series_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "series_volumes_series_hardcover_uidx" ON "series_volumes" USING btree ("series_id","hardcover_book_id") WHERE "series_volumes"."hardcover_book_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "series_volumes_release_idx" ON "series_volumes" USING btree ("release_date");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "watch_events_dedupe_uidx" ON "watch_events" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "watch_events_watch_idx" ON "watch_events" USING btree ("watch_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "watch_seen_releases_track_key_uidx" ON "watch_seen_releases" USING btree ("track_id","release_key");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "watch_tracks_watch_kind_uidx" ON "watch_tracks" USING btree ("watch_id","media_kind");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "watch_tracks_next_search_idx" ON "watch_tracks" USING btree ("state","next_search_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "watch_upgrades_user_status_idx" ON "watch_upgrades" USING btree ("user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "watch_upgrades_old_new_uidx" ON "watch_upgrades" USING btree ("old_book_id","new_book_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "watches_user_idx" ON "watches" USING btree ("user_id","kind");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "watches_parent_idx" ON "watches" USING btree ("parent_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "watches_user_series_uidx" ON "watches" USING btree ("user_id","series_id") WHERE "watches"."kind" = 'series' and "watches"."stopped_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "watches_user_author_uidx" ON "watches" USING btree ("user_id","hardcover_author_id") WHERE "watches"."kind" = 'author' and "watches"."stopped_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "watches_user_hc_book_uidx" ON "watches" USING btree ("user_id","hardcover_book_id") WHERE "watches"."kind" = 'book' and "watches"."hardcover_book_id" is not null and "watches"."stopped_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "watches_user_volume_uidx" ON "watches" USING btree ("user_id","volume_id") WHERE "watches"."kind" = 'book' and "watches"."volume_id" is not null and "watches"."stopped_at" is null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "book_series_hardcover_idx" ON "book_series" USING btree ("hardcover_series_id");