import { execFileSync } from "node:child_process";
import path from "node:path";

export default function globalSetup() {
  // Fresh synthetic fixture for each run; touches only the "(portal test)" tenants and their test auth users.
  execFileSync(process.execPath, [path.join("node_modules", "tsx", "dist", "cli.mjs"), "scripts/seed.ts"], { stdio: "inherit", cwd: path.resolve(__dirname, "..", "..") });
}
