# Pending implementations

This inventory covers demo data, partially implemented workflows, and production dependencies found in the client portal. It distinguishes code that already exists from work still needed and records the checks performed during the audit.

## 1. Report uploads, extraction, and publishing

**Social Media Report already extracts metrics from supported PDFs.** Running the parser locally on the private September report identified September 1–30, 2026, returned 9 Instagram and 8 Facebook metric entries, and found 6 featured creatives. The individual values were not independently checked against the PDF.

| Area | Current behavior and remaining work |
| --- | --- |
| Social PDF extraction | The upload flow stores a private source PDF, extracts recognised metrics and page references, and saves the analysis. Text-based PDFs are supported up to 20 MB and 60 pages. The parser relies on known labels and their positions. Test additional layouts and flag ambiguous or incomplete extraction. Add OCR if scanned reports are in scope. [Parser](lib/server/services/social-pdf.ts) |
| Review and publishing | **Analyse and share** publishes immediately. Workspace members can publish analysis from a PDF they uploaded, including client members. Add draft, correction, approval, replacement, and unpublish controls with appropriate roles. The optional AI call only orders dashboard sections. [Social report service](lib/server/services/social-reports.ts) |
| September sample | The account-specific sample is read from a private file and can appear before the report storage migration is applied. Verify migration and private storage on the deployment, and upload the report through the normal library workflow when it should become a workspace record. [Migration](db/migrations/0004_social_reports.sql) |
| Published reports | The agency enters headline figures manually and can attach a PDF. This workflow does not call the social parser or populate charts from the attachment. Connect extraction to a reviewable report draft. [Publishing form](components/PublishedReports.tsx) |
| Published report date | The form defaults **Data as of** to today and submits 23:59 UTC. The server rejects future timestamps, so the default can fail. Align the date input with the server's freshness validation. [Form](components/PublishedReports.tsx) and [publishing service](lib/server/services/collab.ts) |
| Client access to published report PDFs | The published report attachment links to a file handler that checks published creative versions and submitted briefs but omits published report attachments. Add the report association to the access check so clients can download PDFs attached to reports they can see. [Download checks](lib/server/services/files.ts) |
| Channel performance and exports | Collaboration metrics and their exports query portal records. The main **Channel performance** panel is hardcoded to “Not connected.” Social metrics remain on the Social Media Report page. A shared performance dataset, source integrations, cross-month comparisons, and performance exports are missing. [Reporting page](app/w/%5BclientId%5D/reports/page.tsx) and [CSV export](lib/server/services/reports.ts) |

## 2. Demo and preview features

| Feature | Current behavior and remaining work |
| --- | --- |
| Scope of Work counts | The configured account displays sample deliveries in place of the actual ledger. February's **24 of 28** is calculated for the preview. The table and charts use the same preview, while the assistant reads the actual ledger and can give different numbers. Clients can already request additional work, and quoting and decisions use persisted records. Add agency controls to maintain monthly scope and record deliveries through the existing delivery API. [Scope display](components/scope/ScopeSummary.tsx) and [scope service](lib/server/services/scope.ts) |
| Approval Studio version history | Selected one-image deliverables show a second entry titled **Approved Version** that reuses the V1 artwork. The extra entry and sample comments are display-only. Real uploads, QA, publication, feedback, and decisions already exist. Replace preview history with published versions, real comments, and decision receipts as they become available. [Approval viewer](app/w/%5BclientId%5D/approvals/%5BdeliverableId%5D/page.tsx) and [review service](lib/server/services/reviews.ts) |
| Recurring campaign Gantt | The default view calculates an eight-step template with a March 2027 starting month. **Live projects** reads saved work. Dragging in either view is intentionally a what-if preview. Add a workflow to create a real monthly project from the template, including tasks, owners, dependencies, and deadlines. [Gantt page](app/w/%5BclientId%5D/gantt/page.tsx) and [campaign template](lib/shared/campaign-plan.ts) |
| Landing-page chart | The public showcase illustrates reporting with fixed campaign figures. It has no workspace data source. [Showcase chart](components/kit/charts.tsx) |

## 3. Working features with missing steps

| Area | Current behavior and remaining work |
| --- | --- |
| Projects, tasks, and ERP integration | The portal uses its own schema. Existing project and task records power the views. There is no ERP sync or complete agency workflow to create projects and tasks, assign owners, edit dependencies, record task completion, or reorder project tasks. The Inbox already supports personal ordering. [Portal architecture](README.md) and [projects API](app/api/portal/clients/%5BclientId%5D/projects/route.ts) |
| Briefs and requests | Drafts, attachments, submission, agency review, and clarification are persisted. Creating a brief requires an existing project. Add the handoff from an accepted brief or one-off request to a new project and assigned production tasks. [Brief service](lib/server/services/briefs.ts) |
| Campaign Calendar | Scheduling saves a proposed time and channel. It does not publish to social platforms or confirm that content went live. Campaign names and creative notes display when populated, but the forms do not manage them. Campaign planning and filters for campaign, channel, format, and approval state are missing. Use the account timezone for editing as well as display so dates stay consistent across browsers. [Campaign Calendar](app/w/%5BclientId%5D/campaigns/page.tsx) and [scheduling service](lib/server/services/collab.ts) |
| Meetings and Overall Calendar | Meetings, decisions, assigned follow-ups, and Inbox entries are persisted. Follow-ups remain meeting items rather than project tasks. Overall Calendar queries task, brief, and review deadlines, leaving out meeting dates and follow-up due dates. External calendar sync and automatic conferencing links are missing. [Meeting service](lib/server/services/collab.ts) and [calendar query](lib/server/services/workspace.ts) |
| Files & Brand Hub | Uploads and authorised downloads work. Folder views group files by a fixed set of purposes. Custom folders, a way to share standalone brand assets, and asset revision history are missing. Agency-uploaded brand files do not automatically appear in the client's library. File verification checks type, size, and hash. The pilot has no malware scanner. [Files page](app/w/%5BclientId%5D/files/page.tsx) and [file service](lib/server/services/files.ts) |
| Creative QA | Measurements and saved manual sign-off work. Reviewers supply or select copy, offer terms, dimensions, colours, and references. QA does not automatically pull approved brief and brand rules or extract text from artwork. Logo comparison is an optional configured model call. [QA form](components/quality/VersionQuality.tsx) and [logo comparison](lib/server/services/quality-logo.ts) |
| Assistant and daily briefing | The assistant has real read-only tools and falls back to the action queue. The tools cannot read uploaded social reports or use the exact project and date filters from Reporting & Analytics. The daily briefing is calculated when fetched. [Assistant service](lib/server/services/assistant.ts) |
| Google sign-in and SSO | The Google button displays an unavailable message. Google OAuth and SSO are missing. Email/password and password recovery are implemented separately. [Sign-in UI](components/Landing.tsx) |
| Scheduled jobs and email | The worker, retries, reminders, and overdue sweep exist. The checked-in Vercel cron runs daily, with extra execution triggered by traffic. This alone cannot guarantee timely reminders during quiet periods. Verify the active schedule, SMTP delivery, and password reset delivery on the deployment. Without SMTP credentials, the Vercel worker holds mail in the outbox. [Cron configuration](vercel.json) and [job service](lib/server/services/jobs.ts) |

## Suggested build order

1. Connect PDF extraction to an agency review-and-publish workflow. Fix report freshness validation and client attachment access.
2. Add agency controls for maintaining monthly scope and recording actual deliveries. Use those records across the scope screen and assistant.
3. Create real monthly projects and tasks from the recurring campaign template. Connect accepted brief handoff, calendar entries, and reminders to those records.

## Verification

- All 56 unit tests passed during the audit.
- The private September PDF ran through the parser locally. Individual metrics were not independently checked against the source.
- An existing browser test covers synthetic PDF upload, metric rendering, and denial of cross-account access to the source. The browser and database suites were not rerun during the audit. [Report upload browser test](tests/e2e/kit.spec.ts)
- Signed-in production upload, storage configuration, scheduled job delivery, SMTP, and password recovery were not verified during this audit.
