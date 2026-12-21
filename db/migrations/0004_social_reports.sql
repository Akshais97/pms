create table portal.social_reports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  account_id uuid not null,
  file_id uuid not null unique references portal.files(id),
  analysis jsonb not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, account_id) references portal.accounts(tenant_id, id),
  foreign key (tenant_id, created_by) references portal.users(tenant_id, id)
);
create index social_reports_account_idx on portal.social_reports(tenant_id, account_id, created_at desc);
