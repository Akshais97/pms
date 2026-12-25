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
Portal-specific settings, all optional: `PORTAL_ORIGIN`, `PORTAL_STORAGE_DIR`, `PORTAL_MAX_UPLOAD_BYTES`, `PORTAL_MAIL_TRANSPORT` (`smtp` | `sink`; defaults to `smtp` when SMTP_USER and SMTP_PASS are set), `SMTP_HOST` (default smtp.gmail.com), `SMTP_PORT` (465), `SMTP_SECURE`, `SMTP_USER` (the Gmail address), `SMTP_PASS` (a Google App Password), `SMTP_FROM`, `PORTAL_MAIL_SINK_DIR`, `PORTAL_AI_ENABLED`, `PORTAL_AI_MODEL`, `PORTAL_AI_TRANSCRIBE_MODEL` (speech to text, default `gpt-transcribe`), `PORTAL_AUTH_WAIT_MS` (longest wait for the sign-in service, default 8000), `PORTAL_JOBS_SECRET` (enables `POST /api/internal/jobs`), `PORTAL_DB_POOL_MAX`, `NEXT_PUBLIC_PRODUCT_NAME` (defaults to "Sakha Pulse"), `PORTAL_TEST_PASSWORD`, `PORTAL_TEST_EMAIL_DOMAIN`, `PORTAL_E2E_BASE_URL`, `PORTAL_REPORT_EXTRACT_MODEL` (optional AI reading of report PDFs), `PORTAL_GOOGLE_SIGNIN` (`false` hides Google even when the provider is on), `PORTAL_LOCAL_DB_PORT`, `PORTAL_DBTEST_PORT`.
`portal/.env.local` overrides `Marketerp/.env`, and real environment variables override both.

## Not in this repository

`.gitignore` keeps these out, and the app builds and runs without them:

- **Settings:** create `portal/.env.local` with the names listed above.
- **Licensed fonts:** `ABCFavorit-Light.woff2`, `SuisseIntl-Regular.woff2` and `SuisseIntlMono-Regular.woff2` belong in `public/`. Without them the site uses standard fonts.
- **Client setup script:** `npm run setup:crashclub` needs `scripts/setup-crashclub.ts`. Use `npm run db:seed` for test data instead.
- **Internal documents:** the specs, deployment plan and `references/` that `AGENTS.md` links to.


## Agency workspace

Agency users sign in to `/agency/today` and work across all their clients in nine areas. Client users are sent back to their own portal, and the agency API answers them with 404. Business rules are in `AGENCY_DECISIONS.md`.

| Area | What it does |
| --- | --- |
| Today | One list of tasks, reviews and feedback across clients |
| Clients | Health with its reasons, contract, contacts, private notes, delay history, sharing |
| Intake | Request, remind, accept, ask, decline or reopen a brief, then assign the work |
| Production | Stage board: make, brand review, quality check, release, client decision |
| Schedule | Internal, client and forecast dates, the effect of a late brief, delays and corrections |
| Commercial | Contracted, being made and delivered; prices for extras; approved extras become work |
| Team | Weekly load against available hours, the working day in slots, assigning, time off and handover |
| Reporting | Private report drafts, publishing, lost working time by side |
| Admin | Clients, calendars, time limits, roles, the monthly template, change log |

A version goes to a brand manager before the quality check, and nobody passes a version they prepared. Only the client approves work. Give someone the **Brand manager** role in Admin, or turn the step off for a client there. The first project manager to open Admin can become the agency admin while there is none.

## Work tools

What each does and why is in [PMS_FEATURES_PLAN.md](PMS_FEATURES_PLAN.md).

- **Comments** take files (30 MB each), links and voice notes, and become tasks. Run `npm run storage:setup` once so a Supabase bucket accepts that size.
- **Assistant.** `POST /api/portal/operator` answers, or proposes a plan. Nothing changes before the person presses Execute, and each run can be undone. It reads `lib/guide/PORTAL_GUIDE.md`; update that file when a screen changes. A recording is turned into text and not stored.
- **Alerts** come from the job runner: deadlines at 6 and 2 hours, and 80% of a month's scope. They need the job to run at least every few minutes.
- **Browser tests for the assistant** use a stand-in instead of OpenAI: `node tests/e2e/ai-stand-in.mjs 4280`, start the portal with `OPENAI_BASE_URL=http://127.0.0.1:4280/v1`, `OPENAI_API_KEY=synthetic` and `PORTAL_AI_ENABLED=true`, then run the tests with `PORTAL_E2E_AI=http://127.0.0.1:4280`.

## Workflows

- **Projects:** the PM creates blank projects or a monthly campaign from the 8-step template (one per month; "additional" makes an explicit extra). The **Plan** tab (agency only) edits owners, dates in the account timezone, dependencies (no loops, same project), stage and order. Reordering never changes dependencies.
- **Briefs and requests:** a one-off request can be submitted without a project. When the agency accepts it, it links an existing project or creates one in the same step; retries never create a second project.
- **Gantt:** opens on live projects. The monthly template is a what-if preview for a chosen month and never changes saved tasks.
- **Scope:** the PM maintains monthly lines by category and counts approved deliverables against them. A deliverable counts once, under one line.
- **Social Media Report:** an upload becomes a draft. The agency checks each figure against its source page, corrects or confirms uncertain ones, and the PM publishes. Clients see only published reports. The same figures feed Reports & Analytics, the CSV export and the assistant. Missing metrics are shown as missing, never zero.
- **Campaign Calendar:** go-live dates with channel, format and pinned version. The agency confirms a post went live (with its https link) by hand.
- **Meetings:** a follow-up becomes a task once; its status then comes from the task.
- **Brand Hub (Files):** foldered assets with revisions. Agency assets stay private until shared per revision. PDFs with scripts, launch actions, embedded files, rich media or XFA are refused at upload.
- **Creative QA:** agency users run deterministic checks of a version against the brief and Brand Hub guideline. Missing evidence is "review required". Results are saved and never approve anything.
- **Google sign-in:** Supabase PKCE (`/api/auth/google` → `/api/auth/callback`). The button appears only when Supabase reports Google enabled, and only existing portal users get a session.

## Scheduler

`POST /api/internal/jobs` (with `PORTAL_JOBS_SECRET`) and `npm run jobs:run` run due jobs once. Run `npm run jobs:worker` as a long-lived process (every 60 s) in production: the Vercel cron in `vercel.json` fires only daily, which is too slow for blocker detection and mail retries. Each job holds a lease, so overlapping workers never run the same job twice.

## Local isolated database

`npm run db:local` starts an embedded Postgres with the portal schema migrated (URL in `.data/local-db.url`). Point `DATABASE_URL` and `DIRECT_URL` at it to run the app, `db:seed` and `test:e2e` without touching a shared database. `npm run test:db` starts its own.

## Workshop modules

- **Approvals → Approval Studio** opens the Version Viewer on each deliverable. The selected version contains the artwork, pins, discussion and decision. **Approvals → Quality Check** takes agency users to Production. Open a creative to check its latest version and sign it off.
- **Projects → Risk Radar** and **Scope of Work Check** use workspace task, review and ledger records. Managers can use the existing quote and approval controls in Scope of Work Check.

Apply `npm run db:migrate` to the target database only after approval; it installs the additive migrations through `0008_work_tools.sql`. This version reads columns that `0007` and `0008` add, so apply them before deploying. Set `PORTAL_STORAGE_DRIVER=supabase` with the private bucket and server credentials in production.

`PORTAL_QA_MODEL` and `OPENAI_API_KEY` enable the optional logo comparison on an agency user's explicit action. `PORTAL_SOCIAL_REPORT_MODEL` optionally arranges report UI sections using block identifiers and counts. PDF values and the calculations behind each insight are derived locally. `PORTAL_AI_ENABLED=false` disables both model calls. Manual quality review and PDF extraction remain available.
