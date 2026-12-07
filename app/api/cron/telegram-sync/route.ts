import { NextRequest, NextResponse } from "next/server";
import { runTelegramFeedSync } from "@/lib/telegram-sync";
import { runWithLedger } from "@/lib/cron/ledger";
import { runYoutubeFeedSync } from "@/lib/media/youtube-sync.server";
import { createCronLedgerStore, currentDeploymentSha } from "@/lib/cron/store";
import { tryCreateContentSyncClient } from "@/lib/supabase/content-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/cron/telegram-sync — همگام‌سازیِ هابِ محتوا با فیدِ عمومیِ کانال.
// با CRON_SECRET محافظت می‌شود (اعتبارسنجی پیش از هر خواندن/نوشتن). منطقِ واقعی
// در lib/telegram-sync است تا با دکمهٔ دستیِ ادمین مشترک باشد. append-only.
export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;
  const telegramSecret = process.env.TELEGRAM_SYNC_RUNNER_SECRET;
  const scheduledRequest = !!cronSecret && auth === `Bearer ${cronSecret}`;
  const telegramRequest = !!telegramSecret && auth === `Bearer ${telegramSecret}`;
  if (!scheduledRequest && !telegramRequest) {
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
    job: async (runId) => {
      const r = await runTelegramFeedSync({ runId, caller: scheduledRequest ? "cron" : "telegram-runner" });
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
  const telegram = result ?? { ok: false, reason: "unhandled_exception" };
  const channel = scheduledRequest ? process.env.MEDIA_YOUTUBE_CHANNEL_ID : undefined;
  if (!channel) return NextResponse.json({ ...telegram, ledgerRecorded, runId }, { status: telegram.ok ? 200 : 502 });
  const youtube = await runWithLedger({
    store: createCronLedgerStore(tryCreateContentSyncClient(), "CONTENT_SYNC_SERVICE_ROLE_KEY"),
    jobKey: "youtube-sync", deploymentSha: currentDeploymentSha(),
    job: async () => {
      const feed = await runYoutubeFeedSync(channel);
      return { value: feed, outcome: { ok: feed.ok, processedCount: feed.inserted ?? 0, errorCode: feed.reason ?? null, rawError: feed.reason ?? null } };
    },
  });
  const ok = telegram.ok && !!youtube.result?.ok;
  return NextResponse.json({ ...telegram, ok, ledgerRecorded, runId, youtube }, { status: ok ? 200 : 502 });
}
