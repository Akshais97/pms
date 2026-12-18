-- Meetings & decisions, personal reminders, campaign publishing dates, date proposals,
-- published reports, manually raised blockers and per-user preferences. Additive only.

create table if not exists portal.meetings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  project_id uuid,
  title text not null,
  starts_at timestamptz not null,
  duration_minutes integer not null default 30 check (duration_minutes between 5 and 480),
  location text not null default '',
  agenda text not null default '',
  notes text not null default '',
  status text not null default 'scheduled' check (status in ('scheduled','held','cancelled')),
  attendee_ids uuid[] not null default '{}',
  created_by uuid not null,
  revision integer not null default 1,
  created_at timestamptz not null default now()
);
create index if not exists meetings_account_idx on portal.meetings(account_id, starts_at);

create table if not exists portal.meeting_items (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references portal.meetings(id),
  account_id uuid not null,
  kind text not null check (kind in ('decision','action')),
  body text not null,
  owner_user_id uuid,
  due_at timestamptz,
  done_at timestamptz,
  done_by uuid,
  created_by uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists meeting_items_meeting_idx on portal.meeting_items(meeting_id);

create table if not exists portal.reminders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  user_id uuid not null,
  title text not null,
  remind_at timestamptz not null,
  link text not null default '',
  fired_at timestamptz,
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists reminders_user_idx on portal.reminders(user_id, account_id, remind_at);
create index if not exists reminders_due_idx on portal.reminders(remind_at) where fired_at is null and done_at is null;

alter table portal.deliverables add column if not exists publish_at timestamptz;
alter table portal.deliverables add column if not exists channel text not null default '';

create table if not exists portal.date_proposals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  task_id uuid not null references portal.tasks(id),
  proposed_due timestamptz not null,
  previous_due timestamptz,
  reason text not null,
  status text not null default 'proposed' check (status in ('proposed','accepted','declined','withdrawn')),
  proposed_by uuid not null,
  decided_by uuid,
  decided_at timestamptz,
  decision_note text not null default '',
  revision integer not null default 1,
  created_at timestamptz not null default now()
);
create unique index if not exists date_proposals_one_open on portal.date_proposals(task_id) where status = 'proposed';

create table if not exists portal.published_reports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  project_id uuid,
  period text not null check (period ~ '^\d{4}-\d{2}$'),
  title text not null,
  summary text not null default '',
  highlights jsonb not null default '[]',
  file_id uuid references portal.files(id),
  data_as_of timestamptz not null,
  published_by uuid not null,
  published_at timestamptz not null default now()
);
create index if not exists published_reports_account_idx on portal.published_reports(account_id, period desc);

alter table portal.blockers add column if not exists raised_by uuid;
alter table portal.blockers add column if not exists resolved_by uuid;

create table if not exists portal.user_prefs (
  user_id uuid not null,
  account_id uuid not null,
  key text not null,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, account_id, key)
);
