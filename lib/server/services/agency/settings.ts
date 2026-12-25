import "server-only";
import type { PoolClient } from "pg";
import { one } from "../../db";
import { readRules } from "@/lib/shared/campaign-plan";

/** The agency's monthly campaign dates, or the defaults when nobody has changed them. */
export async function campaignRules(tenantId: string, c?: PoolClient) {
  const r = await one<{ campaign_rules: unknown }>(`select campaign_rules from portal.agency_settings where tenant_id=$1`, [tenantId], c);
  return readRules(r?.campaign_rules);
}
