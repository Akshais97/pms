import type { NextConfig } from "next";
import { loadPortalEnv } from "./lib/env/load";

// The portal is a standalone app that shares Marketerp/.env (one level up); portal/.env.local wins.
loadPortalEnv(process.cwd());

const nextConfig: NextConfig = {
  devIndicators: false,
  poweredByHeader: false,
  serverExternalPackages: ["pg"],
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
