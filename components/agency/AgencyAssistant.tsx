"use client";
import { useImperativeHandle, type Ref } from "react";
import { AssistantProvider, useAskAssistant } from "@/components/kit/Assistant";
import type { AccountInfo } from "@/components/Shell";

/** Lets the menu open the same dialog as the corner button. */
function Launch({ launch }: { launch: Ref<() => void> }) {
  const open = useAskAssistant();
  useImperativeHandle(launch, () => () => open(), [open]);
  return null;
}
/** With a client chosen it speaks about that client. Otherwise it works across all of them, and every line names its client. */
export function AgencyAssistant({ accounts, selected, onOpenChange, launch }: { launch: Ref<() => void>; accounts: AccountInfo[]; selected?: AccountInfo; onOpenChange: (open: boolean) => void }) {
  const only = selected ?? (accounts.length === 1 ? accounts[0] : undefined);
  if (!accounts.length) return null;
  return <AssistantProvider accountId={only?.accountId} accountName={only?.accountName ?? "your clients"} agency onOpenChange={onOpenChange}><Launch launch={launch} /></AssistantProvider>;
}
