import type { Metadata } from "next";
import { Today } from "@/components/agency/Today";
export const metadata: Metadata = { title: "Overview" };
export default function Page() {
  return <Today />;
}
