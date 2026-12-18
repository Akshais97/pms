-- Planned earliest start for forecasting unstarted work (TRD §5 calculation rules).
alter table portal.tasks add column if not exists planned_start timestamptz;
alter table portal.tasks add column if not exists required boolean not null default true;
