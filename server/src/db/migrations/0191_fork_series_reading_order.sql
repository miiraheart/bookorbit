CREATE TABLE "series_reading_order" (
	"user_id" integer NOT NULL,
	"series_id" integer NOT NULL,
	"position" varchar(20) NOT NULL,
	"read_after" varchar(20),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "series_reading_order_user_id_series_id_position_pk" PRIMARY KEY("user_id","series_id","position"),
	CONSTRAINT "series_reading_order_position_format_chk" CHECK ("series_reading_order"."position" ~ '^[0-9]+([.][0-9]+)?$'),
	CONSTRAINT "series_reading_order_read_after_format_chk" CHECK ("series_reading_order"."read_after" is null or "series_reading_order"."read_after" ~ '^[0-9]+([.][0-9]+)?$'),
	CONSTRAINT "series_reading_order_not_self_chk" CHECK ("series_reading_order"."read_after" is null or "series_reading_order"."read_after" <> "series_reading_order"."position")
);
--> statement-breakpoint
ALTER TABLE "series_reading_order" ADD CONSTRAINT "series_reading_order_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "series_reading_order" ADD CONSTRAINT "series_reading_order_series_id_book_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."book_series"("id") ON DELETE cascade ON UPDATE no action;