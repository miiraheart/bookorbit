CREATE TABLE "companion_positions" (
	"user_id" integer NOT NULL,
	"book_id" integer NOT NULL,
	"text_key" varchar(64) NOT NULL,
	"override_s" smallint,
	"override_whole" boolean DEFAULT false NOT NULL,
	"override_set_at" timestamp with time zone DEFAULT now() NOT NULL,
	"override_status" varchar(20),
	CONSTRAINT "companion_positions_user_id_book_id_pk" PRIMARY KEY("user_id","book_id"),
	CONSTRAINT "companion_positions_override_chk" CHECK (("companion_positions"."override_s" is null) = "companion_positions"."override_whole"),
	CONSTRAINT "companion_positions_override_s_chk" CHECK ("companion_positions"."override_s" is null or "companion_positions"."override_s" >= 0)
);
--> statement-breakpoint
ALTER TABLE "companion_positions" ADD CONSTRAINT "companion_positions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companion_positions" ADD CONSTRAINT "companion_positions_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "companion_positions_book_id_idx" ON "companion_positions" USING btree ("book_id");