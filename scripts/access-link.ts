// Prints a fresh one-time "set your password" link for a portal user: npm run access:link -- someone@example.com
import "./env";
import fs from "node:fs";
import path from "node:path";
import { one, q, closePool } from "../lib/server/db";
import { issuePasswordLink } from "../lib/server/passwords";

(async () => {
  if (process.argv.includes("--all")) {
    // Every person on non-test tenants; written to portal/.data/access-links.txt, never printed.
    const people = await q<{ email: string; display_name: string; account: string }>(
      `select distinct u.email, u.display_name, a.name account from portal.users u join portal.memberships m on m.user_id=u.id join portal.accounts a on a.id=m.account_id where not u.is_synthetic order by a.name, u.display_name`);
    const out = [`Set-your-password links (${new Date().toISOString()}). Each works once and expires in about an hour.`, ""];
    for (const p of people) out.push(`${p.display_name} <${p.email}> · ${p.account}`, `  ${(await issuePasswordLink(p.email, process.env.PORTAL_ORIGIN ?? "http://localhost:3001")) ?? "could not issue a link"}`, "");
    const file = path.resolve(__dirname, "..", ".data", "access-links.txt");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, out.join("\n"), { mode: 0o600 });
    console.log(`Wrote ${people.length} links to portal/.data/access-links.txt`);
    return;
  }
  const email = process.argv[2];
  if (!email) throw new Error("Pass the person's email: npm run access:link -- someone@example.com");
  const u = await one<{ display_name: string }>(`select display_name from portal.users where lower(email)=lower($1)`, [email]);
  if (!u) throw new Error("No portal user has that email.");
  const link = await issuePasswordLink(email, process.env.PORTAL_ORIGIN ?? "http://localhost:3001");
  if (!link) throw new Error("Supabase did not issue a link.");
  console.log(`${u.display_name}: ${link}\n(works once, expires in about an hour)`);
})()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : "failed");
    process.exitCode = 1;
  })
  .finally(() => closePool());
