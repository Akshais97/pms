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
Portal-specific settings, all optional: `PORTAL_ORIGIN`, `PORTAL_STORAGE_DIR`, `PORTAL_MAX_UPLOAD_BYTES`, `PORTAL_MAIL_TRANSPORT` (`smtp` | `sink`; defaults to `smtp` when SMTP_USER and SMTP_PASS are set), `SMTP_HOST` (default smtp.gmail.com), `SMTP_PORT` (465), `SMTP_SECURE`, `SMTP_USER` (the Gmail address), `SMTP_PASS` (a Google App Password), `SMTP_FROM`, `PORTAL_MAIL_SINK_DIR`, `PORTAL_AI_ENABLED`, `PORTAL_AI_MODEL`, `PORTAL_JOBS_SECRET` (enables `POST /api/internal/jobs`), `PORTAL_DB_POOL_MAX`, `PORTAL_PRODUCT_NAME`, `NEXT_PUBLIC_PRODUCT_NAME`, `PORTAL_TEST_PASSWORD`, `PORTAL_TEST_EMAIL_DOMAIN`, `PORTAL_E2E_BASE_URL`.
`portal/.env.local` overrides `Marketerp/.env`, and real environment variables override both.

## Not in this repository

`.gitignore` keeps these out, and the app builds and runs without them:

- **Settings:** create `portal/.env.local` with the names listed above.
- **Licensed fonts:** `ABCFavorit-Light.woff2`, `SuisseIntl-Regular.woff2` and `SuisseIntlMono-Regular.woff2` belong in `public/`. Without them the site uses standard fonts.
- **Client setup script:** `npm run setup:crashclub` needs `scripts/setup-crashclub.ts`. Use `npm run db:seed` for test data instead.
- **Internal documents:** the specs, deployment plan and `references/` that `AGENTS.md` links to.
