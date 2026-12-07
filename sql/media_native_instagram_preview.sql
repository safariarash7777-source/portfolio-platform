-- Install only on the isolated Preview data destination. Phase 10 supplies content_hub.
BEGIN;

ALTER TABLE public.content_hub ADD COLUMN IF NOT EXISTS instagram_source_id text;
ALTER TABLE public.content_hub DROP CONSTRAINT IF EXISTS content_hub_native_instagram_check;
ALTER TABLE public.content_hub ADD CONSTRAINT content_hub_native_instagram_check CHECK (
  instagram_source_id IS NULL OR (
    platform = 'instagram'
    AND instagram_source_id ~ '^[0-9]{1,32}$'
    AND content_url ~ '^https://www\.instagram\.com/(p|reel)/[A-Za-z0-9_-]+/$'
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS content_hub_native_instagram_media
  ON public.content_hub(instagram_source_id) WHERE instagram_source_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.append_instagram_feed(p_entries jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE inserted integer;
BEGIN
  IF jsonb_typeof(p_entries) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'invalid_feed'; END IF;
  IF jsonb_array_length(p_entries) NOT BETWEEN 1 AND 24 THEN RAISE EXCEPTION 'invalid_batch'; END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_entries) AS entry
    WHERE coalesce(entry->>'sourceId', '') !~ '^[0-9]{1,32}$'
      OR jsonb_typeof(entry->'sourceId') IS DISTINCT FROM 'string'
      OR coalesce(entry->>'url', '') !~ '^https://www\.instagram\.com/(p|reel)/[A-Za-z0-9_-]+/$'
      OR coalesce(entry->>'publishedAt', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$'
      OR (entry->>'publishedAt')::timestamptz > now()
      OR jsonb_typeof(entry->'title') IS DISTINCT FROM 'string'
  ) THEN RAISE EXCEPTION 'invalid_entry'; END IF;

  INSERT INTO public.content_hub(platform, kind, content_url, title, description, published_at, instagram_source_id)
  SELECT 'instagram', CASE WHEN entry->>'url' LIKE 'https://www.instagram.com/reel/%' THEN 'reel' ELSE 'post' END,
    entry->>'url', nullif(left(entry->>'title', 250), ''), nullif(entry->>'title', ''),
    (entry->>'publishedAt')::timestamptz, entry->>'sourceId'
  FROM jsonb_array_elements(p_entries) AS entry
  ON CONFLICT (instagram_source_id) WHERE instagram_source_id IS NOT NULL DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  RETURN inserted;
END;
$$;
REVOKE ALL ON FUNCTION public.append_instagram_feed(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.append_instagram_feed(jsonb) TO service_role;

COMMIT;
