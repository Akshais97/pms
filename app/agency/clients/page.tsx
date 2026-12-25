import type { Metadata } from "next";
import { Clients } from "@/components/agency/Clients";
export const metadata: Metadata = { title: "Clients" };
export default function Page() {
  return <Clients />;
}
