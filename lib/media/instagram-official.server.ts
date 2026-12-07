import "server-only";
import { sourcePublishedAt } from "../telegram-feed";

const username = "arash_safariiiiiii";
interface OfficialInstagramPost {
  url: string;
  title: string;
  sourceId: string;
  publishedAt: string;
}

export function instagramPermalink(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !["www.instagram.com","instagram.com"].includes(url.hostname) || url.username || url.password || url.port) return null;
    const match = /^\/(p|reel)\/([A-Za-z0-9_-]+)\/?$/.exec(url.pathname);
    return match ? "https://www.instagram.com/" + match[1] + "/" + match[2] + "/" : null;
  } catch { return null; }
}

export async function readOfficialInstagram(): Promise<OfficialInstagramPost[] | null> {
  const token = process.env.INSTAGRAM_MEDIA_READ_TOKEN;
  if (!token) return null;
  const get = async (path: string) => {
    const response = await fetch("https://graph.instagram.com/v27.0/" + path, {
      headers: { Authorization: "Bearer " + token }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw Error("media_read_unavailable");
    return response.json();
  };
  try {
    const identity = await get("me?fields=user_id,username");
    if (identity.username !== username || !/^\d+$/.test(String(identity.user_id))) return null;
    const result = await get(identity.user_id + "/media?fields=id,permalink,caption,timestamp&limit=24");
    if (!Array.isArray(result.data)) return null;
    const posts = result.data.flatMap((row: { id?: unknown; permalink?: unknown; caption?: unknown; timestamp?: unknown } | null) => {
      const sourceId = row?.id;
      const url = instagramPermalink(row?.permalink);
      // Meta can return a UTC offset without the colon used in the public archive.
      const timestamp = typeof row?.timestamp === "string" ? row.timestamp.replace(/([+-]\d{2})(\d{2})$/, "$1:$2") : null;
      const publishedAt = sourcePublishedAt(timestamp);
      if (typeof sourceId !== "string" || !/^\d{1,32}$/.test(sourceId) || !url || !publishedAt || Date.parse(publishedAt) > Date.now()) return [];
      return [{ url, title: typeof row?.caption === "string" ? row.caption : "", sourceId, publishedAt }];
    });
    return posts.length || !result.data.length ? posts : null;
  } catch { return null; }
}
