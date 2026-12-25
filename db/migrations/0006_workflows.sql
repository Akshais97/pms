-- Workflow completion (CLIENT_PENDING_IMPLEMENTATION.md stages A–F). Additive only.
-- Every new column is nullable or has a default, so a build that predates this migration keeps working.

/* ---------------------------------------------------------------- A. published report dates */
-- The calendar date the agency entered ("data as of"), kept separately from the stored instant.
alter table portal.published_reports add column if not exists data_as_of_date date;

/* ---------------------------------------------------------------- B. projects, tasks and briefs */
alter table portal.projects add column if not exists created_by uuid;
-- A project created from an accepted brief. Unique, so a retried acceptance never creates a second project.
alter table portal.projects add column if not exists source_brief_id uuid references portal.briefs(id);
create unique index if not exists projects_source_brief_uq on portal.projects(source_brief_id) where source_brief_id is not null;
alter table portal.projects add column if not exists template_key text;

-- Agency-defined order inside a project. Ordering never changes depends_on.
alter table portal.tasks add column if not exists sort_order integer;
alter table portal.tasks add column if not exists template_step text;

-- A one-off request may arrive before a project exists. Monthly briefs always belong to a project.
alter table portal.briefs alter column project_id drop not null;
alter table portal.briefs add constraint briefs_project_for_monthly check (project_id is not null or kind = 'one_off') not valid;

/* ---------------------------------------------------------------- C. scope ledger */
-- The exact approved version that qualified as the delivery (a revision never adds a second delivery).
alter table portal.deliveries add column if not exists version_id uuid references portal.versions(id);
alter table portal.deliveries add column if not exists note text not null default '';
alter table portal.scope_lines add column if not exists updated_by uuid;
alter table portal.scope_lines add column if not exists updated_at timestamptz;

/* ---------------------------------------------------------------- D. report review and published metrics */
-- Existing rows were shared at upload, so the default keeps them published.
alter table portal.social_reports add column if not exists status text not null default 'published';
alter table portal.social_reports add constraint social_reports_status_chk
  check (status in ('processing','draft','published','failed','unpublished','replaced')) not valid;
alter table portal.social_reports add column if not exists period text;
alter table portal.social_reports add constraint social_reports_period_chk check (period is null or period ~ '^\d{4}-\d{2}$') not valid;
alter table portal.social_reports add column if not exists revision integer not null default 1;
alter table portal.social_reports add column if not exists published_at timestamptz;
alter table portal.social_reports add column if not exists published_by uuid;
alter table portal.social_reports add column if not exists unpublished_at timestamptz;
alter table portal.social_reports add column if not exists replaces_id uuid references portal.social_reports(id);
alter table portal.social_reports add column if not exists extractor text;
alter table portal.social_reports add column if not exists error_category text;
alter table portal.social_reports add column if not exists attempts integer not null default 0;
alter table portal.social_reports add column if not exists updated_at timestamptz not null default now();
create index if not exists social_reports_status_idx on portal.social_reports(account_id, status, period);

-- One row per reported channel metric. The published revision's rows are the performance dataset.
create table if not exists portal.report_metrics (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references portal.social_reports(id),
  tenant_id uuid not null,
  account_id uuid not null,
  platform text not null,
  metric_key text not null check (metric_key ~ '^[A-Za-z0-9:_-]{1,60}$'),
  label text not null,
  value numeric,
  unit text not null check (unit in ('count','percent')),
  page integer check (page is null or page >= 1),
  -- extracted: read from the PDF text; uncertain: needs a person to check; confirmed/corrected: reviewed; manual: typed in.
  status text not null default 'extracted' check (status in ('extracted','uncertain','confirmed','corrected','manual')),
  source text not null default 'text' check (source in ('text','ai','manual')),
  extracted_value numeric,
  note text not null default '',
  updated_by uuid,
  updated_at timestamptz not null default now(),
  unique (report_id, platform, metric_key)
);
create index if not exists report_metrics_account_idx on portal.report_metrics(account_id, platform, metric_key);

-- Existing analyses become metric rows; the stated period becomes YYYY-MM when it matches the parser's format.
insert into portal.report_metrics(report_id, tenant_id, account_id, platform, metric_key, label, value, unit, page, extracted_value)
select r.id, r.tenant_id, r.account_id, ch->>'name', m->>'key', m->>'label', (m->>'value')::numeric, m->>'unit', nullif(m->>'page','')::int, (m->>'value')::numeric
  from portal.social_reports r
  cross join lateral jsonb_array_elements(coalesce(r.analysis->'channels','[]'::jsonb)) ch
  cross join lateral jsonb_array_elements(coalesce(ch->'metrics','[]'::jsonb)) m
 where m->>'unit' in ('count','percent') and (m->>'key') ~ '^[A-Za-z0-9:_-]{1,60}$' and (m->>'value') ~ '^-?\d+(\.\d+)?$'
on conflict (report_id, platform, metric_key) do nothing;
update portal.social_reports
   set period = to_char(to_date(substring(analysis->>'period' from '^([A-Za-z]+) ') || ' ' || substring(analysis->>'period' from '(\d{4})$'), 'FMMonth YYYY'), 'YYYY-MM'),
       published_at = coalesce(published_at, created_at), published_by = coalesce(published_by, created_by)
 where status = 'published' and period is null
   and analysis->>'period' ~ '^(January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2} - [A-Za-z]+ \d{1,2}, \d{4}$';
update portal.social_reports set published_at = coalesce(published_at, created_at), published_by = coalesce(published_by, created_by) where status = 'published';

/* ---------------------------------------------------------------- E. campaign calendar, meetings, brand hub */
alter table portal.deliverables add column if not exists format text;
alter table portal.deliverables add column if not exists schedule_version_id uuid references portal.versions(id);
alter table portal.deliverables add column if not exists went_live_at timestamptz;
alter table portal.deliverables add column if not exists went_live_by uuid;
alter table portal.deliverables add column if not exists post_url text;

-- A converted follow-up points at its task; the task then owns the deadline and completion.
alter table portal.meeting_items add column if not exists task_id uuid references portal.tasks(id);
create unique index if not exists meeting_items_task_uq on portal.meeting_items(task_id) where task_id is not null;

-- Brand Hub: explicit client sharing, simple folders and revision history (asset_id groups revisions).
alter table portal.files add column if not exists folder text;
alter table portal.files add column if not exists title text;
alter table portal.files add column if not exists asset_id uuid;
alter table portal.files add column if not exists asset_revision integer;
alter table portal.files add column if not exists client_shared_at timestamptz;
alter table portal.files add column if not exists client_shared_by uuid;
alter table portal.files add column if not exists superseded_at timestamptz;
alter table portal.files add column if not exists scan_result text;
create unique index if not exists files_asset_revision_uq on portal.files(asset_id, asset_revision) where asset_id is not null;

/* ---------------------------------------------------------------- F. creative QA runs */
create table if not exists portal.qa_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  version_id uuid not null references portal.versions(id),
  manifest_hash text not null,
  brief_id uuid references portal.briefs(id),
  brief_submission_id uuid references portal.brief_submissions(id),
  brand_file_id uuid references portal.files(id),
  requirements jsonb not null,
  findings jsonb not null,
  extractor text not null,
  created_by uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists qa_runs_version_idx on portal.qa_runs(version_id, created_at desc);
