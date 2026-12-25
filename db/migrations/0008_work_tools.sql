-- Working tools (PMS_FEATURES_PLAN.md): comments that carry work, answers to invitations, deadline and scope alerts,
-- the day plan, and changes proposed by the assistant and confirmed by a person.
-- Additive only. Every new column is nullable or has a default, so a build that predates this migration keeps working.

/* ---------------------------------------------------------------- F1 comments */
alter table portal.messages add column if not exists attachments uuid[] not null default '{}';
-- The message this one was forwarded from, in the same account.
alter table portal.messages add column if not exists forwarded_from uuid references portal.messages(id);
-- Taken back by the assistant's undo. The row stays, the text is no longer shown.
alter table portal.messages add column if not exists removed_at timestamptz;
create index if not exists messages_attachments_idx on portal.messages using gin (attachments);
alter table portal.files add column if not exists from_comment boolean not null default false;
alter table portal.tasks add column if not exists source_message_id uuid references portal.messages(id);
create index if not exists tasks_source_message_idx on portal.tasks(source_message_id) where source_message_id is not null;

/* ---------------------------------------------------------------- F2 invitations */
alter table portal.meetings add column if not exists kind text not null default 'meeting' check (kind in ('meeting','event'));
-- The time before the last reschedule, so it can be put back.
alter table portal.meetings add column if not exists previous_starts_at timestamptz;
create table if not exists portal.meeting_responses (
  meeting_id uuid not null references portal.meetings(id),
  user_id uuid not null,
  answer text not null check (answer in ('accepted','declined','suggested')),
  suggested_at timestamptz,
  note text not null default '' check (length(note) <= 500),
  -- An answer is for one start time. Moving the meeting asks again.
  for_starts_at timestamptz not null,
  responded_at timestamptz not null,
  primary key (meeting_id, user_id),
  check ((answer = 'suggested') = (suggested_at is not null))
);

/* ---------------------------------------------------------------- F5 history */
-- When work really began. Older rows stay null and use their planned start.
alter table portal.tasks add column if not exists started_at timestamptz;

/* ---------------------------------------------------------------- F6, F7 alerts */
-- One row per thing already warned about, so a repeated job never sends it twice.
create table if not exists portal.sent_alerts (
  key text primary key,
  tenant_id uuid not null,
  account_id uuid not null,
  batch uuid not null,
  subject_kind text not null,
  subject_id uuid,
  due_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, account_id) references portal.accounts(tenant_id, id)
);
create index if not exists sent_alerts_batch_idx on portal.sent_alerts(batch);

/* ---------------------------------------------------------------- F8 day plan */
create table if not exists portal.work_slots (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  work_kind text not null check (work_kind in ('task','creative')),
  work_id uuid not null,
  user_id uuid not null,
  starts_at timestamptz not null,
  -- Working minutes. The lunch hour is skipped, never counted.
  minutes integer not null check (minutes between 15 and 720),
  revision integer not null default 1,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  foreign key (tenant_id, account_id) references portal.accounts(tenant_id, id)
);
create index if not exists work_slots_day_idx on portal.work_slots(tenant_id, starts_at) where removed_at is null;
create index if not exists work_slots_work_idx on portal.work_slots(work_id) where removed_at is null;
-- Working blocks of a day, for example [["09:00","13:00"],["14:00","18:00"]]. Empty means that default.
alter table portal.agency_settings add column if not exists day_blocks jsonb not null default '[]'::jsonb;

/* ---------------------------------------------------------------- F10 revisions */
-- Revision rounds the agency's own estimates already cover for this client.
alter table portal.client_profiles add column if not exists included_rounds integer check (included_rounds is null or included_rounds between 0 and 20);

/* ---------------------------------------------------------------- F9, F11 proposed changes */
create table if not exists portal.operator_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references portal.tenants(id),
  actor_id uuid not null,
  -- Set when the request was made inside one client's portal.
  account_id uuid,
  source text not null default 'text' check (source in ('text','voice')),
  status text not null default 'proposed' check (status in ('proposed','running','done','partly','undone')),
  created_at timestamptz not null,
  executed_at timestamptz,
  undone_at timestamptz
);
create index if not exists operator_runs_actor_idx on portal.operator_runs(tenant_id, actor_id, created_at desc);
create table if not exists portal.operator_steps (
  run_id uuid not null references portal.operator_runs(id),
  n integer not null,
  account_id uuid,
  kind text not null,
  -- What the server resolved: records, people and dates. Never the spoken or typed text.
  plan jsonb not null,
  -- Enough to put it back: the values before, and the revision after.
  result jsonb,
  status text not null default 'ready' check (status in ('ready','done','failed','skipped','undone','stays')),
  error text,
  primary key (run_id, n)
);
