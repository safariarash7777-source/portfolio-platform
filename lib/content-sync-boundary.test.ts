import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

function load(source: string, imports: Record<string, unknown>, env: Record<string, string>, globals: Record<string, unknown> = {}) {
  const taskModule = { exports: {} as Record<string, (...args: never[]) => unknown> };
  runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    module: taskModule, exports: taskModule.exports,
    require: (name: string) => {
      if (!(name in imports)) throw new Error(`Unexpected dependency: ${name}`);
      return imports[name];
    },
    process: { env }, ...globals,
  });
  return taskModule.exports;
}

test("content sync cannot silently use the shared service-role key", () => {
  const source = readFileSync(new URL("./supabase/content-sync.ts", import.meta.url), "utf8");
  const calls: Array<{ url: string; key: string; options: unknown }> = [];
  const imports = {
    "server-only": {},
    "@supabase/supabase-js": {
      createClient: (url: string, key: string, options: unknown) => {
        calls.push({ url, key, options });
        return { marker: "content-client" };
      },
    },
  };
  const sharedOnly = load(source, imports, {
    NEXT_PUBLIC_SUPABASE_URL: "https://database.example.invalid",
    SUPABASE_SERVICE_ROLE_KEY: "example-shared-key",
  });
  assert.equal(sharedOnly.tryCreateContentSyncClient(), null);
  assert.equal(calls.length, 0);

  const dedicated = load(source, imports, {
    NEXT_PUBLIC_SUPABASE_URL: "https://database.example.invalid",
    CONTENT_SYNC_SERVICE_ROLE_KEY: "example-content-key",
  });
  assert.deepEqual(dedicated.tryCreateContentSyncClient(), { marker: "content-client" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://database.example.invalid");
  assert.equal(calls[0].key, "example-content-key");
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].options)), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
});

type JsonResult = { status: number; body: Record<string, unknown> };

function cronRoute(options: { ledgerRecorded: boolean; runId: string | null; syncOk: boolean; unexpectedFailure?: boolean; youtube?: boolean }) {
  const source = readFileSync(new URL("../app/api/cron/telegram-sync/route.ts", import.meta.url), "utf8");
  const dedicatedClient = { marker: "dedicated" };
  let clientCalls = 0;
  let youtubeCalls = 0;
  let jobCalls = 0;
  let ledgerArgs: unknown[] | null = null;
  let syncContext: unknown;
  const exports = load(source, {
    "next/server": { NextResponse: { json: (body: Record<string, unknown>, init?: { status: number }): JsonResult =>
      ({ status: init?.status ?? 200, body }) } },
    "@/lib/media/youtube-sync.server": { runYoutubeFeedSync: async () => { youtubeCalls++; return { ok: true, found: 2, inserted: 0 }; } },
    "@/lib/telegram-sync": { runTelegramFeedSync: async (context: unknown) => {
      syncContext = context;
      jobCalls++;
      return { ok: options.syncOk, found: 2, inserted: options.syncOk ? 1 : 0,
        ...(!options.syncOk ? { reason: "feed_unreachable" } : {}) };
    } },
    "@/lib/cron/store": { createCronLedgerStore: (...args: unknown[]) => {
      ledgerArgs = args;
      return { marker: "ledger" };
    }, currentDeploymentSha: () => "synthetic-sha" },
    "@/lib/supabase/content-sync": { tryCreateContentSyncClient: () => {
      clientCalls++;
      return dedicatedClient;
    } },
    "@/lib/cron/ledger": { runWithLedger: async (args: {
      job: (id: string | null) => Promise<{ value: unknown }>;
    }) => {
      if (options.unexpectedFailure) {
        return { result: undefined, ledgerRecorded: options.ledgerRecorded, runId: options.runId };
      }
      const { value } = await args.job(options.runId);
      return { result: value, ledgerRecorded: options.ledgerRecorded, runId: options.runId };
    } },
  }, {
    CRON_SECRET: "example-cron-secret",
    TELEGRAM_SYNC_RUNNER_SECRET: "example-telegram-secret",
    ...(options.youtube ? { MEDIA_YOUTUBE_CHANNEL_ID: "UCDjcoEJbl3HzDdtmxcwTywg" } : {}),
  });
  return {
    get: exports.GET as (request: { headers: { get: () => string | null } }) => Promise<JsonResult>,
    get clientCalls() { return clientCalls; },
    get jobCalls() { return jobCalls; },
    get youtubeCalls() { return youtubeCalls; },
    get ledgerArgs() { return ledgerArgs; },
    get syncContext() { return syncContext; },
    dedicatedClient,
  };
}

test("cron authenticates before client creation and reports whether its ledger was recorded", async () => {
  const route = cronRoute({ ledgerRecorded: true, runId: "synthetic-run", syncOk: true });
  assert.equal((await route.get({ headers: { get: () => "wrong" } })).status, 401);
  assert.equal(route.clientCalls, 0);
  assert.equal(route.jobCalls, 0);

  const success = await route.get({ headers: { get: () => "Bearer example-cron-secret" } });
  assert.equal(success.status, 200);
  assert.equal(success.body.ok, true);
  assert.equal(success.body.ledgerRecorded, true);
  assert.equal(success.body.runId, "synthetic-run");
  assert.equal(route.clientCalls, 1);
  assert.equal(route.jobCalls, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(route.syncContext)), { runId: "synthetic-run", caller: "cron" });
  assert.equal(route.ledgerArgs?.[0], route.dedicatedClient);
  assert.equal(route.ledgerArgs?.[1], "CONTENT_SYNC_SERVICE_ROLE_KEY");
});

test("a successful sync does not pretend an unrecorded ledger is healthy", async () => {
  const route = cronRoute({ ledgerRecorded: false, runId: null, syncOk: true });
  const response = await route.get({ headers: { get: () => "Bearer example-cron-secret" } });
  assert.equal(response.status, 200);
  assert.equal(response.body.ledgerRecorded, false);
  assert.equal(response.body.runId, null);
});

test("a failed sync reports its failure and ledger receipt separately", async () => {
  const route = cronRoute({ ledgerRecorded: true, runId: "synthetic-failed-run", syncOk: false });
  const response = await route.get({ headers: { get: () => "Bearer example-cron-secret" } });
  assert.equal(response.status, 502);
  assert.equal(response.body.reason, "feed_unreachable");
  assert.equal(response.body.ledgerRecorded, true);
  assert.equal(response.body.runId, "synthetic-failed-run");
});

test("an unexpected job exception stays a bounded failure with its ledger receipt", async () => {
  const route = cronRoute({ ledgerRecorded: true, runId: "synthetic-exception-run",
    syncOk: false, unexpectedFailure: true });
  const response = await route.get({ headers: { get: () => "Bearer example-cron-secret" } });
  assert.equal(response.status, 502);
  assert.equal(response.body.ok, false);
  assert.equal(response.body.reason, "unhandled_exception");
  assert.equal(response.body.ledgerRecorded, true);
  assert.equal(response.body.runId, "synthetic-exception-run");
});

test("the existing authenticated schedule runs the optional YouTube adapter only after authorization", async () => {
  const route = cronRoute({ ledgerRecorded: true, runId: "run", syncOk: true, youtube: true });
  assert.equal((await route.get({ headers: { get: () => "wrong" } })).status, 401);
  assert.equal(route.youtubeCalls, 0);
  const result = await route.get({ headers: { get: () => "Bearer example-cron-secret" } });
  assert.equal(result.status, 200);
  assert.equal(route.youtubeCalls, 1);
});

test("the scoped Telegram scheduler can import Telegram but cannot start the YouTube job", async () => {
  const route = cronRoute({ ledgerRecorded: true, runId: "telegram-run", syncOk: true, youtube: true });
  const response = await route.get({ headers: { get: () => "Bearer example-telegram-secret" } });
  assert.equal(response.status, 200);
  assert.equal(response.body.ledgerRecorded, true);
  assert.equal(response.body.runId, "telegram-run");
  assert.deepEqual(JSON.parse(JSON.stringify(route.syncContext)), { runId: "telegram-run", caller: "telegram-runner" });
  assert.equal(route.jobCalls, 1);
  assert.equal(route.youtubeCalls, 0);
  assert.equal(route.clientCalls, 1);
  assert.equal(Object.hasOwn(response.body, "youtube"), false);
});


test("Telegram audit links an inserted row and its two timestamps to its own cron run", async () => {
  const url = "https://t.me/arashsafariiiiiiii/34";
  const row = { id: "stored-id", content_url: url, published_at: "2026-12-01T10:00:00Z", created_at: "2026-12-01T10:15:00Z" };
  let audit: unknown;
  const client = {
    from(table: string) {
      if (table === "audit_log") return { insert: async (record: { after: unknown }) => { audit = record.after; return {}; } };
      assert.equal(table, "content_hub");
      return {
        select: () => ({ in: async () => ({ data: [], error: null }) }),
        insert: () => ({ select: async (columns: string) => {
          assert.equal(columns, "id,content_url,published_at,created_at");
          return { data: [row], error: null };
        } }),
      };
    },
  };
  const entry = { messageId: 34, url, kind: "post", text: "Public title", publishedAt: row.published_at };
  const exports = load(readFileSync(new URL("./telegram-sync.ts", import.meta.url), "utf8"), {
    "server-only": {},
    "@/lib/supabase/content-sync": { tryCreateContentSyncClient: () => client },
    "@/lib/telegram-feed": { parseChannelFeed: () => [entry], datedFeedPosts: () => ({ eligible: [entry], skippedUndated: 0 }), freshFeedPosts: () => [entry] },
  }, {}, { fetch: async () => ({ ok: true, text: async () => "" }) });
  const sync = exports.runTelegramFeedSync as (context: { runId: string; caller: string }) => Promise<{ inserted: number }>;
  assert.equal((await sync({ runId: "run-34", caller: "telegram-runner" })).inserted, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(audit)), {
    source: "telegram_feed", channel: "arashsafariiiiiiii", found: 1, inserted: 1, skippedUndated: 0,
    caller: "telegram-runner", cron_run_id: "run-34", items: [row],
  });
});
