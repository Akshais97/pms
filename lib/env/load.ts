// Loads portal/.env.local, then the shared Marketerp/.env. Uses Node's loader, which never
// overrides a variable that is already set, so the real environment wins, then .env.local, then the root.
// (@next/env's loadEnvConfig caches its first call, so a second directory would be ignored.)
import fs from "node:fs";
import path from "node:path";

export function loadPortalEnv(portalDir: string) {
  for (const file of [path.join(portalDir, ".env.local"), path.join(portalDir, "..", ".env")]) {
    if (fs.existsSync(file)) process.loadEnvFile(file);
  }
}
