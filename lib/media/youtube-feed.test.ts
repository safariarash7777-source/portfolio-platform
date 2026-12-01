import { test } from "node:test";
import assert from "node:assert/strict";
import { youtubeFeedEntries, fetchOfficialYoutubeFeed, OFFICIAL_YOUTUBE_CHANNEL } from "./youtube-feed";
import { mediaTopics } from "./archive-filters";
import { uniqueMedia } from "./presentation";
import { reviewMediaDraft } from "../../scripts/agents/media-draft-review";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const channel = OFFICIAL_YOUTUBE_CHANNEL, id = "video123456";
const atom = `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015"><yt:channelId>${channel}</yt:channelId><entry><yt:channelId>${channel}</yt:channelId><yt:videoId>${id}</yt:videoId><title>One &amp; two</title><published>2025-01-02T03:04:05Z</published></entry></feed>`;
test("feed verifies channel identity, metadata namespaces, original timestamp, future exclusion and XML boundaries", () => {
  assert.deepEqual(youtubeFeedEntries(atom,channel), [{videoId:id,title:"One & two",publishedAt:"2025-01-02T03:04:05.000Z"}]);
  for (const xml of [atom.replace(channel,"wrong"),atom.replace("<yt:videoId>","<videoId>").replace("</yt:videoId>","</videoId>"),atom.replace("2025-01-02","9999-01-02"),"<!DOCTYPE feed>"+atom]) {
    assert.throws(() => youtubeFeedEntries(xml,channel));
  }
});
test("only the verified publisher ID is fetched from the official fixed RSS endpoint", async () => {
  const feedUrl = "https://www.youtube.com/feeds/videos.xml?channel_id=" + channel, reads: string[] = [];
  const entries = await fetchOfficialYoutubeFeed(channel, async (url, opts) => {
    reads.push(String(url)); assert.equal(opts?.redirect,"error");
    return new Response(atom.replace(channel,channel.slice(2)));
  });
  assert.equal(entries.length, 1); assert.deepEqual(reads,[feedUrl]);
  await assert.rejects(() => fetchOfficialYoutubeFeed("UC" + "b".repeat(22), async () => { throw Error("unexpected fetch"); }), /unverified/);
});
test("hashtags come from the original text; a URL-only cross-post yields to native video while its commentary remains", () => {
  assert.deepEqual(mediaTopics({title:"دلار #طلا",description:"#طلا و #بازار_سرمایه"}), ["طلا","بازار_سرمایه"]);
  const base = {id:"1", title:"Title", description:null, published_at:null, kind:"video" as const};
  const native = {...base, platform:"youtube" as const,content_url:"https://www.youtube.com/watch?v="+id};
  const share = {...base,id:"2",platform:"telegram" as const,content_url:"https://t.me/arashsafariiiiiiii/1",title:"https://youtu.be/"+id};
  const commentary = {...share,id:"3",content_url:"https://t.me/arashsafariiiiiiii/2",description:"نظر من"};
  assert.deepEqual(uniqueMedia([share,native,commentary]).map(item=>item.id),["1","3"]);
  assert.deepEqual(uniqueMedia([share,commentary]).map(item=>item.id),["2","3"]);
});
test("the private review reservation precedes inference and prevents repeated or concurrent calls", async () => {
  const dir=await mkdtemp(join(tmpdir(),"media-review-test-"));
  const packet={source_url:"https://t.me/arashsafariiiiiiii/3271",shared_url:"https://youtu.be/ehQH-glIqGM",platform:"telegram",title_fa:"عنوان"};
  let calls=0;
  try {
    let entered!:()=>void, finish!:()=>void;
    const began = new Promise<void>(r=>entered=r), pause = new Promise<void>(r=>finish=r);
    const generate=async()=>{calls++;entered();await pause;return packet;};
    const first=reviewMediaDraft(packet,dir,generate);await began;
    await assert.rejects(()=>reviewMediaDraft(packet,dir,generate),/pending/);
    finish();assert.equal((await first).status,"stored");
    assert.equal((await reviewMediaDraft(packet,dir,generate)).status,"unchanged");
    assert.equal(calls,1);assert.equal((await readdir(dir)).length,1);
  } finally {await rm(dir,{recursive:true,force:true});}
});
