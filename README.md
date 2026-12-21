# Client portal (standalone)

Next.js 16 app in `Marketerp/portal`. It has its own API routes under `app/api`. Data lives in a separate Postgres schema `portal` on the database in `Marketerp/.env`. The ERP in `cherp/` is not modified.

## Run locally

```sh
cd portal
npm install
npm run db:migrate          # additive; creates/updates schema "portal" only
npm run db:seed             # synthetic tenants "(portal test)" + test users; password goes to portal/.env.local
npm run build && npm run start   # http://localhost:3001  (or: npm run dev)
npm run jobs:run            # overdue sweep + email outbox once (add -- --every 60 to loop)
npm run db:unseed           # removes the synthetic fixture and its auth users
```

Test sign-ins (all share `PORTAL_TEST_PASSWORD` from `portal/.env.local`):
`portal-test+a-contributor@example.com`, `+a-approver`, `+pm` (agency PM, accounts A and B), `+staff`, `+b-client`, `+c-client` (other tenant).

## Checks

```sh
npm run lint        # 0 errors
npm run typecheck
npm run test        # unit (no network)
npm run test:db     # integration against the DB in .env, isolated random tenants, cleaned up
npm run test:e2e    # Playwright with installed Chrome; re-seeds the fixture; expects/starts the app on :3001
```

Screenshots from the e2e run are written to `.data/e2e-shots/`, and mail sent through the sink is in `.data/mail-sink.jsonl`.

## Configuration (names only)

From `Marketerp/.env`: `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `OPENAI_API_KEY`, `LLM_MODEL_ID`.
Portal-specific settings, all optional: `PORTAL_ORIGIN`, `PORTAL_STORAGE_DIR`, `PORTAL_MAX_UPLOAD_BYTES`, `PORTAL_MAIL_TRANSPORT` (`smtp` | `sink`; defaults to `smtp` when SMTP_USER and SMTP_PASS are set), `SMTP_HOST` (default smtp.gmail.com), `SMTP_PORT` (465), `SMTP_SECURE`, `SMTP_USER` (the Gmail address), `SMTP_PASS` (a Google App Password), `SMTP_FROM`, `PORTAL_MAIL_SINK_DIR`, `PORTAL_AI_ENABLED`, `PORTAL_AI_MODEL`, `PORTAL_JOBS_SECRET` (enables `POST /api/internal/jobs`), `PORTAL_DB_POOL_MAX`, `NEXT_PUBLIC_PRODUCT_NAME` (defaults to "Sakha Pulse"), `PORTAL_TEST_PASSWORD`, `PORTAL_TEST_EMAIL_DOMAIN`, `PORTAL_E2E_BASE_URL`.
`portal/.env.local` overrides `Marketerp/.env`, and real environment variables override both.

## Not in this repository

`.gitignore` keeps these out, and the app builds and runs without them:

- **Settings:** create `portal/.env.local` with the names listed above.
- **Licensed fonts:** `ABCFavorit-Light.woff2`, `SuisseIntl-Regular.woff2` and `SuisseIntlMono-Regular.woff2` belong in `public/`. Without them the site uses standard fonts.
- **Client setup script:** `npm run setup:crashclub` needs `scripts/setup-crashclub.ts`. Use `npm run db:seed` for test data instead.
- **Internal documents:** the specs, deployment plan and `references/` that `AGENTS.md` links to.


## Workshop modules

- **Approvals → Approval Studio** opens the Version Viewer on each deliverable. The selected version contains the artwork, pins, discussion and decision. **Approvals → Quality Check** takes agency users to the Agency desk. Select a deliverable and open its latest draft to check and sign it off.
- **Projects → Gantt Chart** opens the March 2027 campaign demo, with January intake, February production and March rollout. The month picker recalculates the workflow using the account working week and holidays. Live projects use saved tasks and published commitments. Gantt adjustments are previews.
- **Projects → Risk Radar** and **Scope of Work Check** use workspace task, review and ledger records. Managers can use the existing quote and approval controls in Scope of Work Check.
- **Insights → Social Media Report** accepts text-based PDF reports up to 20 MB and 60 pages. Analysing a report shares the extracted insights and source PDF with members of that workspace. Unsupported or unreported metrics are omitted.

The private September demo works before migration. Set `PORTAL_SOCIAL_SAMPLE_ACCOUNT_ID` to the intended workspace UUID and supply `crash.club - SM September 2026 (1).pdf` in the portal working directory at build time. Alternatively set `PORTAL_SOCIAL_SAMPLE_PATH` to a private file available at runtime. Keep the PDF outside public assets and Git.

For Vercel Git deployments, use the upload flow so the build needs no private PDF. After approval, check the target database and apply `npm run db:migrate` from the portal checkout to install `0004_social_reports.sql`. Set `PORTAL_STORAGE_DRIVER=supabase` with the private bucket and server credentials. Upload the PDF once under Insights → Social Media Report in the correct workspace. Leave the sample account setting unset when using this approach to avoid duplicate entries. Until the table exists the report page is read-only.

`PORTAL_QA_MODEL` and `OPENAI_API_KEY` enable the optional logo comparison on an agency user's explicit action. `PORTAL_SOCIAL_REPORT_MODEL` optionally arranges report UI sections using block identifiers and counts. PDF values and the calculations behind each insight are derived locally. `PORTAL_AI_ENABLED=false` disables both model calls. Manual quality review and PDF extraction remain available.
