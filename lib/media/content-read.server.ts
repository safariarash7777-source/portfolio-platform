import "server-only";
import { fundamentalReadPair } from "../fundamental/read-config.server";
import { withDeadline } from "../deadline";
import { isKind, isPlatform, type ContentItem } from "../content-hub";

interface ContentReadResult { data: ContentItem[] | null; error: unknown }
type LegacyRead = (signal: AbortSignal) => PromiseLike<ContentReadResult>;
export type ArchiveSource = "instagram" | "telegram" | "twitter" | "youtube" | "shared-youtube";
// Fixed predicate; never interpolate caller input into a PostgREST expression.
export const sharedYoutubeFilter = "title.ilike.*youtu.be/*,description.ilike.*youtu.be/*,title.ilike.*youtube.com/*,description.ilike.*youtube.com/*";
interface ContentReadOptions {
  environment?: Readonly<Record<string, string | undefined>>;
  contentId?: string;
  source?: ArchiveSource;
  instagramSourceIds?: boolean;
}
const projection = "id,platform,kind,content_url,title,description,published_at,created_at";

function contentRows(value: unknown): ContentItem[] | null {
  if (!Array.isArray(value) || value.length > 60) return null;
  const nullableText = (field: unknown) => field === null || typeof field === "string";
  if (!value.every(row => row !== null && typeof row === "object"
    && typeof row.id === "string" && typeof row.platform === "string" && typeof row.kind === "string"
    && typeof row.content_url === "string" && nullableText(row.title) && nullableText(row.description)
    && typeof row.published_at === "string")) return null;
  // Keep the page's existing platform/kind filter. No inferred dates or content.
  return value.flatMap(row => isPlatform(row.platform) && isKind(row.kind) ? [{
    id: row.id, platform: row.platform, kind: row.kind, content_url: row.content_url,
    title: row.title, description: row.description, published_at: row.published_at,
    ...(row.platform === "instagram" && typeof row.instagram_source_id === "string" && /^\d{1,32}$/.test(row.instagram_source_id)
      ? { instagram_source_id: row.instagram_source_id } : {}),
    ...(typeof row.created_at === "string" && Number.isFinite(Date.parse(row.created_at)) ? { stored_at: row.created_at } : {}),
  }] : []);
}

/** The optional binding affects Preview public content only. Outside Preview or
 * with no override, the unchanged session/RLS query keeps its four-second bound.
 * In Preview an explicitly invalid binding or failed public read never falls back.
 */
export async function readMediaContent(legacyRead: LegacyRead, options?: ContentReadOptions): Promise<ContentReadResult> {
  const failed: ContentReadResult = { data: null, error: true };
  if (options?.contentId !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(options.contentId)) return failed;
  let pair: ReturnType<typeof fundamentalReadPair>;
  try {
    // Direct field access is deliberate: build-time env replacement must see it.
    const environment = options?.environment ?? Object.freeze({
      VERCEL_ENV: process.env.VERCEL_ENV,
      MEDIA_PUBLIC_READ_URL: process.env.MEDIA_PUBLIC_READ_URL,
      MEDIA_PUBLIC_READ_ANON_KEY: process.env.MEDIA_PUBLIC_READ_ANON_KEY,
      FUNDAMENTAL_READ_URL: process.env.FUNDAMENTAL_READ_URL,
      FUNDAMENTAL_READ_ANON_KEY: process.env.FUNDAMENTAL_READ_ANON_KEY,
    });
    const mediaOverride = environment.MEDIA_PUBLIC_READ_URL !== undefined || environment.MEDIA_PUBLIC_READ_ANON_KEY !== undefined;
    const captured = Object.freeze({
      VERCEL_ENV: environment.VERCEL_ENV,
      FUNDAMENTAL_READ_URL: mediaOverride ? environment.MEDIA_PUBLIC_READ_URL : environment.FUNDAMENTAL_READ_URL,
      FUNDAMENTAL_READ_ANON_KEY: mediaOverride ? environment.MEDIA_PUBLIC_READ_ANON_KEY : environment.FUNDAMENTAL_READ_ANON_KEY,
    });
    if (captured.VERCEL_ENV !== "preview" || (captured.FUNDAMENTAL_READ_URL === undefined && captured.FUNDAMENTAL_READ_ANON_KEY === undefined)) {
      return await withDeadline(signal => Promise.resolve(legacyRead(signal)), 4000).catch(() => failed);
    }
    pair = fundamentalReadPair(captured);
  } catch { return failed; }
  if (!pair) return failed;
  const selected = Object.freeze({ ...pair });
  return withDeadline(async signal => {
    if (selected.expiresAt <= Date.now() / 1000) return failed;
    const select = options?.source === "instagram" && options.instagramSourceIds ? projection + ",instagram_source_id" : projection;
    const query = new URLSearchParams({
      select, deleted_at: "is.null", published_at: "not.is.null",
      order: "published_at.desc", limit: options?.contentId ? "1" : "60",
    });
    if (options?.source === "shared-youtube") {
      query.set("platform", "eq.telegram");
      query.set("or", "(" + sharedYoutubeFilter + ")");
    } else if (options?.source) query.set("platform", "eq." + options.source);
    if (options?.contentId) query.set("id", `eq.${options.contentId}`);
    const response = await fetch(`${selected.url}/rest/v1/content_hub?${query}`, {
      method: "GET", headers: { apikey: selected.anon, Authorization: `Bearer ${selected.anon}` },
      cache: "no-store", credentials: "omit", redirect: "error", signal,
    });
    if (!response.ok) return failed;
    const data = contentRows(await response.json());
    return data === null ? failed : { data, error: null };
  }, 4000).catch(() => failed);
}
