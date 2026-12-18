CREATE TABLE "reader_custom_theme_sets" (
	"user_id" integer PRIMARY KEY NOT NULL,
	"imported_at" bigint,
	"next_position" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reader_custom_themes" (
	"user_id" integer NOT NULL,
	"theme_id" varchar(32) NOT NULL,
	"name" varchar(40) NOT NULL,
	"bg" varchar(7) NOT NULL,
	"fg" varchar(7) NOT NULL,
	"link" varchar(7) NOT NULL,
	"highlight" varchar(7) NOT NULL,
	"position" integer NOT NULL,
	"changed_at" bigint NOT NULL,
	"deleted_at" bigint,
	CONSTRAINT "reader_custom_themes_user_id_theme_id_pk" PRIMARY KEY("user_id","theme_id"),
	CONSTRAINT "reader_custom_themes_theme_id_chk" CHECK ("reader_custom_themes"."theme_id" ~ '^[a-z0-9-]{1,32}$'),
	CONSTRAINT "reader_custom_themes_name_chk" CHECK (char_length(btrim("reader_custom_themes"."name")) between 1 and 40),
	CONSTRAINT "reader_custom_themes_colours_chk" CHECK ("reader_custom_themes"."bg" ~ '^#[0-9a-f]{6}$' and "reader_custom_themes"."fg" ~ '^#[0-9a-f]{6}$' and "reader_custom_themes"."link" ~ '^#[0-9a-f]{6}$' and "reader_custom_themes"."highlight" ~ '^#[0-9a-f]{6}$')
);
--> statement-breakpoint
ALTER TABLE "reader_custom_theme_sets" ADD CONSTRAINT "reader_custom_theme_sets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reader_custom_themes" ADD CONSTRAINT "reader_custom_themes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;