import type { Metadata } from "next";
import { Reporting } from "@/components/agency/Reporting";
export const metadata: Metadata = { title: "Reporting" };
export default function Page() {
  return <Reporting />;
}
