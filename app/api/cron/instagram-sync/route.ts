import { NextRequest, NextResponse } from "next/server";
import { runWithLedger } from "@/lib/cron/ledger";
import { createCronLedgerStore, currentDeploymentSha } from "@/lib/cron/store";
import { fundamentalReadPair } from "@/lib/fundamental/read-config.server";
import { readOfficialInstagram } from "@/lib/media/instagram-official.server";
import { tryCreateContentSyncClient } from "@/lib/supabase/content-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (process.env.VERCEL_ENV !== "preview") return NextResponse.json({ ok: false }, { status: 404 });
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const preview = fundamentalReadPair({
    FUNDAMENTAL_READ_URL: process.env.MEDIA_PUBLIC_READ_URL,
    FUNDAMENTAL_READ_ANON_KEY: process.env.MEDIA_PUBLIC_READ_ANON_KEY,
  });
  if (!preview || preview.url !== process.env.NEXT_PUBLIC_SUPABASE_URL) {
    return NextResponse.json({ ok: false, reason: "instagram_preview_binding_unavailable" }, { status: 503 });
  }
  const client = tryCreateContentSyncClient();
  if (!client) return NextResponse.json({ ok: false, reason: "instagram_writer_unavailable" }, { status: 503 });

  const { result, runId, ledgerRecorded } = await runWithLedger({
    jobKey: "instagram-sync",
    store: createCronLedgerStore(client, "CONTENT_SYNC_SERVICE_ROLE_KEY"),
    deploymentSha: currentDeploymentSha(),
    job: async () => {
      const posts = await readOfficialInstagram();
      const size = posts?.length ?? 0;
      const response = size ? await client.rpc("append_instagram_feed", { p_entries: posts }) : null;
      const data = response?.data;
      const storageFailed = response && (response.error || typeof data !== "number" || !Number.isInteger(data) || data < 0 || data > size);
      let reason = null;
      if (!posts) reason = "instagram_source_unavailable";
      else if (storageFailed) reason = "instagram_storage_unconfirmed";
      const inserted = !reason && typeof data === "number" ? data : 0;
      return {
        outcome: { ok: !reason, processedCount: inserted, errorCode: reason, rawError: reason },
        value: { ok: !reason, found: size, inserted, reason },
      };
    },
  });
  const value = result ?? { ok: false, reason: "unhandled_exception" };
  return NextResponse.json({ ...value, runId, ledgerRecorded }, { status: value.ok ? 200 : 502 });
}
