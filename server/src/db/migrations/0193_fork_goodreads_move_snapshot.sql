-- Goodreads shelves move from the one JSON row per user in user_preferences (category 'goodreads-shelves')
-- into goodreads_sources, goodreads_items and goodreads_item_books. The JSON rows are left untouched until
-- the cron script is retired, so the previous image still reads them after a rollback. Every insert skips
-- what is already there, so running this twice changes nothing.
-- Snapshots from before sources existed hold her own shelves only: they become the 'me' source, as
-- GoodreadsService.load() treated them. A source without a stored baseline takes its oldest item's
-- first-seen time, again as load() did.
CREATE FUNCTION pg_temp.goodreads_ts(value text) RETURNS timestamptz LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  RETURN value::timestamptz;
EXCEPTION WHEN others THEN
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE FUNCTION pg_temp.goodreads_date(value text) RETURNS date LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF value !~ '^\d{4}-\d{2}-\d{2}' THEN
    RETURN NULL;
  END IF;
  RETURN left(value, 10)::date;
EXCEPTION WHEN others THEN
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TEMP TABLE goodreads_move_items AS
SELECT
  up.user_id,
  coalesce(nullif(item ->> 'source', ''), 'me') AS slug,
  left(item ->> 'key', 64) AS item_key,
  left(nullif(item ->> 'goodreadsId', ''), 64) AS goodreads_id,
  left(coalesce(item ->> 'title', ''), 500) AS title,
  ARRAY(SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(item -> 'authors') = 'array' THEN item -> 'authors' ELSE '[]'::jsonb END)) AS authors,
  CASE WHEN (item ->> 'rating') ~ '^[1-5]$' THEN (item ->> 'rating')::smallint END AS rating,
  left(nullif(item ->> 'isbn13', ''), 20) AS isbn13,
  left(nullif(item ->> 'coverUrl', ''), 2048) AS cover_url,
  pg_temp.goodreads_date(item ->> 'readAt') AS read_at,
  ARRAY(SELECT DISTINCT jsonb_array_elements_text(CASE WHEN jsonb_typeof(item -> 'shelves') = 'array' THEN item -> 'shelves' ELSE '[]'::jsonb END)) AS shelves,
  CASE WHEN jsonb_typeof(item -> 'bookIds') = 'array' THEN item -> 'bookIds' ELSE '[]'::jsonb END AS book_ids,
  coalesce(pg_temp.goodreads_ts(item ->> 'firstSeenAt'), pg_temp.goodreads_ts(up.data ->> 'lastSyncedAt'), 'epoch'::timestamptz) AS first_seen_at
FROM user_preferences up
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(up.data -> 'items') = 'array' THEN up.data -> 'items' ELSE '[]'::jsonb END) AS item
WHERE up.category = 'goodreads-shelves' AND coalesce(item ->> 'key', '') <> '';
--> statement-breakpoint
INSERT INTO goodreads_sources (
  user_id, slug, kind, ref, name, name_locked, own, sync_engine, reading_state_mode,
  baseline_at, last_synced_at, previous_synced_at, last_error_message, last_error_at, sync_requested_at, added_at
)
SELECT
  up.user_id,
  left(source ->> 'id', 64),
  CASE WHEN source ->> 'kind' = 'list' THEN 'list' ELSE 'user' END,
  left(nullif(source ->> 'ref', ''), 32),
  left(coalesce(nullif(source ->> 'name', ''), source ->> 'id'), 120),
  coalesce((source ->> 'nameLocked')::boolean, false),
  coalesce((source ->> 'own')::boolean, source ->> 'id' = 'me'),
  'script',
  CASE WHEN coalesce((source ->> 'own')::boolean, source ->> 'id' = 'me') THEN 'on' ELSE 'off' END,
  CASE
    WHEN source ? 'baselineAt' THEN pg_temp.goodreads_ts(source ->> 'baselineAt')
    ELSE (SELECT min(m.first_seen_at) FROM goodreads_move_items m WHERE m.user_id = up.user_id AND m.slug = source ->> 'id')
  END,
  pg_temp.goodreads_ts(source ->> 'lastSyncedAt'),
  pg_temp.goodreads_ts(source ->> 'previousSyncedAt'),
  left(nullif(source ->> 'lastError', ''), 500),
  CASE WHEN nullif(source ->> 'lastError', '') IS NOT NULL THEN up.updated_at END,
  CASE WHEN coalesce((source ->> 'own')::boolean, source ->> 'id' = 'me') THEN pg_temp.goodreads_ts(up.data ->> 'syncRequestedAt') END,
  coalesce(pg_temp.goodreads_ts(source ->> 'addedAt'), up.updated_at)
FROM user_preferences up
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(up.data -> 'sources') = 'array' THEN up.data -> 'sources' ELSE '[]'::jsonb END) AS source
WHERE up.category = 'goodreads-shelves' AND coalesce(source ->> 'id', '') <> ''
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO goodreads_sources (user_id, slug, kind, name, own, sync_engine, reading_state_mode, baseline_at, last_synced_at, sync_requested_at, added_at)
SELECT
  up.user_id,
  'me',
  'user',
  'My shelves',
  true,
  'script',
  'on',
  (SELECT min(m.first_seen_at) FROM goodreads_move_items m WHERE m.user_id = up.user_id AND m.slug = 'me'),
  CASE WHEN EXISTS (SELECT 1 FROM goodreads_move_items m WHERE m.user_id = up.user_id) THEN pg_temp.goodreads_ts(up.data ->> 'lastSyncedAt') END,
  pg_temp.goodreads_ts(up.data ->> 'syncRequestedAt'),
  coalesce(pg_temp.goodreads_ts(up.data ->> 'lastSyncedAt'), up.updated_at)
FROM user_preferences up
WHERE up.category = 'goodreads-shelves'
  AND NOT EXISTS (SELECT 1 FROM goodreads_sources s WHERE s.user_id = up.user_id AND s.own)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO goodreads_items (
  source_id, user_id, item_key, goodreads_id, title, authors, search_text, rating, isbn13, cover_url, read_at, shelves, first_seen_at, last_seen_at
)
SELECT DISTINCT ON (s.id, m.item_key)
  s.id, m.user_id, m.item_key, m.goodreads_id, m.title, m.authors,
  trim(m.title || ' ' || array_to_string(m.authors, ' ')),
  m.rating, m.isbn13, m.cover_url, m.read_at, m.shelves, m.first_seen_at, coalesce(s.last_synced_at, m.first_seen_at)
FROM goodreads_move_items m
JOIN goodreads_sources s ON s.user_id = m.user_id AND s.slug = m.slug
ORDER BY s.id, m.item_key, m.first_seen_at
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO goodreads_item_books (item_id, book_id)
SELECT DISTINCT i.id, b.id
FROM goodreads_move_items m
JOIN goodreads_sources s ON s.user_id = m.user_id AND s.slug = m.slug
JOIN goodreads_items i ON i.source_id = s.id AND i.item_key = m.item_key
CROSS JOIN LATERAL jsonb_array_elements_text(m.book_ids) AS book_id
JOIN books b ON book_id ~ '^\d{1,9}$' AND b.id = book_id::integer
ON CONFLICT DO NOTHING;
--> statement-breakpoint
DROP TABLE goodreads_move_items;
--> statement-breakpoint
DROP FUNCTION pg_temp.goodreads_date(text);
--> statement-breakpoint
DROP FUNCTION pg_temp.goodreads_ts(text);
