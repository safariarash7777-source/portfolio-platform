import { SaxesParser } from "saxes";
import { sourcePublishedAt } from "../telegram-feed";

const channelIdPattern = /^UC[A-Za-z0-9_-]{22}$/;
const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
const atom = "http://www.w3.org/2005/Atom";
const yt = "http://www.youtube.com/xml/schemas/2015";
export const OFFICIAL_YOUTUBE_CHANNEL = "UCDjcoEJbl3HzDdtmxcwTywg";

export interface YoutubeEntry { videoId: string; publishedAt: string; title: string }

export function youtubeFeedEntries(xml: string, channel: string, now = Date.now()): YoutubeEntry[] {
  if (!channelIdPattern.test(channel) || Buffer.byteLength(xml) > 1024 * 1024) throw Error("invalid_youtube_feed");
  const rows = new Map<string, YoutubeEntry>();
  const stack: { name: string; ns: string; text: string }[] = [];
  let feedId = "", entry: Record<string, string> | null = null;
  const parser = new SaxesParser({ xmlns: true });
  parser.on("doctype", () => { throw Error("unexpected_feed_doctype"); });
  parser.on("opentag", tag => {
    stack.push({ name: tag.local, ns: tag.uri, text: "" });
    if (stack.length === 1 && (tag.local !== "feed" || tag.uri !== atom)) throw Error("invalid_youtube_feed");
    if (stack.length === 2 && tag.uri === atom && tag.local === "entry") entry = {};
  });
  const append = (value: string) => { if (stack.length) stack[stack.length - 1].text += value; };
  parser.on("text", append);
  parser.on("cdata", append);
  parser.on("closetag", () => {
    const field = stack.pop()!;
    const value = field.text.trim();
    if (stack.length === 1 && field.ns === yt && field.name === "channelId") feedId = value;
    if (stack.length === 2 && entry && ((field.ns === yt && ["channelId", "videoId"].includes(field.name))
      || (field.ns === atom && ["title", "published"].includes(field.name)))) {
      if (field.name in entry) throw Error("ambiguous_youtube_entry");
      entry[field.name] = value;
    }
    if (stack.length === 1 && field.ns === atom && field.name === "entry" && entry) {
      const publishedAt = sourcePublishedAt(entry.published ?? null);
      if (entry.channelId !== channel || !videoIdPattern.test(entry.videoId ?? "") || !publishedAt
        || Date.parse(publishedAt) > now || !entry.title?.trim() || entry.title.length > 500) throw Error("invalid_youtube_entry");
      rows.set(entry.videoId, { videoId: entry.videoId, title: entry.title, publishedAt });
      entry = null;
    }
  });
  parser.write(xml).close();
  if ((feedId !== channel && feedId !== channel.slice(2)) || !rows.size || rows.size > 50) throw Error("invalid_youtube_feed");
  return [...rows.values()];
}

async function sourceText(url: string, budget: number, transport: typeof fetch) {
  const response = await transport(url, { signal: AbortSignal.timeout(7000), redirect: "error", cache: "no-store" });
  if (!response.ok || !response.body) throw Error("youtube_source_unavailable");
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > budget) throw Error("youtube_source_too_large");
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  return Buffer.concat(chunks).toString("utf8");
}

export async function fetchOfficialYoutubeFeed(channel: string, transport: typeof fetch = fetch) {
  if (channel !== OFFICIAL_YOUTUBE_CHANNEL) throw Error("official_channel_unverified");
  const feedUrl = "https://www.youtube.com/feeds/videos.xml?channel_id=" + channel;
  return youtubeFeedEntries(await sourceText(feedUrl, 1024 * 1024, transport), channel);
}
