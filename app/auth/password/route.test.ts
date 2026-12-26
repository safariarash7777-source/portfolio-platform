import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { NextRequest, NextResponse } from "next/server";
import ts from "typescript";
import * as returnPaths from "../../../components/account/returnPath";
import * as deadline from "../../../lib/deadline";

const origin = "https://site.example";
const fixture = { email: "fixture@example.test", password: "offline-only" };
type Cookie = { name: string; value: string; options: { path: string; sameSite: "lax" } };

function passwordHost(outcome: "success" | "error" | "outage") {
  let creates = 0;
  const calls: typeof fixture[] = [];
  const loaded = { exports: {} as { POST: (request: NextRequest) => Promise<Response> } };
  const source = readFileSync(resolve("app/auth/password/route.ts"), "utf8");
  runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports: loaded.exports,
    URL, URLSearchParams, AbortController, setTimeout, clearTimeout, NextResponse, Response, Headers, TextEncoder, TextDecoder,
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: "https://auth.example.test", NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture-anon" } },
    require(name: string) {
      if (name === "next/server") return { NextResponse };
      if (name === "@/components/account/returnPath") return returnPaths;
      if (name === "@/lib/deadline") return deadline;
      if (name === "@supabase/ssr") return {
        createServerClient(_url: string, _key: string, options: { cookies: { setAll(values: Cookie[]): void } }) {
          creates++;
          return { auth: {
            async signInWithPassword({ email, password }: typeof fixture) {
              calls.push({ email, password });
              if (outcome === "outage") throw new Error("private diagnostic");
              if (outcome === "error") return {
                data: { user: null, session: null }, error: { message: "private diagnostic" },
              };
              options.cookies.setAll([{ name: "fixture-session", value: "synthetic", options: { path: "/", sameSite: "lax" } }]);
              return { data: { user: { id: "fixture" }, session: { access_token: "synthetic" } }, error: null };
            },
          } };
        },
      };
      throw new Error("Unexpected native login dependency: " + name);
    },
  });
  return {
    calls, get creates() { return creates; },
    post(next?: string, requestOrigin: string | null = origin, contentType = "application/x-www-form-urlencoded") {
      const fields = new URLSearchParams(fixture);
      if (next !== undefined) fields.set("next", next);
      const body = fields.toString();
      const headers = new Headers({ "content-type": contentType, "content-length": String(Buffer.byteLength(body)) });
      if (requestOrigin !== null) headers.set("origin", requestOrigin);
      return loaded.exports.POST(new NextRequest(origin + "/auth/password", { method: "POST", headers, body }));
    },
  };
}

for (const next of ["/admin/research", undefined]) {
  test("native login returns a 303 to " + (next ?? "the default dashboard"), async () => {
    const host = passwordHost("success");
    const result = await host.post(next);
    assert.deepEqual(host.calls, [fixture]);
    assert.equal(result.status, 303);
    assert.equal(result.headers.get("location"), origin + (next ?? "/dashboard"));
    assert.match(result.headers.get("cache-control") ?? "", /\bno-store\b/i);
    assert.match(result.headers.get("set-cookie") ?? "", /fixture-session=synthetic/);
  });
}

for (const outcome of ["error", "outage"] as const) {
  test("native login returns a generic login message on provider " + outcome, async () => {
    const host = passwordHost(outcome);
    const result = await host.post("/admin/research");
    assert.deepEqual(host.calls, [fixture]);
    assert.equal(result.status, 303);
    const target = new URL(result.headers.get("location")!);
    assert.equal(target.origin, origin);
    assert.equal(target.pathname, "/login");
    assert.deepEqual([...target.searchParams.keys()].sort(), ["error", "next"]);
    assert.equal(target.searchParams.get("next"), "/admin/research");
    assert.ok(target.searchParams.get("error"));
    assert.equal(result.headers.get("set-cookie"), null);
    assert.match(result.headers.get("cache-control") ?? "", /\bno-store\b/i);
    assert.doesNotMatch(decodeURIComponent(target.href) + await result.text(), /fixture|offline-only|private|diagnostic/i);
  });
}

for (const [label, requestOrigin, format, status] of [
  ["missing origin", null, undefined, 403],
  ["different origin", "https://other.example", undefined, 403],
  ["wrong form format", origin, "application/json", 415],
] as const) {
  test("native login rejects " + label + " before opening the SDK", async () => {
    const host = passwordHost("success");
    const result = await host.post("/admin/research", requestOrigin, format);
    assert.equal(result.status, status);
    assert.equal(host.creates, 0);
    assert.deepEqual(host.calls, []);
  });
}
