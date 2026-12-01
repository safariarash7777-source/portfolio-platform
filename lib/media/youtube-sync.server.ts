import "server-only";
import { tryCreateContentSyncClient } from "../supabase/content-sync";
import { fetchOfficialYoutubeFeed } from "./youtube-feed";

export async function runYoutubeFeedSync(channel: string) {
  try {
    const entries = await fetchOfficialYoutubeFeed(channel);
    const client = tryCreateContentSyncClient();
    if (!client) return { ok: false, reason: "youtube_writer_unavailable" };
    const { data, error } = await client.rpc("append_youtube_feed", { p_channel: channel, p_entries: entries });
    if (error || !Number.isInteger(data)) return { ok: false, reason: "youtube_storage_unconfirmed" };
    return { ok: true, found: entries.length, inserted: Number(data) };
  } catch { return { ok: false, reason: "youtube_feed_unverified" }; }
}
