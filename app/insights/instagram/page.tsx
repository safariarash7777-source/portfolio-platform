import Link from "next/link";
import { formatJalali } from "@/lib/format";
import { readPublicMedia } from "@/lib/media/public-read.server";
import { instagramPermalink, readOfficialInstagram } from "@/lib/media/instagram-official.server";
import styles from "./instagram.module.css";

export const dynamic = "force-dynamic";
interface ArchivePost {
  url: string;
  title: string;
  sourceId?: string;
  publishedAt?: string | null;
}

export default async function InstagramArchive() {
  const official = await readOfficialInstagram();
  const posts: ArchivePost[] = official ?? (await readPublicMedia(undefined, "instagram")).items.flatMap(item => {
    const url = item.platform === "instagram" && instagramPermalink(item.content_url);
    return url ? [{ url, title: item.title ?? "", publishedAt: item.published_at }] : [];
  });
  return <main className={styles.archive} dir="rtl">
    <Link href="/insights">بازگشت به رسانه‌ها</Link>
    <h1>اینستاگرام آرش صفری</h1>
    <a href="https://www.instagram.com/arash_safariiiiiii/" target="_blank" rel="noopener noreferrer" dir="ltr">@arash_safariiiiiii</a>
    {official === null && <p>دریافت تازه از اینستاگرام در دسترس نیست. مطالب ذخیره‌شده را می‌بینید.</p>}
    <section className={styles.grid}>{posts.map(post => <article key={post.url} data-source-id={post.sourceId}>
      <iframe loading="lazy" src={post.url+"embed/"} title={post.title.slice(0,100) || "پست اینستاگرام آرش صفری"} allowFullScreen />
      {post.publishedAt && <p>انتشار: <time dateTime={post.publishedAt}>{formatJalali(post.publishedAt)}</time></p>}
      <a href={post.url} target="_blank" rel="noopener noreferrer">مشاهدهٔ پست در اینستاگرام</a>
    </article>)}</section>
  </main>;
}
