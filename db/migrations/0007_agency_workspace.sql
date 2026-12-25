-- The agency workspace (AGENCY_DECISIONS.md): clients, intake, production, schedule, commercial, team, reporting, admin.
-- Additive only. Every new column is nullable or has a default, so a build that predates this migration keeps working.
-- Anything the client must never see lives in its own table, so no client query can select it by accident.

/* ---------------------------------------------------------------- A. people */
-- Agency administrator for the whole tenant: sets up clients, roles and templates. Account data still needs a membership.
alter table portal.users add column if not exists agency_admin boolean not null default false;
alter table portal.users add column if not exists job_title text;
-- Working minutes a week. Null means the full working week of the calendar in use.
alter table portal.users add column if not exists weekly_minutes integer check (weekly_minutes is null or weekly_minutes between 0 and 10080);

create table if not exists portal.absences (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  user_id uuid not null,
  starts_on date not null,
  ends_on date not null,
  kind text not null default 'leave' check (kind in ('leave','sick','other')),
  note text not null default '',
  cover_user_id uuid,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  check (ends_on >= starts_on),
  check (cover_user_id is null or cover_user_id <> user_id),
  foreign key (tenant_id, user_id) references portal.users(tenant_id, id)
);
create index if not exists absences_scope_idx on portal.absences(tenant_id, starts_on, ends_on);

/* ---------------------------------------------------------------- B. private client records */
create table if not exists portal.client_profiles (
  account_id uuid primary key references portal.accounts(id),
  tenant_id uuid not null references portal.tenants(id),
  status text not null default 'active' check (status in ('onboarding','active','paused','ended')),
  contract_start date,
  contract_end date,
  retainer_minor bigint check (retainer_minor is null or retainer_minor >= 0),
  currency text check (currency is null or currency ~ '^[A-Z]{3}$'),
  terms text not null default '',
  revision integer not null default 1,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
create table if not exists portal.client_contacts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  name text not null,
  role_title text not null default '',
  email text not null default '',
  phone text not null default '',
  note text not null default '',
  is_primary boolean not null default false,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  archived_at timestamptz,
  foreign key (tenant_id, account_id) references portal.accounts(tenant_id, id)
);
create index if not exists client_contacts_idx on portal.client_contacts(account_id);
create table if not exists portal.client_notes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  body text not null check (length(body) between 1 and 5000),
  pinned boolean not null default false,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  archived_at timestamptz,
  foreign key (tenant_id, account_id) references portal.accounts(tenant_id, id)
);
create index if not exists client_notes_idx on portal.client_notes(account_id, created_at desc);

/* ---------------------------------------------------------------- C. briefs */
-- The task this brief satisfies (the first step of a monthly campaign).
alter table portal.briefs add column if not exists task_id uuid references portal.tasks(id);
alter table portal.briefs add column if not exists assignee_user_id uuid;
-- The agency's own deadline for reviewing a complete submission.
alter table portal.briefs add column if not exists review_due_at timestamptz;
-- A clarification has its own deadline, so the original due date stays on record.
alter table portal.briefs add column if not exists clarification_due_at timestamptz;
alter table portal.briefs add column if not exists closed_at timestamptz;
alter table portal.briefs add column if not exists closed_kind text check (closed_kind is null or closed_kind in ('declined','cancelled'));
alter table portal.briefs add column if not exists closed_reason text;
alter table portal.briefs add column if not exists closed_by uuid;
-- The client asks to change an accepted brief; the agency opens or refuses the amendment.
alter table portal.briefs add column if not exists amend_requested_at timestamptz;
alter table portal.briefs add column if not exists amend_requested_by uuid;
alter table portal.briefs add column if not exists amend_request text;
alter table portal.brief_submissions add column if not exists review_due_at timestamptz;

/* ---------------------------------------------------------------- D. production */
alter table portal.deliverables add column if not exists owner_user_id uuid;
alter table portal.deliverables add column if not exists stage text not null default 'queued' check (stage in ('queued','making'));
alter table portal.deliverables add column if not exists board_order double precision not null default extract(epoch from clock_timestamp());
alter table portal.deliverables add column if not exists internal_due timestamptz;
alter table portal.deliverables add column if not exists estimated_minutes integer check (estimated_minutes is null or estimated_minutes >= 0);
alter table portal.deliverables add column if not exists revision_due_at timestamptz;
alter table portal.deliverables add column if not exists archived_at timestamptz;
-- The agency deadline each change request started, kept with the decision for reporting.
alter table portal.decisions add column if not exists revision_due_at timestamptz;

-- Brand manager review before quality check and release. One open request per version.
create table if not exists portal.internal_reviews (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references portal.versions(id),
  reviewer_user_id uuid,
  requested_by uuid not null,
  requested_at timestamptz not null,
  due_at timestamptz,
  outcome text check (outcome is null or outcome in ('approved','changes_requested','withdrawn')),
  note text not null default '',
  decided_by uuid,
  decided_at timestamptz
);
create unique index if not exists internal_reviews_open_uq on portal.internal_reviews(version_id) where outcome is null;
create index if not exists internal_reviews_version_idx on portal.internal_reviews(version_id);

-- Comments the agency writes on work the client hasn't received stay with the agency, also after release.
alter table portal.pins add column if not exists internal boolean not null default false;

/* ---------------------------------------------------------------- E. dates and delays */
alter table portal.tasks add column if not exists estimated_minutes integer check (estimated_minutes is null or estimated_minutes >= 0);
alter table portal.tasks add column if not exists change_request_id uuid references portal.change_requests(id);
create index if not exists tasks_owner_idx on portal.tasks(owner_user_id) where owner_user_id is not null;

create table if not exists portal.date_changes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  task_id uuid not null references portal.tasks(id),
  field text not null check (field in ('original','agreed','internal')),
  before_at timestamptz,
  after_at timestamptz,
  reason text not null default '',
  changed_by uuid not null,
  changed_at timestamptz not null default now()
);
create index if not exists date_changes_task_idx on portal.date_changes(task_id, changed_at desc);

-- Automatic task delays count only dates due after this moment. Work that was already late when this
-- feature arrived never turns into a wave of new delays and emails.
alter table portal.accounts add column if not exists delays_from timestamptz not null default now();

-- A one-off request can be late before it has a project.
alter table portal.blockers alter column project_id drop not null;
alter table portal.blockers add column if not exists deliverable_id uuid references portal.deliverables(id);
alter table portal.blockers add column if not exists owner_user_id uuid;
alter table portal.blockers add column if not exists disputed_at timestamptz;
alter table portal.blockers add column if not exists disputed_by uuid;
alter table portal.blockers add column if not exists dispute_note text;
alter table portal.blockers add column if not exists dispute_answer text;
alter table portal.blockers add column if not exists dispute_closed_at timestamptz;
-- Recorded by mistake: kept for history, left out of every total.
alter table portal.blockers add column if not exists voided_at timestamptz;
create index if not exists blockers_scope_idx on portal.blockers(account_id, resolved_at, voided_at);

create table if not exists portal.blocker_corrections (
  id uuid primary key default gen_random_uuid(),
  blocker_id uuid not null references portal.blockers(id),
  before jsonb not null,
  after jsonb not null,
  reason text not null check (length(reason) between 1 and 2000),
  corrected_by uuid not null,
  corrected_at timestamptz not null
);
create index if not exists blocker_corrections_idx on portal.blocker_corrections(blocker_id, corrected_at);

/* ---------------------------------------------------------------- F. commercial */
alter table portal.change_requests add column if not exists estimated_minutes integer check (estimated_minutes is null or estimated_minutes >= 0);
alter table portal.change_requests add column if not exists decision_note text;
create table if not exists portal.change_quotes (
  id uuid primary key default gen_random_uuid(),
  change_id uuid not null references portal.change_requests(id),
  seq integer not null,
  units integer not null,
  cost_minor integer not null,
  currency text not null,
  schedule_impact text not null default '',
  estimated_minutes integer,
  quoted_by uuid not null,
  quoted_at timestamptz not null,
  unique (change_id, seq)
);

/* ---------------------------------------------------------------- G. reporting */
create table if not exists portal.report_drafts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  period text not null check (period ~ '^\d{4}-\d{2}$'),
  title text not null default '',
  summary text not null default '',
  highlights jsonb not null default '[]'::jsonb,
  file_id uuid references portal.files(id),
  data_as_of date,
  revision integer not null default 1,
  created_by uuid not null,
  updated_by uuid not null,
  updated_at timestamptz not null default now(),
  published_report_id uuid references portal.published_reports(id),
  discarded_at timestamptz,
  foreign key (tenant_id, account_id) references portal.accounts(tenant_id, id)
);
create unique index if not exists report_drafts_open_uq on portal.report_drafts(account_id, period) where published_report_id is null and discarded_at is null;

/* ---------------------------------------------------------------- H. agency-wide settings and receipts */
create table if not exists portal.agency_settings (
  tenant_id uuid primary key references portal.tenants(id),
  campaign_rules jsonb not null default '{}'::jsonb,
  revision integer not null default 1,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
-- Commands that belong to the agency, not to one client account (absences, new clients, the template).
create table if not exists portal.agency_receipts (
  actor_id uuid not null,
  command text not null,
  request_id text not null,
  payload_hash text not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (actor_id, command, request_id)
);
create table if not exists portal.agency_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references portal.tenants(id),
  actor_id uuid not null,
  kind text not null,
  summary text not null,
  created_at timestamptz not null default now()
);
create index if not exists agency_log_idx on portal.agency_log(tenant_id, created_at desc);
