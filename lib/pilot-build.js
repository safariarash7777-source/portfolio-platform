module.exports = function pilotBuild(env) {
  if (env.VERCEL_ENV !== "preview" || env.VERCEL_GIT_COMMIT_REF !== "codex/member-pilot-dec13") {
    if (env.VERCEL_ENV && env.SERVICE_CENTER_MODE === "synthetic-only") throw Error("Unexpected pilot target");
    return null;
  }
  const url = "https://yxqqjzvgillublyzrslk.supabase.co";
  if (env.SERVICE_CENTER_MODE !== "synthetic-only" || !env.SERVICE_CENTER_TEST_KEY ||
      env.SERVICE_CENTER_TEST_URL !== url || env.NEXT_PUBLIC_SUPABASE_URL !== url ||
      !env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.startsWith("sb_publishable_") ||
      !/^[a-z0-9-]+\.vercel\.app$/.test(env.VERCEL_URL)) throw Error("Incomplete pilot isolation");
  return {
    NEXT_PUBLIC_PILOT_562: "isolated",
    NEXT_PUBLIC_SUPABASE_URL: url,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    NEXT_PUBLIC_APP_URL: "https://" + env.VERCEL_URL,
  };
};
