CREATE TABLE "word_anki_sync" (
	"word_id" integer PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"anki_note_id" bigint,
	"pushed_hash" varchar(64) NOT NULL,
	"pushed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "word_anki_sync" ADD CONSTRAINT "word_anki_sync_word_id_words_id_fk" FOREIGN KEY ("word_id") REFERENCES "public"."words"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "word_anki_sync" ADD CONSTRAINT "word_anki_sync_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;