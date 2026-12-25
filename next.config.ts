import type { NextConfig } from "next";
import { loadPortalEnv } from "./lib/env/load";

// The portal is a standalone app that shares Marketerp/.env (one level up); portal/.env.local wins.
loadPortalEnv(process.cwd());

const nextConfig: NextConfig = {
  devIndicators: false,
  // Pages carry no data of their own (the browser reads it from the API, which checks access each time), so a page
  // that was opened or prefetched can be shown again without asking the server for it.
  experimental: { staleTimes: { dynamic: 300, static: 300 } },
  poweredByHeader: false,
  serverExternalPackages: ["pg", "pdfjs-dist", "@napi-rs/canvas"],
  // PDF.js loads its worker and native canvas dynamically in Node.
  outputFileTracingIncludes: {
    "/api/portal/operator": ["./lib/guide/PORTAL_GUIDE.md"],
    "/api/portal/clients/*/social-reports/**": [
      "./crash.club - SM September 2026 (1).pdf",
      "./node_modules/pdfjs-dist/package.json",
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
      "./node_modules/@napi-rs/canvas*/**/*",
    ],
  },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "X-Frame-Options", value: "DENY" },
      ],
    }];
  },
};
export default nextConfig;
