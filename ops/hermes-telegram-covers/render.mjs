import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { telegramCover } from "./telegram-cover.mjs";

const directory = process.env.STATE_DIRECTORY;
if (!directory) throw Error("missing output directory");
let input = "";
for await (const chunk of process.stdin) input += chunk;
const rows = JSON.parse(input);
await mkdir(directory, { recursive: true });
let written = 0;
for (const row of rows) {
  if (!/^https:\/\/t\.me\/(?:s\/)?arashsafariiiiiiii\/\d+\/?$/i.test(row.content_url) || !/^[a-f0-9-]{36}$/i.test(row.id)) continue;
  const path = join(directory, row.id + ".svg");
  const svg = telegramCover(row);
  let current;
  try { current = await readFile(path, "utf8"); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  if (current === svg) continue;
  await writeFile(path + ".tmp", svg, { mode: 0o640 });
  await rename(path + ".tmp", path);
  written++;
}
console.log(JSON.stringify({ checked: rows.length, written }));
