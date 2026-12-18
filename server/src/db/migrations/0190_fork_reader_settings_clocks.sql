CREATE TABLE "reader_default_clocks" (
	"user_id" integer NOT NULL,
	"format_group" varchar(10) NOT NULL,
	"reset_at" bigint,
	"key_times" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "reader_default_clocks_user_id_format_group_pk" PRIMARY KEY("user_id","format_group"),
	CONSTRAINT "reader_default_clocks_format_group_chk" CHECK ("reader_default_clocks"."format_group" in ('epub', 'pdf', 'cbx', 'audio'))
);
--> statement-breakpoint
CREATE TABLE "reader_preference_clocks" (
	"user_id" integer NOT NULL,
	"book_file_id" integer NOT NULL,
	"reset_at" bigint,
	"key_times" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "reader_preference_clocks_user_id_book_file_id_pk" PRIMARY KEY("user_id","book_file_id")
);
--> statement-breakpoint
ALTER TABLE "reader_default_clocks" ADD CONSTRAINT "reader_default_clocks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reader_preference_clocks" ADD CONSTRAINT "reader_preference_clocks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reader_preference_clocks" ADD CONSTRAINT "reader_preference_clocks_book_file_id_book_files_id_fk" FOREIGN KEY ("book_file_id") REFERENCES "public"."book_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reader_preference_clocks_book_file_id_idx" ON "reader_preference_clocks" USING btree ("book_file_id");