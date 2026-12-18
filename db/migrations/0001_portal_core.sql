-- Client portal core schema. Additive only: everything lives in the `portal` schema.
-- No ERP (`erp`, `public`, `auth`) object is created, altered or dropped here.
-- UUID ids, UTC instants, integer minutes, integer minor currency units.

create schema if not exists portal;

create table if not exists portal.tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

-- A client account (ERP equivalent: erp.Client).
create table if not exists portal.accounts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references portal.tenants(id),
  name text not null,
  timezone text not null default 'Asia/Kolkata',
  portal_enabled boolean not null default false,
  -- Working calendar and policy settings; validated by the app before use.
  settings jsonb not null default '{}'::jsonb,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);

-- Identity comes from Supabase Auth. This row mirrors the auth user id.
create table if not exists portal.users (
  id uuid primary key,
  tenant_id uuid not null references portal.tenants(id),
  email text not null,
  display_name text not null,
  side text not null check (side in ('client','agency')),
  active boolean not null default true,
  is_synthetic boolean not null default false,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);

-- ERP equivalent: erp.ClientUser plus capability grants.
create table if not exists portal.memberships (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  user_id uuid not null,
  role text not null check (role in ('client_contributor','client_approver','agency_member','agency_pm')),
  -- e.g. approve_creative, approve_commercial, client_admin
  capabilities text[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (account_id, user_id),
  foreign key (tenant_id, account_id) references portal.accounts(tenant_id, id),
  foreign key (tenant_id, user_id) references portal.users(tenant_id, id)
);

-- ERP equivalent: erp.Workflow (one occurrence per period).
create table if not exists portal.projects (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  name text not null,
  description text not null default '',
  period text check (period ~ '^\d{4}-\d{2}$'),
  series_key text,
  published boolean not null default false,
  pm_user_id uuid,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  unique (tenant_id, account_id, id),
  foreign key (tenant_id, account_id) references portal.accounts(tenant_id, id)
);
create unique index if not exists projects_series_period_uq on portal.projects(account_id, series_key, period) where series_key is not null;

create table if not exists portal.tasks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  project_id uuid not null,
  title text not null,
  body text not null default '',
  workstream text not null default 'general',
  side text not null check (side in ('client','agency','external')),
  shared boolean not null default false,
  stage text not null default 'planned' check (stage in ('planned','in_progress','awaiting_client','in_review','complete','cancelled')),
  owner_user_id uuid,
  owner_label text,
  depends_on uuid[] not null default '{}',
  duration_minutes integer check (duration_minutes is null or duration_minutes >= 0),
  original_due timestamptz,
  forecast_due timestamptz,
  forecast_provisional boolean not null default false,
  agreed_due timestamptz,
  actual_at timestamptz,
  internal_due timestamptz,       -- private, never selected for client views
  internal_notes text,            -- private, never selected for client views
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, account_id, project_id) references portal.projects(tenant_id, account_id, id)
);
create index if not exists tasks_scope_idx on portal.tasks(tenant_id, account_id, project_id, stage);

create table if not exists portal.files (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  storage_key text not null unique,
  filename text not null,
  declared_mime text not null,
  verified_mime text,
  bytes integer,
  sha256 text,
  state text not null default 'pending' check (state in ('pending','clean','rejected','expired')),
  visibility text not null default 'private' check (visibility in ('private','shared')),
  purpose text not null check (purpose in ('brief','version','reference','brand')),
  owner_user_id uuid not null,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  foreign key (tenant_id, account_id) references portal.accounts(tenant_id, id)
);
create index if not exists files_scope_idx on portal.files(tenant_id, account_id, state);

create table if not exists portal.briefs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  project_id uuid not null,
  kind text not null check (kind in ('monthly','one_off')),
  title text not null,
  status text not null default 'draft' check (status in ('draft','shared_partial','submitted','clarification_requested','accepted')),
  draft jsonb not null default '{}'::jsonb,
  draft_file_ids uuid[] not null default '{}',
  due_at timestamptz,
  owner_user_id uuid,
  first_receipt_at timestamptz,
  complete_receipt_at timestamptz,
  accepted_at timestamptz,
  accepted_by uuid,
  clarification jsonb,
  created_by uuid not null,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, account_id, project_id) references portal.projects(tenant_id, account_id, id)
);

create table if not exists portal.brief_submissions (
  id uuid primary key default gen_random_uuid(),
  brief_id uuid not null references portal.briefs(id),
  seq integer not null,
  mode text not null check (mode in ('partial','complete')),
  fields jsonb not null,
  missing text[] not null default '{}',
  file_ids uuid[] not null default '{}',
  submitted_by uuid not null,
  submitted_at timestamptz not null,
  unique (brief_id, seq)
);

create table if not exists portal.brief_reviews (
  id uuid primary key default gen_random_uuid(),
  brief_id uuid not null references portal.briefs(id),
  submission_id uuid not null references portal.brief_submissions(id),
  outcome text not null check (outcome in ('accepted','clarification_requested')),
  accepted_fields text[] not null default '{}',
  requested_fields text[] not null default '{}',
  reason text,
  input_due_at timestamptz,
  reviewer_id uuid not null,
  decided_at timestamptz not null
);

create table if not exists portal.deliverables (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  project_id uuid not null,
  task_id uuid references portal.tasks(id),
  title text not null,
  category text not null,
  active_version_id uuid,
  released_version_id uuid,
  revision integer not null default 1,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, account_id, project_id) references portal.projects(tenant_id, account_id, id)
);

create table if not exists portal.versions (
  id uuid primary key default gen_random_uuid(),
  deliverable_id uuid not null references portal.deliverables(id),
  seq integer not null,
  status text not null default 'draft' check (status in ('draft','qa_passed','in_review','changes_requested','approved','superseded')),
  caption text not null default '',
  change_note text not null default '',
  manifest_hash text not null,
  submitted_by uuid not null,
  created_at timestamptz not null default now(),
  qa_by uuid,
  qa_at timestamptz,
  qa_checks jsonb,
  published_by uuid,
  published_at timestamptz,
  reviewer_user_id uuid,
  review_due_at timestamptz,
  unique (deliverable_id, seq)
);
create index if not exists versions_review_idx on portal.versions(reviewer_user_id, status);

create table if not exists portal.version_files (
  version_id uuid not null references portal.versions(id),
  slide_no integer not null check (slide_no >= 1),
  file_id uuid not null references portal.files(id),
  primary key (version_id, slide_no)
);

-- One terminal decision per version, enforced by the unique key.
create table if not exists portal.decisions (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null unique references portal.versions(id),
  deliverable_id uuid not null references portal.deliverables(id),
  outcome text not null check (outcome in ('approved','changes_requested')),
  note text not null default '',
  pin_ids uuid[] not null default '{}',
  decided_by uuid not null,
  decided_at timestamptz not null
);

create table if not exists portal.threads (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  project_id uuid not null,
  anchor_kind text not null check (anchor_kind in ('project','task','version','pin')),
  anchor_id uuid not null,
  title text not null default '',
  last_seq integer not null default 0,
  created_at timestamptz not null default now(),
  unique (anchor_kind, anchor_id)
);

create table if not exists portal.messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references portal.threads(id),
  seq integer not null,
  author_id uuid not null,
  parent_id uuid references portal.messages(id),
  body text not null check (length(body) between 1 and 5000),
  mentions uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  unique (thread_id, seq)
);

create table if not exists portal.pins (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references portal.versions(id),
  file_id uuid not null references portal.files(id),
  slide_no integer not null,
  x double precision not null check (x >= 0 and x <= 1),
  y double precision not null check (y >= 0 and y <= 1),
  category text not null default 'whole_asset',
  thread_id uuid not null references portal.threads(id),
  number integer not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (version_id, number)
);

create table if not exists portal.read_cursors (
  user_id uuid not null,
  thread_id uuid not null references portal.threads(id),
  last_seq integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, thread_id)
);

create table if not exists portal.notifications (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  user_id uuid not null,
  kind text not null,
  title text not null,
  body text not null default '',
  link text not null,
  dedupe_key text not null unique,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on portal.notifications(user_id, account_id, read_at);

create table if not exists portal.outbox (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  user_id uuid not null,
  to_email text not null,
  subject text not null,
  body text not null,
  dedupe_key text not null unique,
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','unknown','cancelled')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  lease_until timestamptz,
  last_error_category text,
  provider_ref text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists outbox_pending_idx on portal.outbox(status, next_attempt_at);

create table if not exists portal.command_receipts (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  account_id uuid not null,
  command text not null,
  request_id text not null,
  payload_hash text not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  unique (actor_id, account_id, command, request_id)
);

-- Client-safe activity only. Internal before/after payloads stay in the ERP.
create table if not exists portal.activity (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  project_id uuid,
  actor_id uuid,
  kind text not null,
  subject_kind text not null,
  subject_id uuid not null,
  summary text not null,
  client_visible boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists activity_scope_idx on portal.activity(account_id, project_id, created_at desc);

create table if not exists portal.blockers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  project_id uuid not null,
  brief_id uuid references portal.briefs(id),
  task_id uuid references portal.tasks(id),
  episode_key text not null unique,
  side text not null check (side in ('client','agency','external','unresolved')),
  cause text not null,
  next_action text not null,
  due_at timestamptz not null,
  opened_at timestamptz not null,
  resolved_at timestamptz,
  resolution text
);

create table if not exists portal.scope_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  period text not null check (period ~ '^\d{4}-\d{2}$'),
  category text not null,
  original_units integer not null check (original_units >= 0),
  revision integer not null default 1,
  unique (account_id, period, category)
);

create table if not exists portal.change_requests (
  id uuid primary key default gen_random_uuid(),
  scope_line_id uuid not null references portal.scope_lines(id),
  units integer not null check (units > 0),
  reason text not null,
  status text not null default 'requested' check (status in ('requested','quoted','approved','declined')),
  quote_revision integer not null default 0,
  cost_minor integer,
  currency text,
  schedule_impact text,
  requested_by uuid not null,
  decided_by uuid,
  decided_at timestamptz,
  revision integer not null default 1,
  created_at timestamptz not null default now()
);

create table if not exists portal.deliveries (
  id uuid primary key default gen_random_uuid(),
  scope_line_id uuid not null references portal.scope_lines(id),
  deliverable_id uuid not null references portal.deliverables(id),
  recorded_by uuid not null,
  recorded_at timestamptz not null default now(),
  unique (scope_line_id, deliverable_id)
);

create table if not exists portal.job_runs (
  job text primary key,
  lease_until timestamptz,
  last_started_at timestamptz,
  last_finished_at timestamptz
);
