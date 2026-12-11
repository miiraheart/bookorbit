CREATE TABLE IF NOT EXISTS "discover_book_levels" (
	"book_id" integer PRIMARY KEY NOT NULL,
	"cefr" varchar(4) NOT NULL,
	"unknown_per_page" real,
	"n95" integer,
	"pages_est" integer,
	"genres" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"measured_at" timestamp with time zone,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "discover_book_levels" ADD CONSTRAINT "discover_book_levels_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
