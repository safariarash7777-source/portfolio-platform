import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { runWithLedger, type CronLedgerStore } from "./cron/ledger";

function load(source: string, imports: Record<string, unknown>, env: Record<string, string>) {
  const taskModule = { exports: {} as Record<string, (...args: never[]) => unknown> };
  runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    module: taskModule, exports: taskModule.exports,
    require: (name: string) => {
      if (!(name in imports)) throw new Error(`Unexpected dependency: ${name}`);
      return imports[name];
    },
    process: { env },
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
  const exports = load(source, {
    "next/server": { NextResponse: { json: (body: Record<string, unknown>, init?: { status: number }): JsonResult =>
      ({ status: init?.status ?? 200, body }) } },
    "@/lib/media/youtube-sync.server": { runYoutubeFeedSync: async () => { youtubeCalls++; return { ok: true, found: 2, inserted: 0 }; } },
    "@/lib/telegram-sync": { runTelegramFeedSync: async () => {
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
      job: () => Promise<{ value: unknown }>;
    }) => {
      if (options.unexpectedFailure) {
        return { result: undefined, ledgerRecorded: options.ledgerRecorded, runId: options.runId };
      }
      const { value } = await args.job();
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
  assert.equal(route.jobCalls, 1);
  assert.equal(route.youtubeCalls, 0);
  assert.equal(route.clientCalls, 1);
  assert.equal(Object.hasOwn(response.body, "youtube"), false);
});

function instagramPreviewRoute(environment: Record<string, string>, graphAvailable = true) {
  const source = readFileSync(new URL("../app/api/preview/instagram-sync/route.ts", import.meta.url), "utf8");
  const origin = "https://62.60.191.24/liara-preview";
  const findings = { configured: 0, graphReads: 0, writes: [] as unknown[], jobs: [] as string[], outcomes: [] as string[] };
  const post = { sourceId: "9876543210123456789", publishedAt: "2025-01-02T03:04:05.000Z",
    url: "https://www.instagram.com/reel/SyntheticReceipt/", title: "Synthetic caption" };
  const store: CronLedgerStore = {
    async startRun(input) { findings.jobs.push(input.jobKey); return { id: "synthetic-ig-run" }; },
    async finishRun(_, input) { findings.outcomes.push(input.status); return {}; },
    async countStaleRunning() { return { count: 0 }; },
  };
  const route = load(source, {
    "next/server": { NextResponse: { json: (body: JsonResult["body"], init?: { status: number }) => ({ status: init?.status ?? 200, body }) } },
    "@/lib/cron/ledger": { runWithLedger },
    "@/lib/cron/store": { createCronLedgerStore: () => store, currentDeploymentSha: () => "synthetic-sha" },
    "@/lib/fundamental/read-config.server": { fundamentalReadPair: () => ({ url: origin }) },
    "@/lib/media/instagram-official.server": { readOfficialInstagram: async () => {
      findings.graphReads++;
      return graphAvailable ? [post] : null;
    } },
    "@/lib/supabase/content-sync": { tryCreateContentSyncClient: () => {
      findings.configured++;
      return { rpc: async (method: string, input: unknown) => {
        findings.writes.push(JSON.parse(JSON.stringify({ method, input })));
        return { data: findings.writes.length === 1 ? 1 : 0 };
      } };
    } },
  }, { NEXT_PUBLIC_SUPABASE_URL: origin, CRON_SECRET: "example-cron-secret", ...environment });
  const run = route.POST as (request: { headers: Headers }) => Promise<JsonResult>;
  return { findings, post, run: (auth = "Bearer example-cron-secret") => run({ headers: new Headers({ authorization: auth }) }) };
}

test("the Instagram writer gates runtime, full scheduler credential and matching Preview destination", async () => {
  const production = instagramPreviewRoute({ VERCEL_ENV: "production" });
  const preview = instagramPreviewRoute({ VERCEL_ENV: "preview" });
  const wrongDestination = instagramPreviewRoute({ VERCEL_ENV: "preview", NEXT_PUBLIC_SUPABASE_URL: "https://example.test/other" });
  assert.equal((await production.run()).status, 404);
  assert.equal((await preview.run("Bearer example-telegram-secret")).status, 401);
  assert.equal((await wrongDestination.run()).status, 503);
  for (const route of [production, preview, wrongDestination]) {
    assert.equal(route.findings.configured, 0);
    assert.equal(route.findings.graphReads, 0);
    assert.equal(route.findings.writes.length, 0);
  }
});

test("the Preview Instagram writer passes source ID and publication time to its own recorded job", async () => {
  const preview = instagramPreviewRoute({ VERCEL_ENV: "preview" });
  const first = await preview.run();
  const repeat = await preview.run();
  assert.equal(first.status, 200);
  assert.equal(first.body.inserted, 1);
  assert.equal(first.body.runId, "synthetic-ig-run");
  assert.equal(first.body.ledgerRecorded, true);
  assert.equal(repeat.body.inserted, 0);
  assert.deepEqual(preview.findings.jobs, ["instagram-sync", "instagram-sync"]);
  assert.deepEqual(preview.findings.outcomes, ["succeeded", "succeeded"]);
  assert.deepEqual(preview.findings.writes, Array.from({ length: 2 },
    () => ({ method: "append_instagram_feed", input: { p_entries: [preview.post] } })));

  const unavailable = instagramPreviewRoute({ VERCEL_ENV: "preview" }, false);
  const failed = await unavailable.run();
  assert.equal(failed.status, 502);
  assert.equal(failed.body.reason, "instagram_source_unavailable");
  assert.deepEqual(unavailable.findings.outcomes, ["failed"]);
  assert.equal(unavailable.findings.writes.length, 0);
});
