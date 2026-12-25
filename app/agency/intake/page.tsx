import type { Metadata } from "next";
import { Intake } from "@/components/agency/Intake";
export const metadata: Metadata = { title: "Intake" };
export default function Page() {
  return <Intake />;
}
