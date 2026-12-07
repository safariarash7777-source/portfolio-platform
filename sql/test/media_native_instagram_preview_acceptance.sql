-- Run only against an isolated database after media_native_instagram_preview.sql.
BEGIN;

DO $$
BEGIN
  IF has_function_privilege('anon', 'public.append_instagram_feed(jsonb)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.append_instagram_feed(jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'public archive roles must not execute the writer';
  END IF;
END;
$$;

SET LOCAL ROLE service_role;
DO $$
DECLARE
  post jsonb := '{
    "sourceId":"9999999999123456789",
    "url":"https://www.instagram.com/reel/SyntheticReceipt/",
    "title":"Synthetic caption",
    "publishedAt":"2025-01-02T03:04:05.000Z"
  }'::jsonb;
BEGIN
  IF public.append_instagram_feed(jsonb_build_array(post, post)) <> 1 THEN
    RAISE EXCEPTION 'duplicate source ID within a batch did not resolve idempotently';
  END IF;
  IF public.append_instagram_feed(jsonb_build_array(post)) <> 0 THEN
    RAISE EXCEPTION 'a repeated batch inserted a duplicate source ID';
  END IF;
  BEGIN
    PERFORM public.append_instagram_feed(jsonb_build_array(post || '{"sourceId":"9999999999123456788","url":"https://unrelated.example.test/reel/other/"}'::jsonb));
    RAISE EXCEPTION 'an unrelated source URL was accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'invalid_entry' THEN RAISE; END IF;
  END;
END;
$$;

SET LOCAL ROLE anon;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.content_hub
    WHERE platform = 'instagram' AND kind = 'reel' AND instagram_source_id = '9999999999123456789'
      AND published_at = '2025-01-02T03:04:05Z'::timestamptz AND created_at >= published_at
      AND content_url = 'https://www.instagram.com/reel/SyntheticReceipt/'
  ) THEN RAISE EXCEPTION 'source ID, permalink, publication and receipt time did not reach the public reader'; END IF;
END;
$$;

ROLLBACK;
