import "server-only";
import { forAgency } from "@/components/agency/radar";
import { long } from "@/components/gantt/schedule";
import { localDay } from "@/lib/shared/campaign-plan";
import type { AgencyCtx } from "../../agency";
import { now } from "../../clock";
import { riskRadar } from "../risk-radar";
import { accounts, across } from "./overview";

/** Every signal on every client this person works on. Same rules as each client's own Risk Radar. */
export async function agencyRadar(a: AgencyCtx, client?: string | null) {
  const clients = await across(accounts(a, client), async (ctx) => {
    const { signals, asOf } = await riskRadar(ctx);
    const today = long(localDay(asOf, ctx.timezone));
    return { id: ctx.accountId, signals: signals.map((s) => forAgency(s, ctx.accountId, ctx.isPM, today)) };
  });
  return { asOf: now().toISOString(), clients };
}
