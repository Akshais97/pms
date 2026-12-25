# Client Portal — Final Implementation Directive

## Mission

Complete the existing client portal, end to end, using its existing codebase. Build the simplest reliable production version of every in-scope workflow below. This is an execution directive, not a request to produce another architecture document, demo, POC, or redesign.

This consolidates the pending-implementation audit and proposed MVP plan. Audit findings are leads to verify, not established facts about the current branch. The checked-out repository, actual schema, tests, and deployment configuration are authoritative.

## 1. How to work

- Start by reading repository instructions, README, package manifest/lockfile, schema/migrations, auth, existing services/routes, UI components, tests, and deployment configuration. Check git status and preserve unrelated work.
- Establish a baseline: run the project's existing typecheck, tests, lint and build where available; record failures that predate changes. Check whether the audit findings still apply.
- For each feature, trace the current UI → API → service → database → consumer. Identify the actual missing connection or behavior. Fix that gap rather than replacing working code.
- Use the existing stack, relational database, authentication, private storage, job worker, AI provider integration, UI and design system. Reuse existing helpers and libraries.
- Implement in vertical slices that can be exercised through the real UI, with server validation and persistence. Add narrowly scoped migrations only when existing records cannot represent the required facts. Preserve existing data.
- Work autonomously on unambiguous requirements. If the code contradicts the audit, reason from the code. If a product rule, access policy or external dependency is genuinely unclear, ask a targeted question; do not invent a policy or silently bypass a blocker. Continue independent work.
- Do not wait for approval after every routine implementation choice. Do not deploy, execute destructive production migrations, migrate private samples, enable external services, or send real customer notifications without the relevant access and authorization.

### Decision rule

Before writing new code, answer: can an existing service, table, component or workflow solve this with a small change? What will break or become duplicated if this approach is used? Which other screens should consume the same result? Prefer the smallest solution that remains correct on refresh, retry, concurrent updates, and in another workspace.

Do not add a dependency until its need is demonstrated. No framework migration, microservices, separate workflow engine, custom RAG/vector search, complex agent orchestration, bespoke OCR pipeline or generative UI framework for this release. No speculative schema, abstraction, integration or refactor.

## 2. Shared rules and sources of truth

Retain existing entity names and relationships where possible. Do not create parallel stores just to feed another screen.

| Business fact | Authoritative existing or extended source | Consumers |
| --- | --- | --- |
| Project, tasks, owners, dates, dependencies | Persisted project/task records | Project view, Gantt, Inbox, calendar, reminders, assistant |
| Creative versions, feedback, decisions | Actual version and review records | Approval Studio, QA, scheduling, delivery workflow |
| Monthly commitments and deliveries | Scope and delivery ledger | Scope table, charts, reporting, assistant |
| Published performance | Reviewed report revision and structured metrics | Report viewer, analytics, CSV, assistant |
| Meetings and follow-ups | Meeting records, linked task when converted | Calendar, Inbox, reminders |
| Brand assets and guidelines | Private files with explicit visibility and revisions | Brand Hub, creative QA |

**Invariants:** Every server-side read/write/download is authenticated, role-checked, and scoped to the authorized workspace. Client visibility must follow actual publication/sharing state. Never substitute demo data for missing live records. Show empty, loading, error, permission and retry states explicitly. Use transactions, uniqueness constraints and idempotency where multi-record creation or repeated actions could duplicate data. Keep important historical versions and decisions intact. Do not build a generic event bus if direct transactional service calls are sufficient.

## 3. Build order and acceptance criteria

Work through the stages below. Verify existing functionality before making changes. Within each stage, implement the smallest safe complete workflow and tests. Move on once it works; avoid unrelated polish and refactors.

### Stage A — Correctness and launch blockers

1. Fix report date/freshness validation: today's default must work, must not submit a future timestamp, and must respect the workspace timezone and the server's semantics. Distinguish a reporting period/date from a timestamp.
2. Fix client downloads of published report PDFs by extending the existing file authorization path to cover reports a client is permitted to see. Do not expose unpublished, replaced/private or cross-workspace files.
3. Stop client members from publishing agency reports. Maintain existing authorized client submission paths.
4. Identify signed-in preview overrides in Scope of Work, Approval Studio, Gantt, and report samples. Remove the overrides when the corresponding real workflows are connected; never hide failures with sample values. A public marketing chart may remain explicitly illustrative.
5. Check authentication, migrations and private-storage configuration early. Hide or clearly disable an unavailable Google sign-in button.

**Pass:** agency and client sessions behave correctly; current-date submission works; permitted published attachment downloads succeed; draft, unauthorized and cross-workspace attempts fail; no sample bypass grants private file access.

### Stage B — Projects, tasks, briefs and Gantt

**B1. Project and task management.** Extend existing agency controls for project/task creation and editing, owners, deadlines, completion, order and dependencies. Reuse existing project records, Inbox and service endpoints. Validate workspace membership, dates, permissions and dependency cycles. Reordering tasks must not unintentionally change dependencies.

**B2. Recurring campaigns.** Reuse the existing eight-step template. Provide a create-monthly-campaign flow with month, start date, assignments and relevant template selection. Create project and tasks transactionally, remapping template dependencies to real task IDs. Prevent accidental duplicate submissions; allow an explicitly intended additional project. Keep Gantt what-if drag preview separate from saved changes and persist only confirmed edits. Show real projects by default when viewing live work.

**B3. Brief/request handoff.** Retain draft, attachments, submission, review and clarification behavior. Where a brief/request is not tied to an existing project, allow the agency to create or link one on acceptance. Create selected template tasks, assign owners and dates using the same project-creation service. Maintain links and avoid duplicate projects on retries.

**Pass:** submit and clarify a brief, accept it, create a project, assign tasks, edit dates/dependencies and complete a task; Gantt and Inbox reflect persisted state after refresh. Create a recurring campaign twice with the same operation identity; only one project/task set is created. Invalid dependency cycles and cross-workspace ownership are rejected.

### Stage C — Approval Studio and Scope of Work

**C1. Real approvals.** Remove the synthetic second "Approved Version" and sample comments. Display actual uploaded/published versions and authorized decisions, with exact version IDs, timestamps and actors as allowed by existing visibility rules. A new version must not inherit prior approval. Preserve existing manual QA, review, feedback and publication flows.

**C2. Monthly scope.** Enable agency members to maintain monthly scope by category and record real qualifying deliveries through the existing delivery API. Reuse the persisted additional-work request, quote and decision flow. Keep approved extras distinguishable; define how they affect the agreed commitment using existing business rules, or ask if ambiguous. Link qualifying deliveries to their project/asset where appropriate. A revision or repeated action must not double-count a delivery. Use the same ledger queries and calculations everywhere. Do not assume every upload or approval is a contractual delivery.

**Pass:** V1 gets feedback, V2 is approved, V3 remains unapproved; history persists. Set 28 committed items, record 24 distinct qualifying deliveries, verify four remaining and approximately 86% completion. Retrying one must not increase the count. Handle zero commitment and over-delivery correctly. Scope UI, charts and assistant must agree after their respective consumers are connected.

### Stage D — Reports, extraction, publishing and analytics

**D1. Finish extraction.** Keep the existing parser for supported layouts. Store private original PDFs with existing upload authorization and limits (audit reported 20 MB and 60 pages; verify). For incomplete, unknown, scanned or visual reports, use a configured multimodal OpenAI Responses API model with structured outputs, if necessary and authorized. Reuse the current AI integration, schema validation and job worker; install the official SDK only if needed. Confirm current PDF input/model support and provider data-handling requirements before sending private files externally. Do not make live API calls with real client data without permission.

Extract only values actually stated or clearly readable: reporting period, platform, canonical metric key, original label, value, unit and source page. Return null/uncertain for unreadable data. Validate types, dates, units, page bounds, duplicates and metric definitions server-side. Visually inspect charts and artwork only when needed. Extract creative metadata separately; use existing secure page rendering/crops when thumbnails are required. Never assume the model produces verified values or artwork image files.

Use the existing durable job mechanism if extraction needs asynchronous execution. Make retries safe, expose pending/failure states, and allow manual entry/correction if extraction is unavailable. Track relevant source and extractor identity without logging private contents or secrets.

**D2. Review and publish.** Connect extraction to the existing report workflow; no separate publishing system. Use the minimum states needed to distinguish processing, editable draft, published and failed/unpublished. Agency users correct, review, publish, replace and unpublish. Clients only see authorized published revisions (except their own authorized submission/draft views). Preserve the original source and prior revisions; editing a replacement draft must not silently change the currently published report. Ensure only authorized publication atomically changes the revision visible to clients, analytics and assistant. Remove account-specific sample fallback. Any real sample intended for publication must be explicitly uploaded/reviewed via normal workflow.

**D3. One performance dataset.** Connect the existing Social Media Report and Published Reports flows to shared published-metric queries. Populate Channel performance, existing charts, month filters, comparisons and CSV exports from those queries. Reuse the same data for assistant tools. Keep collaboration metrics distinct from channel performance. Compare only compatible periods, platform, units and definitions. No unique audience claims from summing platform reach; no invented values or percentages when denominator is zero.

**Pass:** upload known text PDF, unknown/scanned layout and report with missing metrics; review against source pages, correct a deliberately wrong value, publish, and verify exact corrected values in viewer, chart, CSV and assistant. Test extraction failure/retry, replacement draft, unpublish and private downloads. Use synthetic fixtures in tests; manually verify representative authorized PDFs against original pages before declaring extraction ready. The prior audit's September parser run did not verify individual metric values.

### Stage E — Campaign Calendar, Meetings and Brand Hub

**E1. Campaign Calendar.** Complete forms for campaign, channel, format, creative revision, caption/notes and scheduled date/time using existing fields where possible. Show actual approval state from linked review records. Filter by campaign, channel, format and state. Allow authorized manual publication confirmation with actual published time and optional post URL. Do not infer publication from elapsed time. Use the workspace timezone in editing and display; consistently store instants.

**E2. Meetings and Overall Calendar.** Extend the calendar query to include meetings, follow-up due dates, campaign events and existing task/brief/review deadlines. Reuse existing meeting decisions and assignments. Provide conversion/linking of follow-ups to existing project tasks without duplicates. When linked, define one source for task deadline/completion so duplicate records do not conflict. A manually entered conferencing link is sufficient.

**E3. Files & Brand Hub.** Extend existing private file handling to allow explicit sharing of standalone agency-uploaded logos, guidelines and brand assets with the right workspace. Retain existing folder/category views; add simple custom folders if required by the intended workflow and compatible with the existing file model, not a full file manager. Maintain revision history, visibility, ownership, type, size and hash. Enforce download authorization on all paths. Validate uploads and verify a malware scanning/quarantine or intentionally restricted upload policy before broad file sharing; type and hash checks alone do not detect malware.

**Pass:** schedule an approved creative across workspace/browser timezones, filter it, confirm publication manually; elapsed schedules stay unpublished. Create a meeting and linked follow-up task and verify calendar/Inbox consistency after refresh. Share and revise a brand asset; correct client can access it and unrelated clients cannot. Check denied and rejected upload/download cases.

### Stage F — AI-assisted Creative QA and Assistant

**F1. Creative QA.** Extend the current measurement/manual-sign-off flow. Automatically load the approved requirements for the exact linked brief and brand-rule revision. Deterministic checks: dimensions, aspect ratio, size, file type, and exact/normalized matching of extracted offer terms and mandatory text where reliable. Use configured vision AI for artwork text extraction, spelling, reference-logo appearance and visual observations; use pixel measurements for colors only where meaningful. Missing/unclear evidence is review-required, not pass. Save findings with exact asset/requirements revision and relevant extractor/model identity. An authorized reviewer still signs off; never auto-approve.

**F2. Assistant and daily briefing.** Keep the existing read-only function calling and action-queue fallback. Add missing authorized query tools for published report metrics/comparisons, actual scope, projects/tasks, approvals, meetings/calendar and QA as needed. Reuse service queries and the exact workspace/project/date filters from the UI. Limit tool calls and validate input/output, distinguish unavailable from zero, and provide record/period context. Do not allow arbitrary SQL or user/model-supplied workspace identities to bypass authorization. Compute briefing on demand from today's actual deadlines, pending approvals and follow-ups; no daily AI batch job required.

**F3. Lightweight Generative UI.** Use existing React charts, KPI cards, tables and galleries. Let the assistant request a supported presentation and reference authorized records; resolve data server-side. Validate component type, scope, metric compatibility and record IDs; fall back to ordinary text if data/selector is invalid. No model-generated HTML/JS or model-authored numeric truth.

**Pass:** intentionally mismatched offer artwork is flagged, exact dimensions are checked, manual sign-off remains necessary. Test unreadable text and cross-client brand rules. Ask the assistant about a filtered period, compare platforms and request today's priorities; values and links match real UI records. No missing data is fabricated, and no unauthorized records are exposed.

### Stage G — Operations and production readiness

- Verify existing email/password, invitations, recovery, role/session enforcement and reset token expiry/reuse prevention. Google OAuth only if a launch requirement is confirmed; do not replace auth. Google OAuth is REQUIRED AND MUST BE IMPLEMENTED. 
- Verify the actual deployment scheduler and support/limits. The audit reported daily cron plus traffic-triggered execution; do not assume timely reminders. Use the existing worker with an authorized recurring trigger that meets the agreed reminder latency, even during quiet periods.
- Verify atomic claims/leases, concurrency, bounded retries, failure logs and reasonable deduplication of reminders. Do not promise exactly-once external email delivery when the provider can leave an ambiguous outcome.
- Configure/verify real SMTP or existing transactional email only with authorized credentials and test mailbox. Ensure password recovery and reminder outbox delivery work. Protect worker routes and secrets.
- Verify migrations and private object storage on the intended deployment. Plan safe migration order and rollback/recovery; do not run against production without authorization.

**Pass:** an authorized test reminder arrives in a test mailbox; retries/concurrent worker runs do not cause avoidable duplicate sends; provider failure is recoverable; scheduled worker runs without app traffic. Test invitation, login, reset and unauthorized workspace access. Record missing credentials/configuration as launch blockers rather than false passes.

## 4. Explicit scope boundaries

Implement internal project tracking, planned schedules/manual posting confirmation, calendar, verified report uploads, existing AI capabilities and private file sharing now. Do not quietly substitute demo records.

Defer bidirectional ERP integration, direct social posting/platform metrics APIs, external calendar synchronization/automatic conference provisioning, enterprise SSO, advanced file search/RAG and protocol-based generative UI unless the owner confirms they are required. Optional simple ICS export is fine if it adds clear value without distracting from the core workflow. Never expose private workspace data in the public showcase.

These are MVP scope decisions, not claims that integrations are technically impossible. If one is an actual launch requirement, confirm the source system, API/access, sync direction and acceptance criteria before implementation. Do not mock an integration as working.

## 5. Verification and handoff

For every stage:
1. Identify the actual missing behavior and affected files.
2. Implement the smallest complete UI-to-database change, with a targeted regression test.
3. Exercise success, refresh/persistence, failure, permission denial and duplicate/retry paths where applicable.
4. Run relevant tests, typecheck and lint. Check real signed-in agency and client views where the test environment permits.
5. Report the changed behavior, files/migrations, observed tests, and remaining blockers. Continue the next independent stage.

Before delivery:
- [ ] No signed-in demo fallback — real data or explicit empty/error state.
- [ ] Core workflows persist and appear consistently across views.
- [ ] Reports and attachments respect publication state and workspace/role authorization.
- [ ] Actual AI extractions/outputs are tested with permitted representative inputs; uncertainty is visible.
- [ ] Full applicable unit, database/integration, browser/E2E, lint, typecheck and build pass (or actual failures are documented).
- [ ] Signed-in smoke tests cover agency and separate client workspaces.
- [ ] Private storage, migration plan, authentication, scheduler and test email delivery are verified or clearly marked blocked.

The earlier audit reported 56 passing unit tests. The proposed standalone POC reported 15 passing fixture assertions. Neither establishes that this branch, the deployed database, private storage, live model calls, SMTP or the full browser suite passes now. Run actual checks; never claim a test or deployment was performed if it was not.

Final deliverable: working changes in the actual repository, a concise change log, actual test results, necessary configuration/migration instructions, and a list of unresolved issues with reasons. Do not deliver a standalone prototype or a new plan in place of implementation.

**Start now: inspect the repository and baseline, then implement Stage A and continue through the remaining stages. Use first principles to remove unnecessary work and second-order thinking to prevent duplicated data, broken dependencies and downstream inconsistencies.**
