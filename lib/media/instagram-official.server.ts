import "server-only";

const username = "arash_safariiiiiii";
export function instagramPermalink(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !["www.instagram.com","instagram.com"].includes(url.hostname) || url.username || url.password || url.port) return null;
    const match = /^\/(p|reel)\/([A-Za-z0-9_-]+)\/?$/.exec(url.pathname);
    return match ? "https://www.instagram.com/" + match[1] + "/" + match[2] + "/" : null;
  } catch { return null; }
}

export async function readOfficialInstagram() {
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
    const result = await get(identity.user_id + "/media?fields=permalink,caption,timestamp&limit=24");
    if (!Array.isArray(result.data)) return null;
    return result.data.flatMap((row: {permalink?: string; caption?: string}) => {
      const url = instagramPermalink(row.permalink);
      return url ? [{url, title: typeof row.caption === "string" ? row.caption : ""}] : [];
    }) as {url:string; title:string}[];
  } catch { return null; }
}
