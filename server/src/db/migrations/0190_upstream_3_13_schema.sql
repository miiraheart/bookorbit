DROP INDEX "book_series_normalized_name_uidx";--> statement-breakpoint
DROP INDEX "book_series_memberships_series_order_book_idx";--> statement-breakpoint
DROP INDEX "bm_series_id_order_book_id_idx";--> statement-breakpoint
DROP INDEX "bm_series_order_sort_idx";--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN "kind" varchar(12) DEFAULT 'books' NOT NULL;--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN "issue_naming" jsonb;--> statement-breakpoint
ALTER TABLE "book_series_memberships" ADD COLUMN "series_order_date" date;--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "published_date_precision" varchar(5);--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "issue_end_date" date;--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "issue_number_end" varchar(20);--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "issue_label" varchar(200);--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "issue_special" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "series_order_date" date;--> statement-breakpoint
ALTER TABLE "bookmarks" ADD COLUMN "page_index" integer;--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD COLUMN "cawpile_variant" varchar(20);--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD COLUMN "cawpile_c" smallint;--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD COLUMN "cawpile_a" smallint;--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD COLUMN "cawpile_w" smallint;--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD COLUMN "cawpile_p" smallint;--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD COLUMN "cawpile_i" smallint;--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD COLUMN "cawpile_l" smallint;--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD COLUMN "cawpile_e" smallint;--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD COLUMN "cawpile_score_tenths" smallint GENERATED ALWAYS AS (round((cawpile_c + cawpile_a + cawpile_w + cawpile_p + cawpile_i + cawpile_l + cawpile_e) * 10 / 7.0)::smallint) STORED;--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD COLUMN "cawpile_variant" varchar(20);--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD COLUMN "cawpile_c" smallint;--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD COLUMN "cawpile_a" smallint;--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD COLUMN "cawpile_w" smallint;--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD COLUMN "cawpile_p" smallint;--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD COLUMN "cawpile_i" smallint;--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD COLUMN "cawpile_l" smallint;--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD COLUMN "cawpile_e" smallint;--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD COLUMN "cawpile_score_tenths" smallint GENERATED ALWAYS AS (round((cawpile_c + cawpile_a + cawpile_w + cawpile_p + cawpile_i + cawpile_l + cawpile_e) * 10 / 7.0)::smallint) STORED;--> statement-breakpoint
ALTER TABLE "book_file_chapters" ADD COLUMN "extractor_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "read_aloud_jobs" ADD COLUMN "audio_source_map" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX "book_series_normalized_name_kind_uidx" ON "book_series" USING btree ("normalized_name","kind");--> statement-breakpoint
CREATE INDEX "book_series_kind_idx" ON "book_series" USING btree ("kind") WHERE "book_series"."kind" <> 'books';--> statement-breakpoint
CREATE INDEX "book_series_memberships_series_order_date_idx" ON "book_series_memberships" USING btree ("series_id","series_order_date","book_id") WHERE "book_series_memberships"."series_order_date" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "bookmarks_user_book_file_page_uidx" ON "bookmarks" USING btree ("user_id","book_id","book_file_id","page_index") WHERE "bookmarks"."page_index" is not null and "bookmarks"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "book_series_memberships_series_order_book_idx" ON "book_series_memberships" USING btree ("series_id",(CASE WHEN "series_unit" IN ('chapter', 'issue') THEN 1 WHEN "series_unit" IS NULL AND "series_index" IS NULL THEN 2 ELSE 0 END),"series_order_date",(ARRAY[split_part("series_volume_index", '.', 1)::numeric, CASE WHEN "series_volume_index" IS NULL THEN NULL WHEN strpos("series_volume_index", '.') = 0 THEN -1::numeric ELSE split_part("series_volume_index", '.', 2)::numeric END]),(CASE WHEN "series_index" IS NULL THEN NULL ELSE ARRAY[split_part("series_index", '.', 1)::numeric, CASE WHEN strpos("series_index", '.') = 0 THEN -1::numeric ELSE split_part("series_index", '.', 2)::numeric END] END),"series_index" COLLATE "C","book_id");--> statement-breakpoint
CREATE INDEX "bm_series_id_order_book_id_idx" ON "book_metadata" USING btree ("series_id",(CASE WHEN "series_unit" IN ('chapter', 'issue') THEN 1 WHEN "series_unit" IS NULL AND "series_index" IS NULL THEN 2 ELSE 0 END),"series_order_date",(ARRAY[split_part("series_volume_index", '.', 1)::numeric, CASE WHEN "series_volume_index" IS NULL THEN NULL WHEN strpos("series_volume_index", '.') = 0 THEN -1::numeric ELSE split_part("series_volume_index", '.', 2)::numeric END]),(CASE WHEN "series_index" IS NULL THEN NULL ELSE ARRAY[split_part("series_index", '.', 1)::numeric, CASE WHEN strpos("series_index", '.') = 0 THEN -1::numeric ELSE split_part("series_index", '.', 2)::numeric END] END),"series_index" COLLATE "C","book_id");--> statement-breakpoint
CREATE INDEX "bm_series_order_sort_idx" ON "book_metadata" USING btree ((CASE WHEN "series_unit" IN ('chapter', 'issue') THEN 1 WHEN "series_unit" IS NULL AND "series_index" IS NULL THEN 2 ELSE 0 END),"series_order_date",(ARRAY[split_part("series_volume_index", '.', 1)::numeric, CASE WHEN "series_volume_index" IS NULL THEN NULL WHEN strpos("series_volume_index", '.') = 0 THEN -1::numeric ELSE split_part("series_volume_index", '.', 2)::numeric END]),(CASE WHEN "series_index" IS NULL THEN NULL ELSE ARRAY[split_part("series_index", '.', 1)::numeric, CASE WHEN strpos("series_index", '.') = 0 THEN -1::numeric ELSE split_part("series_index", '.', 2)::numeric END] END),"series_index" COLLATE "C","book_id");--> statement-breakpoint
ALTER TABLE "book_series" ADD CONSTRAINT "book_series_kind_chk" CHECK ("book_series"."kind" in ('books', 'periodical'));--> statement-breakpoint
ALTER TABLE "book_metadata" ADD CONSTRAINT "book_metadata_published_date_precision_chk" CHECK ("book_metadata"."published_date_precision" is null or "book_metadata"."published_date_precision" in ('day', 'month', 'year'));--> statement-breakpoint
ALTER TABLE "book_metadata" ADD CONSTRAINT "book_metadata_issue_number_end_format_chk" CHECK ("book_metadata"."issue_number_end" is null or "book_metadata"."issue_number_end" ~ '^[0-9]+([.][0-9]+)?$');--> statement-breakpoint
ALTER TABLE "bookmarks" ADD CONSTRAINT "bookmarks_page_index_chk" CHECK ("bookmarks"."page_index" is null or ("bookmarks"."page_index" >= 0 and "bookmarks"."cfi" is null and "bookmarks"."position_seconds" is null));--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD CONSTRAINT "reading_attempts_cawpile_variant_chk" CHECK ("reading_attempts"."cawpile_variant" is null or "reading_attempts"."cawpile_variant" in ('fiction', 'nonfiction'));--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD CONSTRAINT "reading_attempts_cawpile_complete_chk" CHECK (num_nulls("reading_attempts"."cawpile_variant", "reading_attempts"."cawpile_c", "reading_attempts"."cawpile_a", "reading_attempts"."cawpile_w", "reading_attempts"."cawpile_p", "reading_attempts"."cawpile_i", "reading_attempts"."cawpile_l", "reading_attempts"."cawpile_e") in (0, 8));--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD CONSTRAINT "reading_attempts_cawpile_range_chk" CHECK (least("reading_attempts"."cawpile_c", "reading_attempts"."cawpile_a", "reading_attempts"."cawpile_w", "reading_attempts"."cawpile_p", "reading_attempts"."cawpile_i", "reading_attempts"."cawpile_l", "reading_attempts"."cawpile_e") >= 1 and greatest("reading_attempts"."cawpile_c", "reading_attempts"."cawpile_a", "reading_attempts"."cawpile_w", "reading_attempts"."cawpile_p", "reading_attempts"."cawpile_i", "reading_attempts"."cawpile_l", "reading_attempts"."cawpile_e") <= 10);--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD CONSTRAINT "user_book_ratings_cawpile_variant_chk" CHECK ("user_book_ratings"."cawpile_variant" is null or "user_book_ratings"."cawpile_variant" in ('fiction', 'nonfiction'));--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD CONSTRAINT "user_book_ratings_cawpile_complete_chk" CHECK (num_nulls("user_book_ratings"."cawpile_variant", "user_book_ratings"."cawpile_c", "user_book_ratings"."cawpile_a", "user_book_ratings"."cawpile_w", "user_book_ratings"."cawpile_p", "user_book_ratings"."cawpile_i", "user_book_ratings"."cawpile_l", "user_book_ratings"."cawpile_e") in (0, 8));--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD CONSTRAINT "user_book_ratings_cawpile_range_chk" CHECK (least("user_book_ratings"."cawpile_c", "user_book_ratings"."cawpile_a", "user_book_ratings"."cawpile_w", "user_book_ratings"."cawpile_p", "user_book_ratings"."cawpile_i", "user_book_ratings"."cawpile_l", "user_book_ratings"."cawpile_e") >= 1 and greatest("user_book_ratings"."cawpile_c", "user_book_ratings"."cawpile_a", "user_book_ratings"."cawpile_w", "user_book_ratings"."cawpile_p", "user_book_ratings"."cawpile_i", "user_book_ratings"."cawpile_l", "user_book_ratings"."cawpile_e") <= 10);