-- Native YouTube rows only. Existing manual/Telegram data and permissions are preserved.
BEGIN;
ALTER TABLE public.content_hub DROP CONSTRAINT IF EXISTS content_hub_platform_check;
ALTER TABLE public.content_hub ADD CONSTRAINT content_hub_platform_check
 CHECK (platform IN ('telegram','instagram','twitter','youtube'));
ALTER TABLE public.content_hub ADD COLUMN IF NOT EXISTS youtube_channel_id text;
ALTER TABLE public.content_hub DROP CONSTRAINT IF EXISTS content_hub_native_youtube_check;
ALTER TABLE public.content_hub ADD CONSTRAINT content_hub_native_youtube_check
 CHECK (platform <> 'youtube' OR (youtube_channel_id IS NOT NULL AND youtube_channel_id = 'UCDjcoEJbl3HzDdtmxcwTywg'
 AND kind = 'video' AND content_url ~ '^https://www\.youtube\.com/watch\?v=[A-Za-z0-9_-]{11}$'));
CREATE UNIQUE INDEX IF NOT EXISTS content_hub_native_youtube_video
 ON public.content_hub(content_url) WHERE platform = 'youtube';

CREATE OR REPLACE FUNCTION public.append_youtube_feed(p_channel text, p_entries jsonb) RETURNS integer
 LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE n integer;
BEGIN
 IF p_channel IS DISTINCT FROM 'UCDjcoEJbl3HzDdtmxcwTywg' OR jsonb_typeof(p_entries) IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'invalid_feed'; END IF;
 IF jsonb_array_length(p_entries) NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'invalid_batch'; END IF;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_entries) AS x
    WHERE coalesce(x->>'videoId','') !~ '^[A-Za-z0-9_-]{11}$' OR length(trim(coalesce(x->>'title',''))) NOT BETWEEN 1 AND 500
    OR x->>'publishedAt' IS NULL OR (x->>'publishedAt')::timestamptz > now()) THEN RAISE EXCEPTION 'invalid_entry'; END IF;
 INSERT INTO public.content_hub(platform,kind,content_url,title,published_at,youtube_channel_id)
 SELECT 'youtube','video','https://www.youtube.com/watch?v='||(x->>'videoId'),x->>'title',(x->>'publishedAt')::timestamptz,p_channel
 FROM jsonb_array_elements(p_entries) AS x
 ON CONFLICT (content_url) WHERE platform='youtube' DO NOTHING;
 GET DIAGNOSTICS n = ROW_COUNT;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.append_youtube_feed(text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.append_youtube_feed(text,jsonb) TO service_role;
COMMIT;
