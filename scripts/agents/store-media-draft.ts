import { readFile } from "node:fs/promises";
import { reviewMediaDraft } from "./media-draft-review";

async function main() {
  const [input, directory] = process.argv.slice(2);
  if (!input || !directory || process.argv.length !== 4) throw Error("expected input JSON and private review directory");
  const draft = JSON.parse((await readFile(input, "utf8")).replace(/^\uFEFF/, ""));
  if (typeof draft.title_fa !== "string" || !draft.title_fa.trim() || draft.title_fa.length > 500) throw Error("invalid media draft");
  console.log(JSON.stringify(await reviewMediaDraft(draft, directory, async () => draft, draft.title_fa.trim())));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
