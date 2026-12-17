CREATE TABLE "goodreads_pace" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"paused_until" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goodreads_pace_single_row_chk" CHECK ("goodreads_pace"."id" = 1)
);
