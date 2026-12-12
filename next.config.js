const { supabaseConnectSrc } = require("./lib/csp-supabase.js");
const { liaraPublicEnv } = require("./lib/liara-public-env.js");
const publicDatabaseEnv = liaraPublicEnv();
// A branch may exercise the public filings reader independently of its login database.
// This optional pair only authorizes the monthly reader and its HTTPS connect origin.
const monthlyReader = liaraPublicEnv({
  NEXT_PUBLIC_LIARA_API_URL: process.env.NEXT_PUBLIC_MONTHLY_READ_URL,
  NEXT_PUBLIC_LIARA_ANON_KEY: process.env.NEXT_PUBLIC_MONTHLY_READ_ANON_KEY,
});
const monthlyOrigin = monthlyReader.NEXT_PUBLIC_SUPABASE_URL ? new URL(monthlyReader.NEXT_PUBLIC_SUPABASE_URL).origin : "";
const fxDashboardOrigin = new URL(process.env.FX_DASHBOARD_URL?.trim() || "https://62.60.191.24/").origin;

/** @type {import('next').NextConfig} */
const nextConfig = {
  env: publicDatabaseEnv,
  reactStrictMode: true,
  poweredByHeader: false,
  eslint: {
    // لینت کارِ CI است، نه کارِ build. تا پیش از افزودنِ ESLint به این مخزن،
    // `next build` بی‌سروصدا از لینت رد می‌شد (چون ESLint نصب نبود)؛ به‌محضِ نصب،
    // build شروع به اجرای لینت کرد و به نسخهٔ Node و ابزارِ لینتِ محیطِ build
    // گره خورد — که استقرار را شکست.
    // لینت در `.github/workflows/ci.yml` با `--max-warnings=0` و نودِ پین‌شده
    // اجرا می‌شود، پس اینجا چیزی از دست نمی‌رود؛ فقط build و لینت از هم جدا
    // می‌شوند. (P1-011)
    ignoreDuringBuilds: true,
  },
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: [],
  },
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-DNS-Prefetch-Control", value: "on" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          // Enforcing. Inline script/style are allowed for the theme bootstrap +
          // inline styles; 'unsafe-eval' is needed for the Next dev runtime.
          // Tighten further with a per-request nonce if you drop 'unsafe-inline'.
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "base-uri 'self'",
              "form-action 'self'",
              "frame-ancestors 'self'",
              `frame-src 'self' https://www.instagram.com ${fxDashboardOrigin}`,
              "object-src 'none'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob:",
              "font-src 'self' data:",
              `connect-src 'self' ${supabaseConnectSrc(publicDatabaseEnv.NEXT_PUBLIC_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)}${monthlyOrigin ? " " + monthlyOrigin : ""}`,
            ].join("; "),
          },
        ],
      },
      ...(process.env.VERCEL_ENV === "preview" ? [{
        source: "/review-559/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "default-src 'none'; script-src 'self' 'sha256-4xuuxb1iTd1amECiko/wxnNGsXW1WpphAe8AoaooXgo='; style-src 'unsafe-inline'; frame-src 'self'; img-src blob: data:; font-src data:; media-src blob:; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'" },
          { key: "Cache-Control", value: "private, no-store" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      }] : []),
    ];
  },
};

module.exports = nextConfig;
