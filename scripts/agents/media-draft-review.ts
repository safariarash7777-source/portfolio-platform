import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { sourceUrl } from "../../lib/media/presentation";

export interface DraftSource { platform: string; source_url: string; shared_url: string }
export interface MediaDraft extends DraftSource { title_fa: string }

function canonicalSource(input: DraftSource) {
  const source = sourceUrl(input.source_url), shared = sourceUrl(input.shared_url);
  if (input.platform !== "telegram" || !source || !/^https:\/\/t\.me\/arashsafariiiiiiii\/\d+$/.test(source)
    || !shared?.startsWith("https://www.youtube.com/watch?v=")) throw Error("invalid media source");
  return { source, shared };
}

/** The reservation precedes inference. Interrupted reservations require review. */
export async function reviewMediaDraft(input: DraftSource, directory: string, generate: () => Promise<MediaDraft>, expectedTitle?: string) {
  const { source, shared } = canonicalSource(input);
  const targetDir = resolve(directory), key = createHash("sha256").update(source).digest("hex");
  await mkdir(targetDir, { mode: 0o700, recursive: true });
  const target = join(targetDir, key + ".json"), lock = join(targetDir, key + ".pending");
  const existing = async () => {
    try {
      const row = JSON.parse(await readFile(target, "utf8"));
      if (row.status !== "draft" || row.source !== source || row.shared !== shared || row.platform !== "telegram"
        || typeof row.title !== "string" || !row.title.trim() || (expectedTitle !== undefined && row.title !== expectedTitle)) throw Error("stored source differs; review required");
      return row;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  };
  if (await existing()) return { status: "unchanged", key };
  try { await writeFile(lock, JSON.stringify({ source, shared }), { flag: "wx", mode: 0o600 }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      if (await existing()) return { status: "unchanged", key };
      throw Error("media draft pending; inspect before retry");
    }
    throw error;
  }
  if (await existing()) { await unlink(lock); return { status: "unchanged", key }; }
  const draft = await generate(), verified = canonicalSource(draft);
  if (verified.source !== source || verified.shared !== shared || typeof draft.title_fa !== "string"
    || !draft.title_fa.trim() || draft.title_fa.length > 500) throw Error("invalid media draft");
  const record = JSON.stringify({ status: "draft", platform: "telegram", source, shared, title: draft.title_fa.trim() }) + "\n";
  const temp = join(targetDir, randomUUID() + ".tmp");
  await writeFile(temp, record, { flag: "wx", mode: 0o600 });
  try { await link(temp, target); } finally { await unlink(temp); }
  if (await readFile(target, "utf8") !== record) throw Error("draft readback failed");
  await unlink(lock);
  return { status: "stored", key };
}
