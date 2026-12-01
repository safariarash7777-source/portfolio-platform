/** Store a reviewed Hermes media draft locally. No network, scheduler, or publication. */
import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { sourceUrl } from "../../lib/media/presentation";

async function main() {
  const [input, directory] = process.argv.slice(2);
  if (!input || !directory || process.argv.length !== 4) throw Error("expected input JSON and private review directory");
  const draft = JSON.parse(await readFile(input, "utf8").then(text => text.replace(/^\uFEFF/, "")));
  const source = typeof draft.source_url === "string" ? sourceUrl(draft.source_url) : null;
  const shared = typeof draft.shared_url === "string" ? sourceUrl(draft.shared_url) : null;
  if (draft.platform !== "telegram" || !source || !/^https:\/\/t\.me\/arashsafariiiiiiii\/\d+$/.test(source)
    || !shared?.startsWith("https://www.youtube.com/watch?v=") || typeof draft.title_fa !== "string"
    || !draft.title_fa.trim() || draft.title_fa.length > 500) throw Error("invalid media draft");
  const targetDir = resolve(directory);
  await mkdir(targetDir, { mode: 0o700, recursive: true });
  const key = createHash("sha256").update(source).digest("hex");
  const target = join(targetDir, key + ".json");
  const temp = join(targetDir, randomUUID() + ".tmp");
  const record = JSON.stringify({ status: "draft", platform: "telegram", source, shared, title: draft.title_fa.trim() }) + "\n";
  await writeFile(temp, record, { flag: "wx", mode: 0o600 });
  try {
    try {
      await link(temp, target);
      console.log(JSON.stringify({ status: "stored", key }));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (await readFile(target, "utf8") !== record) throw Error("source already has a different draft; review required");
      console.log(JSON.stringify({ status: "unchanged", key }));
    }
  } finally { await unlink(temp); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
