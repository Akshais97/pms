import "server-only";
import type { AccessCtx } from "../../access";
import { accountOf, type AgencyCtx } from "../../agency";
import { now } from "../../clock";
import { one } from "../../db";
import { invalid } from "../../errors";
import { calendarEvents, listProjects, openBlockers } from "../workspace";

export function accounts(a: AgencyCtx, client?: string | null) {
  return client ? [accountOf(a, client)] : a.accounts;
}

// Keep outstanding account reads bounded even for a large portfolio.
export async function across<T>(list: AccessCtx[], read: (ctx: AccessCtx) => Promise<T>) {
  const result: T[] = [];
  for (let i = 0; i < list.length; i += 3) {
    result.push(...await Promise.all(list.slice(i, i + 3).map(read)));
  }
  return result;
}

async function dates(ctx: AccessCtx, from: Date, to: Date) {
  return (await calendarEvents(ctx, from, to)).map(e => ({
    ...e, client: ctx.accountName, clientId: ctx.accountId, timezone: ctx.timezone,
  }));
}

export async function agencyCalendar(a: AgencyCtx, client: string | null, from: Date, to: Date) {
  if (!(to > from) || +to - +from > 400 * 86400000) throw invalid({ range: "Choose a valid date range." });
  const rows = await across(accounts(a, client), ctx => dates(ctx, from, to));
  return { items: rows.flat().sort((x, y) => x.at.localeCompare(y.at)), asOf: now().toISOString() };
}

export async function agencyOverview(a: AgencyCtx, client?: string | null) {
  const list = accounts(a, client);
  const start = now(), end = new Date(+start + 7 * 86400000);
  const data = await across(list, async ctx => {
    const [projects, blockers, next7] = await Promise.all([listProjects(ctx), openBlockers(ctx), dates(ctx, start, end)]);
    const identity = { clientId: ctx.accountId, client: ctx.accountName, timezone: ctx.timezone };
    return {
      projects: projects.map(({ id, name, published, task_total, task_done, pending_reviews, open_blockers }) =>
        ({ id, name, published, task_total, task_done, pending_reviews, open_blockers, ...identity })),
      blockers: blockers.map(b => ({ ...b, ...identity })),
      next7,
    };
  });
  const revisions = await one<{ n: number }>(
    `select count(*)::int n from portal.decisions x join portal.deliverables d on d.id=x.deliverable_id
      join portal.projects p on p.id=d.project_id and p.account_id=d.account_id
      where p.tenant_id=$1 and p.account_id=any($2::uuid[]) and x.outcome='changes_requested'`,
    [a.tenantId, list.map(c => c.accountId)],
  );
  const projects = data.flatMap(d => d.projects);
  const blockers = data.flatMap(d => d.blockers).sort((x, y) => +x.due_at - +y.due_at);
  const next7 = data.flatMap(d => d.next7).sort((x, y) => x.at.localeCompare(y.at));
  const totals = {
    clients: list.length, projects: projects.length, reviews: projects.reduce((n, p) => n + p.pending_reviews, 0),
    revisions: revisions?.n ?? null, dates: next7.length, blockers: blockers.length,
  };
  return { asOf: start.toISOString(), projects, blockers, next7, totals };
}
