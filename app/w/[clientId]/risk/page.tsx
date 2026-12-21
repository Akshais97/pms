"use client";

import { useQuery } from "@tanstack/react-query";
import { useAccount } from "@/components/Shell";
import { ErrorState, Loading, PageHead, When } from "@/components/ui";
import { RiskRadar } from "@/components/risk/RiskRadar";
import type { Signal } from "@/components/risk/risk";
import { api } from "@/lib/client/api";

export default function RiskPage() {
  const account = useAccount();
  const query = useQuery({ queryKey: ["risk", account.accountId], queryFn: () => api<{ signals: Signal[]; asOf: string }>(`/api/portal/clients/${account.accountId}/risk`) });
  return <>
    <PageHead eyebrow="Projects" title="Risk Radar">{query.data && <span className="small muted">Checked <When at={query.data.asOf} tz={account.timezone} /></span>}</PageHead>
    {query.isLoading && <Loading />}
    {query.isError && <ErrorState error={query.error} onRetry={() => query.refetch()} />}
    {query.data && <RiskRadar signals={query.data.signals} capacity={false} />}
  </>;
}
