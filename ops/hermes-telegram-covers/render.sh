#!/bin/bash
set -euo pipefail
/usr/bin/docker exec -i compact-current-db psql -XqAt -v ON_ERROR_STOP=1 -U postgres -d postgres <<'SQL' | /opt/node22-compact/bin/node /usr/local/lib/portfolio-telegram-covers/render.mjs
BEGIN READ ONLY;
SET LOCAL ROLE anon;
SELECT coalesce(json_agg(p),'[]'::json) FROM (
 SELECT id, content_url, left(title,250) AS title, left(description,250) AS description, published_at
 FROM public.content_hub WHERE platform='telegram' AND published_at<=now() AND deleted_at IS NULL
 ORDER BY published_at DESC
) p;
COMMIT;
SQL
