import type { NextConfig } from "next";
import { loadPortalEnv } from "./lib/env/load";

// The portal is a standalone app that shares Marketerp/.env (one level up); portal/.env.local wins.
loadPortalEnv(process.cwd());

const nextConfig: NextConfig = {
  devIndicators: false,
  poweredByHeader: false,
  serverExternalPackages: ["pg", "pdfjs-dist", "@napi-rs/canvas"],
  // PDF.js loads its worker and native canvas dynamically in Node.
  outputFileTracingIncludes: {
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
