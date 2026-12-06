import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

const started = new Date();
const receipt = {
  invocationId: process.env.INVOCATION_ID,
  startedAt: started.toISOString(),
  uid: process.getuid(),
};

try {
  // Leave the daily Vercel run at 03:00 UTC its own window.
  if (started.getUTCHours() === 3 && started.getUTCMinutes() < 15) {
    receipt.result = "reserved-vercel-window";
  } else {
    const credential = join(process.env.CREDENTIALS_DIRECTORY, "cron-secret");
    const secret = (await readFile(credential, "utf8")).trim();
    if (!secret) throw new Error("empty credential");

    const response = await fetch("https://arashsafari.org/api/cron/telegram-sync", {
      headers: { Authorization: "Bearer " + secret },
      redirect: "error",
      signal: AbortSignal.timeout(80_000),
    });
    receipt.httpStatus = response.status;
    const result = await response.json();
    receipt.runId = typeof result.runId === "string" ? result.runId : null;
    receipt.found = Number.isSafeInteger(result.found) ? result.found : null;
    receipt.inserted = Number.isSafeInteger(result.inserted) ? result.inserted : null;
    receipt.ledgerRecorded = result.ledgerRecorded === true;
    receipt.result = response.ok && result.ok === true && receipt.ledgerRecorded && receipt.runId
      ? "success" : "unconfirmed";
    if (receipt.result !== "success") process.exitCode = 1;
  }
} catch {
  receipt.result = "unconfirmed";
  process.exitCode = 1;
}

receipt.finishedAt = new Date().toISOString();
const path = join(process.env.STATE_DIRECTORY, "latest.json");
const temporary = path + ".tmp";
const output = JSON.stringify(receipt) + "\n";
await writeFile(temporary, output, { mode: 0o600 });
await rename(temporary, path);
process.stdout.write(output);
