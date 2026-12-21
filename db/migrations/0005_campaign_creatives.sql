-- Optional creative planning context. No new publication or approval state.
alter table portal.deliverables
  add column campaign_name text,
  add column creative_note text;
