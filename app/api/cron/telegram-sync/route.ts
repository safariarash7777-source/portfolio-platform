import { NextRequest, NextResponse } from "next/server";
import { runTelegramFeedSync } from "@/lib/telegram-sync";
import { runWithLedger } from "@/lib/cron/ledger";
import { createCronLedgerStore, currentDeploymentSha } from "@/lib/cron/store";
import { tryCreateContentSyncClient } from "@/lib/supabase/content-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/cron/telegram-sync — همگام‌سازیِ هابِ محتوا با فیدِ عمومیِ کانال.
// با CRON_SECRET محافظت می‌شود (اعتبارسنجی پیش از هر خواندن/نوشتن). منطقِ واقعی
// در lib/telegram-sync است تا با دکمهٔ دستیِ ادمین مشترک باشد. append-only.
export async function GET(req: NextRequest) {
  const secrets = [process.env.CRON_SECRET, process.env.TELEGRAM_SYNC_RUNNER_SECRET];
  const auth = req.headers.get("authorization");
  if (!secrets.some(secret => secret && auth === `Bearer ${secret}`)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  // `P2-G2-012`: هر اجرا ثبت می‌شود — حتی وقتی `inserted=0`.
  // چرا لازم بود: این job فقط وقتی در `content_hub` درج می‌کند که پستِ تازه‌ای
  // باشد. پس «ردیفِ تازه نیست» یعنی «کانال ساکت بوده» **یا** «سه روز است اجرا
  // نشده» — و آن دو از بیرون یکسان به‌نظر می‌رسیدند.
  const { result, ledgerRecorded, runId } = await runWithLedger({
    store: createCronLedgerStore(tryCreateContentSyncClient(), "CONTENT_SYNC_SERVICE_ROLE_KEY"),
    jobKey: "telegram-sync",
    deploymentSha: currentDeploymentSha(),
    job: async () => {
      const r = await runTelegramFeedSync();
      return {
        outcome: {
          ok: r.ok,
          processedCount: r.inserted,
          errorCode: r.ok ? null : (r.reason ?? "sync_failed"),
          // پیامِ خامِ این job می‌تواند URLِ فید داشته باشد؛ `sanitizeErrorSummary`
          // آن را پاک می‌کند. اینجا فقط کدِ کوتاه پاس داده می‌شود.
          rawError: r.ok ? null : (r.reason ?? null),
        },
        value: r,
      };
    },
  });

  // runWithLedger records an unexpected job exception and returns no value.
  // Keep the failure and its ledger receipt visible instead of throwing a 500.
  if (!result) {
    return NextResponse.json({ ok: false, reason: "unhandled_exception", ledgerRecorded, runId }, { status: 502 });
  }
  return NextResponse.json({ ...result, ledgerRecorded, runId }, { status: result.ok ? 200 : 502 });
}
